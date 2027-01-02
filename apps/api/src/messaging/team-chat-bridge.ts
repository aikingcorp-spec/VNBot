import type {
  JobPublisher,
  MessagingInboundAttachment,
  TeamChatInboundMessage,
} from "@rakazo/adapter-kit";
import { customerActionJob, teamChatEngageJob } from "@rakazo/adapter-kit";
import type { TeamChat, TranscriptFiles } from "@rakazo/adapters";
import {
  acceptsCustomerFile,
  CUSTOMER_FILE_MAX_BYTES,
  customerDaySpent,
  mentionEditFileKey,
  TEAM_CHAT_ENGAGE_BACKUP_MS,
  TEAM_CHAT_ROUTING_MS,
  teamChatAttachmentNonce,
  teamChatMirrorLeaseKey,
  tellDaySpent,
  updateUnderLease,
  voiceTranscriptsFor,
} from "@rakazo/adapters";
import { ATTACHMENT_MAX_COUNT, isAttachmentAudioMimeType } from "@rakazo/contracts";
import { deadlineSignal, errorMessage, withAbort } from "@rakazo/core";
import type { HeldLease, Prisma, PrismaClient } from "@rakazo/db";
import {
  businessChatMember,
  CUSTOMER_REPLY_KEY,
  createCustomerAction,
  customerCare,
  dropBotTurns,
  isUniqueViolation,
  LeaseHeldError,
  otherBusinessChats,
  spacePaused,
  withLease,
} from "@rakazo/db";
import { bestEffort, getLogger } from "@rakazo/logging";
import type { InboundAttachmentStore, InboundVoiceTranscriber } from "./inbound-attachments.js";
import {
  InboundAttachmentUnavailableError,
  storeInboundAttachments,
  transcribeStoredAttachments,
  VOICE_TRANSCRIBE_BUDGET_MS,
} from "./inbound-attachments.js";
import type { MessagingReceipts } from "./messaging-receipts.js";

function messageFields(externalConversationId: string, message: TeamChatInboundMessage) {
  return {
    externalConversationId,
    providerEventId: message.eventId,
    kind: message.kind,
    senderId: message.senderId,
    senderName: message.senderName,
    senderIsBot: message.senderIsBot ?? false,
    content: message.content,
    replyThreadId: message.replyThreadId,
  };
}

export interface TeamChatBridgeDeps {
  prisma: PrismaClient;
  teamChat: Pick<
    TeamChat,
    "mirrorTranscript" | "startAgentRun" | "scheduleAmbientIn" | "storedFiles"
  >;
  jobs: Pick<JobPublisher, "enqueueIn">;
  fetchThreadHistory?: (message: TeamChatInboundMessage) => Promise<TeamChatInboundMessage[]>;
  storeAttachment?: InboundAttachmentStore;
  /** Transcribes the voice notes of live messages; thread history is never transcribed. */
  transcribe?: InboundVoiceTranscriber;
  /** A stored file's bytes, to transcribe a voice note thread history kept without its words. */
  readAttachmentBytes?: (input: {
    spaceId: string;
    userId: string;
    botId: string;
    artifactId: string;
    signal?: AbortSignal;
  }) => Promise<Uint8Array | null>;
  providerId: string;
  botId: string;
  workspaceId?: string;
  isAvailable?: () => Promise<boolean>;
  acknowledge?: MessagingReceipts["acknowledge"];
}

type TargetBot = { id: string; spaceId: string; userId: string };
type CustomerDelivery = { self: boolean; time: Date; history?: boolean; human?: boolean };

/** More answers than a person can read this fast: two bots are talking to each other. */
const LOOP_REPLIES = 15;
const LOOP_WINDOW_MS = 10 * 60_000;

