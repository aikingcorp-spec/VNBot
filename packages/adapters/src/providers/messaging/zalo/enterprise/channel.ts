// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import type { MessagingSurface, TeamChatInboundMessage } from "@rakazo/adapter-kit";
import { readResponseWithin } from "@rakazo/core";
import { CUSTOMER_REPLY_KEY, runAsSystem } from "@rakazo/db";
import { MessagingSendError } from "../../../../messaging/chat-sdk-surface.js";
import { CUSTOMER_FILE_MAX_BYTES } from "../../../../messaging/customers/enterprise/customer-files.js";
import { InstalledMessagingSurface } from "../../../../messaging/installed-messaging-surface.js";
import { fetchSafeWebBytes } from "../../../../web/web-ssrf.js";
import { botMessage, fromZalo } from "./bot.js";
import { verifyWebhook } from "./oa.js";
import type { Inbound } from "./protocol.js";
import { splitText } from "./protocol.js";
import { ChannelRelay } from "./relay.js";
import type { ChannelDeps, Row } from "./store.js";
import { businessScope, provider, ZaloConnections } from "./store.js";
import { ChannelWorker } from "./worker.js";

/** A server that updates or restarts is away for less; its customers still want an answer. */
const INTERRUPTION_MS = 10 * 60_000;

function refused(code: string, permanent = true): never {
  throw new MessagingSendError(new Error(code), {
    permanent,
    retryAfterMs: permanent ? null : 30000,
  });
}

function body(request: Request) {
  return readResponseWithin(new Response(request.body), {
    maxBytes: 256000,
    tooLargeMessage: "Request too large",
    signal: AbortSignal.timeout(5000),
  });
}

