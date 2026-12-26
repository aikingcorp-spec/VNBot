import { randomUUID } from "node:crypto";
import type { AppTriggerProvider } from "@rakazo/adapter-kit";
import { asSystem, createDb, provisionMessagingIdentity, runAsSystem } from "@rakazo/db";
import { expect, it, vi } from "vitest";
import { AppTriggerRegistry } from "../providers/triggers/configured.js";
import { EncryptedSecretStore } from "../secrets/secrets.js";
import { AppTriggerService } from "./app-triggers.js";

const databaseUrl = process.env.DATABASE_URL;
const KEY = "test-only-encryption-key-for-app-triggers";

it.skipIf(process.env.VERIFY_DATABASE !== "1" || !databaseUrl)(
  "stops watching a mailbox once the bot that listened to it is gone",
  async () => {
    const { prisma, pool } = createDb(databaseUrl!);
    const system = asSystem(prisma);
    const { userId, spaceId, botId } = await runAsSystem("test fixture", () =>
      provisionMessagingIdentity(prisma, { provider: "test", address: `watch-${randomUUID()}` }),
    );
    try {
      const { ciphertext } = await new EncryptedSecretStore(KEY).put(
        "{}",
        {
          operationId: "test",
          traceId: "test",
          spaceId,
          userId,
          signal: new AbortController().signal,
        },
        { recordId: `app-trigger:${spaceId}:${userId}` },
      );
      const event = { provider: "gmail", app: "gmail", event: "message.received" };
      const mailbox = `${userId}@example.test`;
      const account = await system.externalTriggerAccount.create({
        data: {
          spaceId,
          userId,
          provider: "gmail",
          app: "gmail",
          externalAccountId: mailbox,
          label: mailbox,
          credentialsCiphertext: ciphertext,
        },
      });
      await system.externalTrigger.create({
        data: { spaceId, userId, ...event, accountId: account.id, externalId: mailbox },
      });
      await system.routine.create({
        data: {
          spaceId,
          userId,
          botId,
          name: "Mail",
          prompt: "Read it",
          crons: [],
          active: true,
          subscriptions: [{ kind: "app", ...event, accountId: account.id }],
        },
      });
      const unsubscribe = vi.fn(async () => undefined);
      const registry = new AppTriggerRegistry().register({
        describe: () => ({ id: "gmail" }),
        unsubscribe,
      } as unknown as AppTriggerProvider);
      const service = new AppTriggerService(prisma, registry, {
        encryptionKey: KEY,
        apiOrigin: "https://api.example.test",
      });

      await service.reconcileMissingTriggers();
      expect(unsubscribe).not.toHaveBeenCalled();

      await system.bot.delete({ where: { id: botId } });
      await service.reconcileMissingTriggers();
      expect(unsubscribe).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ externalId: mailbox }),
      );
      expect(await system.externalTrigger.count({ where: { userId } })).toBe(0);
    } finally {
      await system.user.deleteMany({ where: { id: userId } });
      await prisma.$disconnect();
      await pool.end();
    }
  },
);