async function needsTakeover(tx: Prisma.TransactionClient, id: string, threadId: string) {
  const windowStart = new Date(Date.now() - LOOP_WINDOW_MS);
  // The reason is stored encrypted, so it is compared here and never in the query.
  const marked = await tx.externalMessage.findMany({
    where: {
      externalConversationId: id,
      engagementReason: { not: null },
      createdAt: { gt: windowStart },
    },
    orderBy: { createdAt: "desc" },
    select: { createdAt: true, engagementReason: true },
  });
  const lastTakeover = marked.find((row) => row.engagementReason === "customer_takeover");
  const since = lastTakeover?.createdAt ?? windowStart;
  // Count replies, not chunks.
  const sent = await tx.messagingOutbound.findMany({
    where: {
      threadId,
      kind: "team",
      status: "sent",
      sourceMessageId: { not: null },
      NOT: { idempotencyKey: { startsWith: CUSTOMER_REPLY_KEY } },
      createdAt: { gt: since },
    },
    distinct: ["sourceMessageId"],
    select: { sourceMessageId: true },
    take: LOOP_REPLIES,
  });
  return sent.length === LOOP_REPLIES;
}

/** Nobody answers this customer now, so the owner has to hear of it. */
async function tellLoop(
  tx: Prisma.TransactionClient,
  chat: { id: string; spaceId: string; userId: string; botId: string },
  jobs: Pick<JobPublisher, "enqueueIn">,
) {
  const { id } = await createCustomerAction(tx, chat, {
    kind: "other",
    status: "pending",
    reason: "bot_failed",
    summary: `Bot đã trả lời khách này ${LOOP_REPLIES} lần trong ${LOOP_WINDOW_MS / 60_000} phút nên tạm nghỉ. Bạn xem và trả lời giúp nhé.`,
  });
  await jobs.enqueueIn(tx, customerActionJob(id));
}

/** Someone who never wrote before, on a channel whose owner picks who the bot answers. */
async function waitsForOwner(
  tx: Prisma.TransactionClient,
  chat: { id: string; spaceId: string; userId: string; botId: string; workspaceId: string },
  provider: string,
  message: TeamChatInboundMessage,
  jobs: Pick<JobPublisher, "enqueueIn">,
): Promise<boolean> {
  const care = await customerCare(tx, { provider, workspaceId: chat.workspaceId });
  if (care.newCustomers !== "wait") return false;
  const answered = await tx.externalMessage.findFirst({
    where: { externalConversationId: chat.id, runId: { not: null } },
    select: { id: true },
  });
  if (answered) return false;
  const { id } = await createCustomerAction(tx, chat, {
    kind: "new_customer",
    status: "pending",
    summary: message.content.slice(0, 600) || (message.attachments?.[0]?.name ?? ""),
  });
  await jobs.enqueueIn(tx, customerActionJob(id));
  return true;
}

/** A customer's message the bot leaves alone: paused, new, or past the day's limit. */
const unanswered = (live: LiveMessage) =>
  live.status === "ignored" && businessChatMember(live.externalConversation) !== null;

const CUSTOMER_MESSAGES_WITH_FILES = 200;
/** What one bot keeps of strangers' files a day, so nobody can fill the shop's disk. */
const CUSTOMER_BYTES_A_DAY = 1024 ** 3;

/** Takes from a customer only what a shop needs, and never over a file of the shop's own. */
function customerFileStore(
  store: InboundAttachmentStore | undefined,
): InboundAttachmentStore | undefined {
  if (!store) return undefined;
  return async (input) => {
    const { name, mimeType, size = 0 } = input.attachment;
    if (!acceptsCustomerFile({ name, mimeType }))
      throw new InboundAttachmentUnavailableError("unsupported type", "Not taken from customers");
    if (size > CUSTOMER_FILE_MAX_BYTES)
      throw new InboundAttachmentUnavailableError("too large", "Too large from a customer");
    const fetch = async () => {
      const bytes = await input.attachment.fetch();
      // The size a chat app reports is only its word.
      if (bytes.byteLength > CUSTOMER_FILE_MAX_BYTES)
        throw new InboundAttachmentUnavailableError("too large", "Too large from a customer");
      return bytes;
    };
    return store({ ...input, attachment: { ...input.attachment, fetch }, standalone: true });
  };
}

type LiveMessage = Parameters<TeamChatBridgeDeps["teamChat"]["mirrorTranscript"]>[0] & {
  externalConversation: { workspaceId: string; userId: string };
  status: string;
};