export class ZaloChannel extends ZaloConnections {
  private relay: ChannelRelay;
  constructor(deps: ChannelDeps) {
    super(deps);
    this.relay = new ChannelRelay(deps);
  }
  startWorker(dataDir: string) {
    return new ChannelWorker(this, dataDir).start();
  }
  async isActive(id: string) {
    return runAsSystem("check channel installation", async () => Boolean(await this.active(id)));
  }
  async removeForBot(bot: { id: string; spaceId: string; userId: string }) {
    const rows = await this.deps.prisma.messagingInstallation.findMany({
      where: { provider, botId: bot.id, userId: bot.userId, spaceId: bot.spaceId },
    });
    for (const row of rows) await this.remove(row);
  }
  surface(fallback?: MessagingSurface) {
    return new InstalledMessagingSurface(
      {
        getById: async (id) => {
          const row = await this.active(id);
          if (!row) return null;
          return {
            id,
            provider,
            workspaceId: row.workspaceId,
            workspaceName: row.workspaceName,
            spaceId: row.spaceId,
            userId: row.userId,
            botId: row.botId,
            credential: id,
          };
        },
      },
      {
        provider,
        capabilities: { direct: false, groups: false, files: true, receipt: null, replyOnly: true },
        outbound: { split: splitText, attachmentLimitBytes: 50 * 1024 * 1024 },
        receiveInstalled: (id, request) => this.receive(id, request),
        sendInstalled: async (id, request, context) => {
          const row = await this.active(id);
          const match = /^zalo:biz:(group|user):([a-zA-Z0-9_.-]+)$/.exec(request.threadId);
          const chat = match?.[2];
          if (
            !row ||
            !match ||
            !chat ||
            !request.idempotencyKey ||
            !context.operationId.startsWith("messaging.send:")
          )
            return refused("unavailable");
          // Starting again after an update or a lost connection: the message waits for it.
          if (row.channelState === "starting") return refused("unavailable", false);
          if (row.channelState !== "connected") return refused("unavailable");
          const threadId = `${provider}~${id}:biz:${match[1]}:${chat}`;
          const out = await this.deps.prisma.messagingOutbound.findFirst({
            where: {
              id: context.operationId.slice("messaging.send:".length),
              threadId,
              kind: "team",
              idempotencyKey: request.idempotencyKey,
            },
            select: {
              id: true,
              sourceMessageId: true,
              claimedAt: true,
              deliveryStatus: true,
              providerHandle: true,
            },
          });
          if (!out?.sourceMessageId) return refused("unavailable");
          const origin = await this.deps.prisma.message.findFirst({
            where: {
              // Not by its bot: another one may have taken this account over since.
              id: out.sourceMessageId,
              thread: {
                spaceId: row.spaceId,
                externalConversation: {
                  ...businessScope(row),
                  conversationId: threadId,
                },
              },
            },
            select: {
              authorUserId: true,
              clientNonce: true,
              thread: { select: { externalConversation: { select: { channelPaused: true } } } },
            },
          });
          // Only a recorded shop reply may bypass a takeover, whoever on staff wrote it.
          const byPerson = Boolean(
            origin?.authorUserId &&
              origin.clientNonce?.startsWith(CUSTOMER_REPLY_KEY) &&
              request.idempotencyKey.startsWith(`${CUSTOMER_REPLY_KEY}${out.sourceMessageId}:`),
          );
          if (!origin || (origin.thread.externalConversation?.channelPaused !== false && !byPerson))
            return refused("unavailable");
          if (out.providerHandle) return { handle: out.providerHandle };
          if (!out.claimedAt || out.deliveryStatus === "unknown") return refused("unavailable");
          const { attachment } = request;
          if (attachment && attachment.data.byteLength > 50 * 1024 * 1024)
            return refused("unsupported_attachment");
          const result = await this.relay.send(row, {
            type: "send",
            outboundId: out.id,
            claimedAt: out.claimedAt.getTime(),
            byPerson,
            chat,
            group: match[1] === "group",
            text: request.body,
            attachment: attachment
              ? {
                  name: attachment.name,
                  mimeType: attachment.mimeType,
                  data: Buffer.from(attachment.data).toString("base64"),
                }
              : undefined,
          });
          if (!result.handle || result.error)
            return refused(
              result.error ?? "unavailable",
              result.rejected ||
                (result.error !== "rate_limited" && result.error !== "unavailable"),
            );
          return { handle: `${id}:${result.handle}` };
        },
      },
      fallback,
    );
  }
  private async receive(id: string, request: Request) {
    const row = await this.deps.prisma.messagingInstallation.findFirst({
      where: { id, provider, channelWay: { in: ["oa", "bot"] } },
    });
    if (!row) return new Response(null, { status: 404 });
    try {
      if (row.channelWay === "bot") return await this.receiveForBot(row, request);
      if (request.method === "GET") {
        const ok = await this.callback(row, new URL(request.url));
        return new Response(null, {
          status: ok ? 200 : 401,
          headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" },
        });
      }
      const signature = request.headers.get("x-zevent-signature");
      if (request.method !== "POST" || !signature || !/^(?:mac=)?[a-f0-9]{64}$/i.test(signature))
        return new Response(null, { status: 401 });
      if (row.channelState !== "connected" || !(await this.active(id)))
        return new Response(null, { status: 503 });
      const bytes = Buffer.from(await body(request));
      const account = await this.read(row);
      const message = account.way === "oa" ? verifyWebhook(bytes, signature, account) : undefined;
      if (message === undefined) return new Response(null, { status: 401 });
      if (message === null) return new Response(null, { status: 200 });
      if (!message.self) return await this.handIn(row, message);
      // The shop's own words may be the bot's; only its program knows what it is just sending.
      const result = await this.relay.send(row, {
        type: "webhook",
        raw: bytes.toString("base64"),
        signature,
      });
      return new Response(null, { status: result.rejected ? 401 : result.error ? 503 : 200 });
    } catch {
      return new Response(null, { status: 503 });
    }
  }
  /** Its message is all there is to read, so its program is not needed for it. */
  private async receiveForBot(row: Row, request: Request) {
    const data = await this.read(row);
    if (
      request.method !== "POST" ||
      data.way !== "bot" ||
      !fromZalo(request.headers.get("x-bot-api-secret-token"), data.secret)
    )
      return new Response(null, { status: 401 });
    const message = botMessage(JSON.parse(Buffer.from(await body(request)).toString("utf8")));
    // Zalo tries the address with a request of its own while the bot is being connected.
    if (!message) return new Response(null, { status: 200 });
    if (row.channelState !== "connected" || !(await this.active(row.id)))
      return new Response(null, { status: 503 });
    return this.handIn(row, message);
  }
  private async handIn(row: Row, message: Inbound) {
    const result = await this.relay.send(row, { type: "inbound", message });
    return new Response(null, { status: result.error ? 503 : 200 });
  }
  /** Whether these are the words of a reply that went out without Zalo naming it. */
  private async cutOff(threadId: string, message: Inbound) {
    const time = message.time ?? Date.now();
    const unnamed = await this.deps.prisma.messagingOutbound.findMany({
      where: {
        threadId,
        deliveryStatus: "unknown",
        createdAt: { gt: new Date(time - 60 * 60_000), lt: new Date(time + 2 * 60_000) },
      },
      select: { body: true },
    });
    const text = message.text.trim();
    // A file goes out on its own, without words.
    return unnamed.some(({ body }) =>
      message.files?.length || !text
        ? !body.trim()
        : splitText(body).some((part) => part.trim() === text),
    );
  }
  listen(
    deliver: (
      botId: string,
      message: TeamChatInboundMessage,
      customer: { self: boolean; time: Date; history: boolean; human: boolean },
    ) => Promise<void>,
  ) {
    return this.relay.listen(undefined, async (row, payload) => {
      if (payload.type !== "inbound" || row.channelState !== "connected") return { rejected: true };
      const active = await this.active(row.id);
      if (!active || active.channelSession !== row.channelSession || active.botId !== row.botId)
        return { rejected: true };
      const m = payload.message;
      if (row.channelWay === "personal" && !m.audienceChecked) return { rejected: true };
      const key = `${m.group ? "group" : "user"}:${m.chat}`;
      const conversationId = `${provider}~${row.id}:biz:${key}`;
      if (
        m.self &&
        (await this.deps.prisma.messagingOutbound.findFirst({
          where: { provider, threadId: conversationId, providerHandle: `${row.id}:${m.event}` },
          select: { id: true },
        }))
      )
        return {};
      // A restart can cut a reply off before Zalo names it. Read again, it looks like the shop's
      // own words, and would keep the bot quiet in that chat.
      if (m.self && m.recovered && (await this.cutOff(conversationId, m))) return {};
      const name = (m.name || m.sender).slice(0, 150);
      await deliver(
        row.botId,
        {
          workspaceId: businessScope(row).workspaceId,
          kind: "ambient",
          conversationKey: key,
          conversationId,
          replyThreadId: null,
          conversationName: m.group ? m.groupName?.slice(0, 150) : m.self ? undefined : name,
          senderName: name,
          senderId: m.sender,
          eventId: `${row.id}:${key}:${m.event}`,
          content: m.text,
          attachments: m.files?.map((f) => ({
            name: f.name.slice(0, 255),
            mimeType: f.mimeType,
            fetch: async () => {
              const res = await fetchSafeWebBytes(f.url, {
                allowedPorts: [443],
                maxBytes: CUSTOMER_FILE_MAX_BYTES,
                timeoutMs: 10000,
              });
              return res.body;
            },
          })),
        },
        {
          self: m.self,
          time: new Date(Math.min(m.time ?? Date.now(), Date.now())),
          // Allow a short interruption, but mirror an older backlog without waking the bot.
          history: Boolean(
            m.unsupported ||
              (m.time &&
                m.time <
                  Math.max(
                    (m.readyAt ?? Date.now()) - INTERRUPTION_MS,
                    // Nobody expects a bot to answer what came before it was connected.
                    row.updatedAt.getTime() - 30_000,
                  )),
          ),
          human: m.human === true,
        },
      );
      if (
        m.self ||
        (await this.deps.prisma.externalConversation.findFirst({
          where: { ...businessScope(row), conversationId, channelPaused: true },
          select: { id: true },
        }))
      )
        await this.changed(row);
      return {};
    });
  }
}
