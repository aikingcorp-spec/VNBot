// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import { randomUUID } from "node:crypto";
import { withAbort } from "@rakazo/core";
import { runAsSystem } from "@rakazo/db";
import { bestEffort, getLogger } from "@rakazo/logging";
import * as z from "zod";
import { EncryptedSecretStore } from "../../../../secrets/secrets.js";
import { deferred } from "./deferred.js";
import { Inbound, Result, Send, Webhook } from "./protocol.js";
import type { ChannelDeps, Row } from "./store.js";
import { provider } from "./store.js";

const Payload = z.discriminatedUnion("type", [
  z.object({ type: z.literal("inbound"), message: Inbound }),
  Send.extend({
    outboundId: z.string().min(1),
    claimedAt: z.number().int(),
    /** Written by the shop's person, who may write while the bot is paused. */
    byPerson: z.boolean(),
  }),
  Webhook,
]);
type Payload = z.infer<typeof Payload>;
const topic = (id?: string) => (id ? `channel:zalo:worker:${id}` : "channel:zalo:inbound");
const response = (id: string) => `channel:zalo:result:${id}`;

/** Only a one-use request id traverses NOTIFY. Messages and uploads can exceed its 8 KB limit. */
export class ChannelRelay {
  private encryption: EncryptedSecretStore;
  constructor(private deps: ChannelDeps) {
    this.encryption = new EncryptedSecretStore(deps.encryptionKey);
  }
  async send(row: Row, payload: Payload): Promise<Result> {
    const { prisma, realtime } = this.deps;
    const id = randomUUID();
    const deadline = AbortSignal.timeout(50000);
    const sealed = await this.encryption.put(
      JSON.stringify({ session: row.channelSession, payload }),
      {
        operationId: id,
        traceId: id,
        spaceId: row.spaceId,
        userId: row.userId,
        signal: deadline,
      },
      { recordId: id },
    );
    const answer = deferred<Result>();
    const unsubscribe = await realtime.subscribe(response(id), (raw) => {
      try {
        answer.resolve(Result.parse(JSON.parse(raw)));
      } catch {
        answer.resolve({ error: "unavailable" });
      }
    });
    try {
      await prisma.messagingInstallSession.create({
        data: {
          id,
          provider,
          spaceId: row.spaceId,
          userId: row.userId,
          botId: row.botId,
          installationId: row.id,
          channelCiphertext: sealed.ciphertext,
          expiresAt: new Date(Date.now() + 50000),
        },
      });
      await realtime.publish(topic(payload.type === "inbound" ? undefined : row.id), id);
      return await withAbort(answer.promise, deadline);
    } finally {
      await unsubscribe();
      await prisma.messagingInstallSession.deleteMany({ where: { provider, id } });
    }
  }
  listen(id: string | undefined, handle: (row: Row, payload: Payload) => Promise<Result>) {
    const { prisma, realtime } = this.deps;
    return realtime.subscribe(topic(id), (key) => {
      void bestEffort(
        "handle channel request",
        runAsSystem("receive encrypted channel request", async () => {
          const session = await prisma.messagingInstallSession.findFirst({
            where: {
              id: key,
              provider,
              installationId: id ?? { not: null },
              expiresAt: { gt: new Date() },
            },
            include: { installation: true },
          });
          const row = session?.installation;
          if (
            !row ||
            !session.channelCiphertext ||
            row.provider !== provider ||
            session.botId !== row.botId ||
            session.spaceId !== row.spaceId ||
            session.userId !== row.userId
          )
            return;
          const data = JSON.parse(await this.encryption.load(session.channelCiphertext, key));
          const payload = Payload.parse(data.payload);
          if ((payload.type === "inbound") !== !id) return;
          if (
            !(
              await prisma.messagingInstallSession.deleteMany({
                where: { id: key, provider, expiresAt: { gt: new Date() } },
              })
            ).count
          )
            return;
          const result =
            data.session === row.channelSession
              ? await handle(row, payload).catch((error: unknown) => {
                  getLogger().error("channel request failed", error);
                  return { error: "unavailable" };
                })
              : { error: "unavailable" };
          await realtime.publish(response(key), JSON.stringify(result));
        }),
      );
    });
  }
}
