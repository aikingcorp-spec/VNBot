import { randomUUID } from "node:crypto";
import type { AppTriggerProvider, BackgroundJob } from "@rakazo/adapter-kit";
import { deferred } from "@rakazo/core/test-async";
import {
  asSystem,
  createDb,
  createThreadEvents,
  provisionMessagingIdentity,
  runAsSystem,
  runAsTenant,
} from "@rakazo/db";
import { expect, it, vi } from "vitest";
import { AppTriggerRegistry } from "../providers/triggers/configured.js";
import { EncryptedSecretStore } from "../secrets/secrets.js";
import { AppTriggerService } from "./app-triggers.js";
import { deliverAppTrigger } from "./deliver-app-trigger.js";

const databaseUrl = process.env.DATABASE_URL;
const KEY = "test-only-encryption-key-for-app-triggers";

it.skipIf(process.env.VERIFY_DATABASE !== "1" || !databaseUrl)(
  "stops app deliveries and watches when access ends or the listening bot is gone",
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
      const jobs: BackgroundJob[] = [];
      const deliver = vi.fn(async () => {});
      const from = new Date("2026-01-01T00:00:00Z");
      const until = new Date("2026-01-02T00:00:00Z");
      const verifyAndParseWebhook: AppTriggerProvider["verifyAndParseWebhook"] = async (input) => {
        const [stored] = await input.loadAccounts(mailbox);
        if (!stored || input.rawBody !== "test delivery")
          throw new Error("Wrong account or payload");
        if (input.defer) {
          await input.defer(stored, { event: "test" });
          return { kind: "ignored" };
        }
        async function* batches() {
          yield { events: [], review: { accountId: account.id, from, until } };
          yield {
            events: [
              {
                ...event,
                accountId: account.id,
                spaceId,
                userId,
                fields: {},
                payload: {},
                summaryText: "",
                idempotencyKey: "example",
              },
            ],
            cursorUpdates: [{ accountId: account.id, cursor: "2", cursorAt: until }],
          };
        }
        return { kind: "batches", batches: batches() };
      };
      const registry = new AppTriggerRegistry().register({
        describe: () => ({ id: "gmail" }),
        unsubscribe,
        verifyAndParseWebhook,
      } as unknown as AppTriggerProvider);
      const service = new AppTriggerService(prisma, registry, {
        encryptionKey: KEY,
        apiOrigin: "https://api.example.test",
      });

      await service.handleWebhook("gmail", "test delivery", new Headers(), deliver, {
        jobs: {
          enqueue: async (job) => {
            jobs.push(job);
          },
        },
      });
      expect(deliver).not.toHaveBeenCalled();
      expect(JSON.stringify(jobs)).not.toContain("test delivery");
      const job = jobs[0];
      if (job?.name !== "routine.app-delivery") throw new Error("Expected a delivery retry");
      await runAsTenant({ spaceId, userId }, () => service.retryWebhook(job.payload, deliver));
      expect(deliver).toHaveBeenCalledOnce();
      expect(
        await system.externalTrigger.findFirst({ where: { accountId: account.id } }),
      ).toMatchObject({
        reviewFrom: from,
        reviewUntil: until,
        cursor: "2",
        cursorAt: until,
      });
      const review = () =>
        system.externalTrigger.findFirstOrThrow({
          where: { accountId: account.id },
          select: { reviewFrom: true, reviewUntil: true },
        });
      const owner = { spaceId, userId };
      const reviewed = (actor: typeof owner, until: Date) =>
        runAsTenant(owner, () => service.markReviewed(actor, { accountId: account.id, until }));
      // Another member, or a check made before the gap ended, leaves the warning.
      await reviewed({ spaceId, userId: randomUUID() }, until);
      await reviewed(owner, from);
      expect(await review()).toEqual({ reviewFrom: from, reviewUntil: until });
      await reviewed(owner, until);
      expect(await review()).toEqual({ reviewFrom: null, reviewUntil: null });
      await service.reconcileMissingTriggers();
      expect(unsubscribe).not.toHaveBeenCalled();

      const events = createThreadEvents(prisma);
      let revokeDuringSend = false;
      const sendUserMessage = vi.fn(async (input: Parameters<typeof events.sendUserMessage>[0]) => {
        if (!revokeDuringSend) return { messageId: "msg", runId: null, seq: 1 };
        await system.spacePolicy.create({
          data: { spaceId, restrictTools: true, allowedTools: [] },
        });
        return events.sendUserMessage(input);
      });
      const dispatch = () =>
        runAsTenant(owner, () =>
          deliverAppTrigger(
            {
              prisma,
              events: { sendUserMessage },
              jobs: { enqueue: async () => {} },
            },
            {
              ...event,
              ...owner,
              accountId: account.id,
              fields: {},
              payload: {},
              summaryText: "Mail",
              idempotencyKey: "delivery",
            },
          ),
        );
      await dispatch();
      expect(sendUserMessage).toHaveBeenCalledOnce();
      const before = await system.run.count({ where: owner });
      revokeDuringSend = true;
      await dispatch();
      expect(sendUserMessage).toHaveBeenCalledTimes(2);
      expect(await system.run.count({ where: owner })).toBe(before);
      await dispatch();
      expect(sendUserMessage).toHaveBeenCalledTimes(2);
      await service.reconcileMissingTriggers(spaceId);
      expect(unsubscribe).toHaveBeenCalledOnce();
      expect(await system.externalTrigger.count({ where: owner })).toBe(0);
      await system.spacePolicy.delete({ where: { spaceId } });
      await system.externalTrigger.create({
        data: { ...owner, ...event, accountId: account.id, externalId: mailbox },
      });
      unsubscribe.mockClear();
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

it.skipIf(process.env.VERIFY_DATABASE !== "1" || !databaseUrl)(
  "revokes only after the last connection is removed, even without watches",
  async () => {
    const { prisma, pool } = createDb(databaseUrl!);
    const system = asSystem(prisma);
    const provision = () =>
      runAsSystem("test fixture", () =>
        provisionMessagingIdentity(prisma, { provider: "test", address: `grant-${randomUUID()}` }),
      );
    const first = await provision();
    const second = await provision();
    const externalAccountId = `${first.userId}@example.test`;
    const connect = async ({ spaceId, userId }: { spaceId: string; userId: string }) => {
      const { ciphertext } = await new EncryptedSecretStore(KEY).put(
        JSON.stringify({ refreshToken: "example-refresh" }),
        {
          operationId: "test",
          traceId: "test",
          spaceId,
          userId,
          signal: new AbortController().signal,
        },
        { recordId: `app-trigger:${spaceId}:${userId}` },
      );
      return system.externalTriggerAccount.create({
        data: {
          spaceId,
          userId,
          provider: "test",
          app: "mail",
          externalAccountId,
          label: externalAccountId,
          credentialsCiphertext: ciphertext,
        },
      });
    };
    const finishRevoking = deferred();
    const revokeGrant = vi.fn(async () => {
      await finishRevoking.promise;
      throw new Error("Provider temporarily unavailable");
    });
    const registry = new AppTriggerRegistry().register({
      describe: () => ({ id: "test", capabilities: { apps: ["mail"] } }),
      buildOAuthUrl: () => "https://provider.example.test/authorize",
      exchangeOAuthCode: async () => ({
        externalAccountId,
        label: externalAccountId,
        credentials: { refreshToken: "example-refresh" },
      }),
      revokeGrant,
    } as unknown as AppTriggerProvider);
    const service = new AppTriggerService(prisma, registry, {
      encryptionKey: KEY,
      apiOrigin: "https://api.example.test",
    });

    try {
      const removed = await connect(first);
      const kept = await connect(second);
      await runAsTenant(first, () => service.disconnectAccount(first, removed.id));
      expect(revokeGrant).not.toHaveBeenCalled();
      expect(
        await system.externalTriggerAccount.findUnique({ where: { id: kept.id } }),
      ).not.toBeNull();

      const oauth = { provider: "test", redirectUri: "https://api.example.test/callback" };
      const { state } = await service.beginOAuth(first, oauth);
      const reconnect = () =>
        runAsTenant(first, () =>
          service.completeOAuth(first, { ...oauth, state, code: "example" }),
        );
      const teardown = service.disconnectTriggersForScope({ spaceId: second.spaceId });
      try {
        await vi.waitFor(() => expect(revokeGrant).toHaveBeenCalled());
        await expect(reconnect()).rejects.toThrow("This trigger account is being updated");
      } finally {
        finishRevoking.resolve();
        await teardown;
      }
      expect(revokeGrant).toHaveBeenCalledExactlyOnceWith(
        { refreshToken: "example-refresh" },
        expect.any(AbortSignal),
      );
      expect(await system.externalTriggerAccount.count({ where: { externalAccountId } })).toBe(0);

      const last = await reconnect();
      await runAsTenant(first, () => service.disconnectAccount(first, last.id));
      expect(revokeGrant).toHaveBeenCalledTimes(2);
      expect(await system.externalTriggerAccount.count({ where: { externalAccountId } })).toBe(0);
    } finally {
      await system.user.deleteMany({ where: { id: { in: [first.userId, second.userId] } } });
      await prisma.$disconnect();
      await pool.end();
    }
  },
);