/** Outlasts storing a message's files and transcribing them, with room for the mirror after. */
const MIRROR_LEASE_MS = VOICE_TRANSCRIBE_BUDGET_MS + 15_000;

type TeamChatInboundTarget = {
  spaceId: string;
  userId: string;
  botId: string;
  threadId: string;
  externalMessageId: string;
  /** Routine routing owns the message until it settles or its time runs out. */
  deferred: boolean;
  /** The files this delivery stored for the message, with their transcripts. */
  files?: TranscriptFiles;
};

/**
 * One workspace's team chat for one bot, as seen by the API process its webhooks reach. Each
 * message is recorded with the job that backs it up, mirrored into the bot's Rakazo thread, and
 * answered at once: a direct message or mention starts its agent run here, an ambient one waits
 * for its conversation's scheduled decision, and a deferred one goes to routine routing first.
 */
export class TeamChatBridge {
  private readonly threadBackfills = new Map<string, Promise<void>>();
  private target: Promise<TargetBot> | undefined;

  constructor(private readonly deps: TeamChatBridgeDeps) {}

  /** Provider used for ExternalConversation rows and routine wake nonces. */
  get providerId(): string {
    return this.deps.providerId;
  }

  /** Whether the bot's Space is paused, so its workspace's messages are dropped unrecorded. */
  async paused(): Promise<boolean> {
    const bot = await this.deps.prisma.bot.findUnique({
      where: { id: this.deps.botId },
      select: { spaceId: true },
    });
    return Boolean(bot && (await spacePaused(this.deps.prisma, bot.spaceId)));
  }

  async receive(
    message: TeamChatInboundMessage,
    options: { defer?: boolean; customer?: CustomerDelivery } = {},
  ): Promise<TeamChatInboundTarget> {
    if (this.deps.workspaceId && message.workspaceId !== this.deps.workspaceId)
      throw new Error("Messaging workspace mismatch");
    if (this.deps.isAvailable && !(await this.deps.isAvailable()))
      throw new Error("Messaging workspace unavailable");
    await this.backfillThreadHistory(message);
    const conversation = await this.upsertConversation(message);
    const status = options.defer
      ? "deferred"
      : message.kind === "ambient"
        ? "observed"
        : "received";
    const { recorded, editFiles, accepted } = await this.record(
      conversation,
      message,
      status,
      options.customer,
    );
    if (message.kind !== "ambient") {
      const externalMessageId = recorded.id;
      this.deps.acknowledge?.(message.conversationId, message.eventId, () =>
        this.handled(externalMessageId),
      );
    }
    const target = {
      spaceId: conversation.spaceId,
      userId: conversation.userId,
      botId: conversation.botId,
      threadId: conversation.thread.id,
      externalMessageId: recorded.id,
    };
    // Only the delivery that promoted the message may route the edited text.
    if (
      recorded.kind !== message.kind ||
      (!accepted && (message.editId || mentionEditFileKey(recorded)))
    )
      return { ...target, deferred: false };
    const live = { ...recorded, externalConversation: conversation };
    // A voice note mirrored without its words, by thread history or a backup job, still needs them.
    const needsWords = recorded.voiceTranscripts === null && this.hearsVoice(message);
    let files = editFiles;
    if (!files && (!recorded.threadMessageId || needsWords)) {
      try {
        files = await withLease(
          this.deps.prisma,
          teamChatMirrorLeaseKey(recorded.id),
          { ttlMs: MIRROR_LEASE_MS },
          (lease) => this.mirrorLive(live, message, lease),
        );
      } catch (error) {
        if (!(error instanceof LeaseHeldError)) throw error;
        // Another process is storing, transcribing and mirroring this message, and answers it
        // after; its backup job takes over if that process stops.
        return { ...target, deferred: false };
      }
      // The decision waits while a mirror lease is held, and runs once the mirror is done.
      if (recorded.status === "observed")
        await this.deps.prisma.$transaction((tx) =>
          this.deps.teamChat.scheduleAmbientIn(tx, conversation.id),
        );
    }
    // Routine routing reads the message's files, which an earlier delivery may have kept.
    if (!files && recorded.status === "deferred")
      files = await this.deps.teamChat.storedFiles(live, message.attachments ?? []);
    if (recorded.status === "received")
      await this.deps.teamChat.startAgentRun(recorded.id, ["received"]);
    return {
      ...target,
      deferred: recorded.status === "deferred",
      ...(files?.artifacts.length || files?.unavailable.length ? { files } : {}),
    };
  }

