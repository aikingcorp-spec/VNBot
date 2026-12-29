import type { MessagingSurface, TeamChatInboundMessage } from "@rakazo/adapter-kit";
import { readResponseWithin } from "@rakazo/core";
import { runAsSystem } from "@rakazo/db";
import { MessagingSendError } from "../../../messaging/chat-sdk-surface.js";
import { InstalledMessagingSurface } from "../../../messaging/installed-messaging-surface.js";
import { fetchSafeWebBytes } from "../../../web/web-ssrf.js";
import { splitText } from "./protocol.js";
import { ChannelRelay } from "./relay.js";
import type { ChannelDeps } from "./store.js";
import { businessScope, provider, ZaloConnections } from "./store.js";
import { ChannelWorker } from "./worker.js";

function refused(code: string, permanent = true): never {
  throw new MessagingSendError(new Error(code), {
    permanent,
    retryAfterMs: permanent ? null : 30000,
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
          if (row?.channelState !== "connected") return null;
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
          const threadId = `${provider}~${id}:biz:${match[1]}:${chat}`;
          const out = await this.deps.prisma.messagingOutbound.findFirst({
            where: {
              id: context.operationId.slice("messaging.send:".length),
              threadId,
              kind: "team",
              idempotencyKey: request.idempotencyKey,
            },
            select: { sourceMessageId: true },
          });
          if (!out?.sourceMessageId) return refused("unavailable");
          const origin = await this.deps.prisma.message.findFirst({
            where: {
              id: out.sourceMessageId,
              botId: row.botId,
              thread: {
                spaceId: row.spaceId,
                externalConversation: {
                  ...businessScope(row),
                  conversationId: threadId,
                  channelPaused: false,
                },
              },
            },
            select: { id: true },
          });
          if (!origin) return refused("unavailable");
          const { attachment } = request;
          if (attachment && attachment.data.byteLength > 50 * 1024 * 1024)
            return refused("unsupported_attachment");
          const result = await this.relay.send(row, {
            type: "send",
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
              result.error !== "rate_limited" && result.error !== "unavailable",
            );
          return { handle: `${id}:${result.handle}` };
        },
      },
      fallback,
    );
  }
  private async receive(id: string, request: Request) {
    const row = await this.deps.prisma.messagingInstallation.findFirst({
      where: { id, provider, channelWay: "oa" },
    });
    if (!row) return new Response(null, { status: 404 });
    try {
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
      if (row.channelState !== "connected") return new Response(null, { status: 503 });
      const bytes = await readResponseWithin(new Response(request.body), {
        maxBytes: 256000,
        tooLargeMessage: "Request too large",
        signal: AbortSignal.timeout(5000),
      });
      const result = await this.relay.send(row, {
        type: "webhook",
        raw: Buffer.from(bytes).toString("base64"),
        signature,
      });
      return new Response(null, { status: result.rejected ? 401 : result.error ? 503 : 200 });
    } catch {
      return new Response(null, { status: 503 });
    }
  }
  listen(
    deliver: (
      botId: string,
      message: TeamChatInboundMessage,
      customer: { self: boolean; time: Date },
    ) => Promise<void>,
  ) {
    return this.relay.listen(undefined, async (row, payload) => {
      if (
        payload.type !== "inbound" ||
        row.channelState !== "connected" ||
        !(await this.active(row.id))
      )
        return { rejected: true };
      const m = payload.message;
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
      const name = (m.name || m.sender).slice(0, 150);
      await deliver(
        row.botId,
        {
          workspaceId: businessScope(row).workspaceId,
          kind: "ambient",
          conversationKey: key,
          conversationId,
          replyThreadId: null,
          conversationName: m.self ? undefined : name,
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
                maxBytes: 50 * 1024 * 1024,
                timeoutMs: 10000,
              });
              return res.body;
            },
          })),
        },
        { self: m.self, time: new Date(Math.min(m.time ?? Date.now(), Date.now())) },
      );
      if (m.self) await this.changed(row);
      return {};
    });
  }
}