  /** Whether the message carries audio that this bridge can transcribe. */
  private hearsVoice(message: TeamChatInboundMessage): boolean {
    return Boolean(
      this.deps.transcribe &&
        message.attachments?.some((attachment) => isAttachmentAudioMimeType(attachment.mimeType)),
    );
  }

  /**
   * Stores, transcribes and mirrors a live message under its mirror lease, as of what the lease's
   * earlier holders committed: an unmirrored message is mirrored, and a voice note mirrored
   * without its words gets them from the files kept for it. `live` takes the committed state, so
   * a caller that finds nothing left to do reads the words another process kept.
   */
  private async mirrorLive(
    live: LiveMessage & { voiceTranscripts: Prisma.JsonValue | null },
    message: TeamChatInboundMessage,
    lease: HeldLease,
  ): Promise<TranscriptFiles | undefined> {
    const current = await this.deps.prisma.externalMessage.findUnique({
      where: { id: live.id },
      select: { threadMessageId: true, voiceTranscripts: true },
    });
    if (!current) return undefined;
    live.threadMessageId = current.threadMessageId;
    live.voiceTranscripts = current.voiceTranscripts;
    if (!current.threadMessageId) {
      const files = await this.storeFiles(
        live.id,
        live.externalConversation,
        message.attachments ?? [],
        // Nobody answers these words now, so hearing them would cost the owner for nothing.
        { transcribe: !unanswered(live), signal: lease.signal },
      );
      await this.deps.teamChat.mirrorTranscript(live, files, {
        recordVoiceTranscripts: this.hearsVoice(message),
        lease,
        markUnread: unanswered(live) && live.engagementReason !== "customer_takeover",
      });
      return files;
    }
    if (current.voiceTranscripts !== null || !this.hearsVoice(message) || unanswered(live))
      return undefined;
    return this.transcribeKept(live, message, lease);
  }

  /** Transcribes the voice notes already stored for a message and keeps their words. */
  private async transcribeKept(
    live: LiveMessage & { voiceTranscripts: Prisma.JsonValue | null },
    message: TeamChatInboundMessage,
    lease: HeldLease,
  ): Promise<TranscriptFiles> {
    const conversation = live.externalConversation;
    const kept = await this.deps.teamChat.storedFiles(live, message.attachments ?? []);
    const stored = await this.withKeptAudio(
      conversation,
      kept.artifacts.map((artifact) => ({ artifact, bytes: undefined })),
      lease.signal,
    );
    const artifacts = await transcribeStoredAttachments(
      this.deps.transcribe,
      conversation,
      stored,
      lease.signal,
    );
    const files = { artifacts, unavailable: kept.unavailable };
    // Kept even when empty, so a later redelivery does not transcribe it again.
    await updateUnderLease(
      this.deps.prisma,
      lease,
      live.id,
      {
        voiceTranscripts: voiceTranscriptsFor(files),
      },
      live.kind,
    );
    live.voiceTranscripts = voiceTranscriptsFor(files);
    return files;
  }

  /**
   * Reads the stored bytes of audio a delivery has no download for: a file kept by thread history,
   * or by a delivery that stopped before mirroring, which the store hands back without them. Each
   * read gets the transcription budget and stops with `signal`; one that does not finish in time
   * leaves its file untranscribed.
   */
  private withKeptAudio<T extends { id: string; mimeType: string }>(
    conversation: { spaceId: string; userId: string; botId: string },
    stored: ReadonlyArray<{ artifact: T; bytes: Uint8Array | undefined }>,
    signal?: AbortSignal,
  ): Promise<Array<{ artifact: T; bytes: Uint8Array | undefined }>> {
    const read = this.deps.readAttachmentBytes;
    const readKept = async (artifactId: string) => {
      if (!read) return undefined;
      const bounded = deadlineSignal(VOICE_TRANSCRIBE_BUDGET_MS, signal);
      const bytes = await bestEffort(
        "read a kept voice note to transcribe",
        withAbort(
          read({
            spaceId: conversation.spaceId,
            userId: conversation.userId,
            botId: conversation.botId,
            artifactId,
            signal: bounded,
          }),
          bounded,
        ),
      );
      return bytes ?? undefined;
    };
    return Promise.all(
      stored.map(async ({ artifact, bytes }) => ({
        artifact,
        bytes:
          bytes ??
          (isAttachmentAudioMimeType(artifact.mimeType) ? await readKept(artifact.id) : undefined),
      })),
    );
  }

  /**
   * Records a live message and its backup job together. A redelivered message keeps its row; a
   * message an earlier thread backfill recorded as history becomes live, and an unanswered
   * ambient message that an edit makes mention the bot becomes that mention.
   */
  private async record(
    conversation: {
      id: string;
      workspaceId: string;
      spaceId: string;
      userId: string;
      botId: string;
    },
    message: TeamChatInboundMessage,
    status: "received" | "observed" | "deferred",
    customer?: CustomerDelivery,
  ) {
    const write = async () => {
      const existing = await this.deps.prisma.externalMessage.findUnique({
        where: {
          externalConversationId_providerEventId: {
            externalConversationId: conversation.id,
            providerEventId: message.eventId,
          },
        },
      });
      const history = existing?.engagementReason === "thread_history";
      const unanswered = {
        kind: "ambient",
        status: { in: ["observed", "ignored", "deferred"] },
        engagementReason: null,
      };
      if (
        existing &&
        !history &&
        !(
          message.editId &&
          existing.kind === "ambient" &&
          unanswered.status.in.includes(existing.status) &&
          existing.engagementReason === null
        )
      )
        return { recorded: existing, accepted: false, editFiles: undefined };

      // Concurrent edits may both store files before one claims the row. Commit only
      // the winning file key with its text, so recovery cannot pick up another edit's files.
      const editKey =
        existing && message.editId ? `mention_edit:${existing.id}:${message.editId}` : null;
      const editFiles = editKey
        ? await this.storeFiles(editKey, conversation, message.attachments ?? [], {
            transcribe: true,
          })
        : undefined;
      return this.deps.prisma.$transaction(async (tx) => {
        // Only a new delivery can change takeover or the reply window. A replay after
        // the owner resumed the bot must not pause it again.
        let quiet = Boolean(customer?.history);
        let takeover = false;
        if (customer) {
          const current = await tx.externalConversation.update({
            where: {
              id: conversation.id,
              botId: conversation.botId,
              spaceId: conversation.spaceId,
            },
            data: { updatedAt: new Date() },
            select: { channelPaused: true, channelInboundAt: true },
          });
          // Who answers this customer is the business account's, whatever bot or connection served
          // it before. A chat in use keeps its own flag unless the person took over there since.
          const { same, unsure } = await otherBusinessChats(tx, {
            ...conversation,
            provider: this.deps.providerId,
            externalKey: message.conversationKey,
          });
          const before = same.length > 0 || current.channelPaused !== null ? same : unsure;
          const lastInbound = current.channelPaused === null ? null : current.channelInboundAt;
          if (
            before.some(
              (row) =>
                row.channelPaused &&
                row.customerActions.length === 0 &&
                (!lastInbound || row.updatedAt > lastInbound),
            )
          )
            current.channelPaused = true;
          takeover =
            !quiet &&
            (customer.self ||
              (!current.channelPaused &&
                !customer.human &&
                (await needsTakeover(tx, conversation.id, message.conversationId))));
          const isNew =
            !quiet &&
            !takeover &&
            // A chat this message has just started carries no flag yet.
            !current.channelPaused &&
            current.channelInboundAt === null &&
            !same.some((row) => row.channelInboundAt && row.customerActions.length === 0) &&
            (await waitsForOwner(tx, conversation, this.deps.providerId, message, this.deps.jobs));
          const paused = Boolean(current.channelPaused || takeover || isNew);
          if (!quiet && !paused) {
            // Counted again when the run starts; here it spares storing and hearing for nothing.
            const channel = { ...conversation, provider: this.deps.providerId };
            const limit = await customerDaySpent(tx, channel);
            if (limit) {
              await tellDaySpent(tx, this.deps.jobs, channel, limit);
              quiet = true;
            }
          }
          quiet ||= paused;
          await tx.externalConversation.update({
            where: { id: conversation.id },
            data: {
              channelPaused: paused,
              channelInboundAt:
                customer.self ||
                customer.history ||
                (current.channelInboundAt && current.channelInboundAt > customer.time)
                  ? current.channelInboundAt
                  : customer.time,
            },
          });
          // The owner is asked where the customer writes now; an answer there counts for all.
          if (isNew || takeover)
            await tx.customerAction.updateMany({
              where: {
                externalConversationId: { in: same.map((row) => row.id) },
                kind: "new_customer",
                status: "pending",
              },
              data: { status: "skipped" },
            });
          if (takeover) {
            await tx.externalConversation.updateMany({
              where: { id: { in: same.map((row) => row.id) }, channelPaused: false },
              data: { channelPaused: true },
            });
            await dropBotTurns(tx, {
              id: conversation.id,
              conversationId: message.conversationId,
            });
            // The owner took this one over themselves only when the message is theirs.
            if (!customer.self) await tellLoop(tx, conversation, this.deps.jobs);
          }
        }
        const live = {
          kind: message.kind,
          status: quiet ? "ignored" : status,
          content: message.content,
          judgedAt: null,
          engagementReason: editKey,
          ...(editFiles ? { voiceTranscripts: voiceTranscriptsFor(editFiles) } : {}),
        };
        if (existing) {
          const claimed = await tx.externalMessage.updateMany({
            where: {
              id: existing.id,
              // Encrypted, so only its presence can be asked for; it was compared above.
              ...(history
                ? { status: existing.status, engagementReason: { not: null } }
                : unanswered),
            },
            data: live,
          });
          if (!claimed.count) return { recorded: existing, accepted: false, editFiles: undefined };
        }
        const recorded = existing
          ? { ...existing, ...live }
          : await tx.externalMessage.create({
              data: {
                ...messageFields(conversation.id, message),
                status: quiet ? "ignored" : status,
                engagementReason: takeover
                  ? "customer_takeover"
                  : customer?.history
                    ? "customer_history"
                    : null,
              },
            });
        if (!quiet) await this.scheduleIn(tx, recorded.id, conversation.id, status, message);
        return { recorded, accepted: true, editFiles };
      });
    };
    // Two deliveries of one event can both miss the row; the second then finds the first's.
    return write().catch((error: unknown) => {
      if (isUniqueViolation(error)) return write();
      throw error;
    });
  }

  private async scheduleIn(
    tx: Prisma.TransactionClient,
    externalMessageId: string,
    conversationId: string,
    status: "received" | "observed" | "deferred",
    message: TeamChatInboundMessage,
  ): Promise<void> {
    if (status === "observed") {
      // A voice note is judged by its words, so the decision waits while it may be transcribed.
      await this.deps.teamChat.scheduleAmbientIn(
        tx,
        conversationId,
        this.hearsVoice(message) ? MIRROR_LEASE_MS : 0,
      );
      return;
    }
    const due = status === "deferred" ? TEAM_CHAT_ROUTING_MS : TEAM_CHAT_ENGAGE_BACKUP_MS;
    await this.deps.jobs.enqueueIn(
      tx,
      teamChatEngageJob(externalMessageId, new Date(Date.now() + due)),
    );
  }

  /** Whether the message's answer has gone out, or nobody will answer it. */
  private async handled(externalMessageId: string): Promise<boolean> {
    const row = await this.deps.prisma.externalMessage.findUnique({
      where: { id: externalMessageId },
      select: { status: true },
    });
    if (row?.status === "ignored" || row?.status === "cancelled") return true;
    if (row?.status !== "delivered") return false;
    const unsent = await this.deps.prisma.messagingOutbound.count({
      where: {
        idempotencyKey: {
          in: [
            `external-message:${externalMessageId}`,
            `external-message:${externalMessageId}:failure`,
          ],
        },
        // Not out yet: waiting, or claimed (sent with no handle yet).
        OR: [{ status: { not: "sent" } }, { providerHandle: null }],
      },
    });
    return unsent === 0;
  }

  private async storeFiles(
    externalMessageId: string,
    conversation: { workspaceId: string; spaceId: string; userId: string; botId: string },
    attachments: MessagingInboundAttachment[],
    options: {
      limit?: number;
      downloadDeadline?: number;
      transcribe?: boolean;
      signal?: AbortSignal;
    } = {},
  ): Promise<TranscriptFiles> {
    const customer = businessChatMember(conversation) !== null;
    const { stored, unavailable } = await storeInboundAttachments(
      customer ? customerFileStore(this.deps.storeAttachment) : this.deps.storeAttachment,
      conversation,
      attachments,
      {
        clientNonce: (index) => teamChatAttachmentNonce(externalMessageId, index),
        limit:
          customer && (await this.sentTooMuch(conversation, externalMessageId))
            ? 0
            : (options.limit ?? ATTACHMENT_MAX_COUNT),
        reasons: customer,
        downloadDeadline: options.downloadDeadline,
        memberUserId: businessChatMember(conversation) ?? undefined,
      },
    );
    const artifacts = options.transcribe
      ? await transcribeStoredAttachments(
          this.deps.transcribe,
          conversation,
          await this.withKeptAudio(conversation, stored, options.signal),
          options.signal,
        )
      : stored.map(({ artifact }) => artifact);
    return { artifacts, unavailable };
  }

  /** A stranger who writes this often in a day is not filling the owner's storage as well. */
  private async sentTooMuch(
    { spaceId, botId }: { spaceId: string; botId: string },
    externalMessageId: string,
  ): Promise<boolean> {
    const sent = await this.deps.prisma.externalMessage.count({
      where: {
        externalConversation: { messages: { some: { id: externalMessageId } } },
        createdAt: { gt: new Date(Date.now() - 24 * 60 * 60_000) },
      },
    });
    if (sent > CUSTOMER_MESSAGES_WITH_FILES) return true;
    const kept = await this.deps.prisma.artifact.aggregate({
      where: {
        spaceId,
        botId,
        clientNonce: { startsWith: "teamchat-attachment:" },
        createdAt: { gt: new Date(Date.now() - 24 * 60 * 60_000) },
      },
      _sum: { size: true },
    });
    return Number(kept._sum.size ?? 0) > CUSTOMER_BYTES_A_DAY;
  }

  private async backfillThreadHistory(message: TeamChatInboundMessage): Promise<void> {
    if (!message.replyThreadId) return;
    const key = JSON.stringify([
      this.deps.providerId,
      message.workspaceId,
      message.conversationKey,
      message.replyThreadId,
    ]);
    const pending = this.threadBackfills.get(key);
    if (pending) return pending;
    const fetchThreadHistory = this.deps.fetchThreadHistory;
    if (!fetchThreadHistory || message.kind === "ambient") return;
    const backfill = (async () => {
      if (await this.knowsReplyThread(message)) return;
      const downloadDeadline = Date.now() + 2_000;
      try {
        await this.receiveHistory(await fetchThreadHistory(message), downloadDeadline);
      } catch (error) {
        getLogger().warn("team chat thread history was not loaded", {
          reason: errorMessage(error),
        });
      }
    })();
    this.threadBackfills.set(key, backfill);
    try {
      await backfill;
    } finally {
      this.threadBackfills.delete(key);
    }
  }

  private async knowsReplyThread(message: TeamChatInboundMessage): Promise<boolean> {
    const replyThreadId = message.replyThreadId;
    // Installed surfaces scope event handles but leave the provider's thread ID intact.
    if (
      !replyThreadId ||
      replyThreadId === message.eventId ||
      message.eventId === `${message.workspaceId}:${replyThreadId}`
    )
      return true;
    const known = await this.deps.prisma.externalMessage.findFirst({
      where: {
        OR: [{ providerEventId: replyThreadId }, { replyThreadId }],
        externalConversation: {
          provider: this.deps.providerId,
          workspaceId: message.workspaceId,
          externalKey: message.conversationKey,
        },
      },
      select: { id: true },
    });
    return known !== null;
  }

  /** The earlier messages of a thread the bot joins, recorded as transcript-only history. */
  private async receiveHistory(
    messages: TeamChatInboundMessage[],
    downloadDeadline: number,
  ): Promise<void> {
    const first = messages[0];
    if (!first) return;
    const conversation = await this.upsertConversation(first);
    const fileLimits = newestFirstFileLimits(messages, ATTACHMENT_MAX_COUNT);
    // A concurrent live delivery wins its row. Read the whole batch back in one query, then
    // mirror it in provider order, including any earlier attempt that stopped before mirroring.
    await this.deps.prisma.externalMessage.createMany({
      skipDuplicates: true,
      data: messages.map((message) => ({
        ...messageFields(conversation.id, message),
        status: "ignored",
        engagementReason: "thread_history",
        judgedAt: new Date(),
      })),
    });
    const rows = await this.deps.prisma.externalMessage.findMany({
      where: {
        externalConversationId: conversation.id,
        providerEventId: { in: messages.map((message) => message.eventId) },
      },
    });
    const byEvent = new Map(rows.map((row) => [row.providerEventId, row]));
    for (const [index, message] of messages.entries()) {
      const recorded = byEvent.get(message.eventId);
      if (!recorded || recorded.threadMessageId) continue;
      byEvent.delete(message.eventId);
      const files = await this.storeFiles(recorded.id, conversation, message.attachments ?? [], {
        limit: fileLimits[index],
        downloadDeadline,
      });
      await this.deps.teamChat.mirrorTranscript(
        { ...recorded, externalConversation: conversation },
        files,
      );
    }
  }

  private loadTarget(): Promise<TargetBot> {
    this.target ??= this.deps.prisma.bot
      .findFirst({
        where: { id: this.deps.botId, archivedAt: null },
        select: { id: true, spaceId: true, userId: true },
      })
      .then((bot) => {
        if (!bot) throw new Error(`Team chat target bot ${this.deps.botId} was not found`);
        return bot;
      });
    // A failed lookup is tried again by the next message.
    this.target.catch(() => {
      this.target = undefined;
    });
    return this.target;
  }

  private async upsertConversation(message: TeamChatInboundMessage) {
    const target = await this.loadTarget();
    const upsert = () =>
      this.deps.prisma.externalConversation.upsert({
        where: {
          spaceId: target.spaceId,
          botId: target.id,
          provider_workspaceId_externalKey: {
            provider: this.deps.providerId,
            workspaceId: message.workspaceId,
            externalKey: message.conversationKey,
          },
        },
        create: {
          provider: this.deps.providerId,
          workspaceId: message.workspaceId,
          externalKey: message.conversationKey,
          conversationId: message.conversationId,
          displayName: message.conversationName,
          participantNames: message.participantNames ?? [],
          spaceId: target.spaceId,
          botId: target.id,
          userId: target.userId,
          thread: { create: { spaceId: target.spaceId, userId: target.userId } },
        },
        update: {
          conversationId: message.conversationId,
          ...(message.conversationName ? { displayName: message.conversationName } : {}),
          ...(message.participantNames?.length
            ? { participantNames: message.participantNames }
            : {}),
        },
        include: { thread: { select: { id: true } } },
      });
    // Two first messages at once both find no chat; the second then finds the first's.
    const conversation = await upsert().catch((error: unknown) => {
      if (isUniqueViolation(error)) return upsert();
      throw error;
    });
    if (
      conversation.botId !== target.id ||
      conversation.spaceId !== target.spaceId ||
      !conversation.thread
    ) {
      throw new Error("Team chat conversation belongs to a different VNBot target");
    }
    return { ...conversation, thread: conversation.thread };
  }
}

/** Splits a file budget across messages, giving the newest ones their files first. */
function newestFirstFileLimits(
  messages: ReadonlyArray<{ attachments?: readonly unknown[] }>,
  budget: number,
): number[] {
  let remaining = budget;
  return messages
    .toReversed()
    .map((message) => {
      const limit = Math.min(message.attachments?.length ?? 0, remaining);
      remaining -= limit;
      return limit;
    })
    .toReversed();
}
