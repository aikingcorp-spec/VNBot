// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import { randomUUID } from "node:crypto";
import { createRouterClient } from "@orpc/server";
import type { TransactionalEmail } from "@rakazo/adapter-kit";
import { softwareAuthenticator } from "@rakazo/auth/test-software-authenticator";
import type { Actor, appContract, RpcInput, SpaceChangeKind } from "@rakazo/contracts";
import { deferred } from "@rakazo/core/test-async";
import {
  asSystem,
  cloudOperationsChangesScope,
  createDb,
  pruneAccountingInvoiceDetails,
  runAsSystem,
} from "@rakazo/db";
import { Hono } from "hono";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  hashOperationsToken,
  operationsConfirmationCookie,
  replaceOperationsCode,
} from "../../auth/enterprise/cloud-operations-security.js";
import type { AdminContext } from "../../cli/admin/admin-command.js";
import {
  cloudOperationsClose,
  cloudOperationsEnroll,
} from "../../cli/admin/enterprise/cloud-operations.js";
import { mountRpcRoute } from "../../http/rpc-route.js";
import type { RouterDeps } from "../../router.js";
import { createRouter } from "../../router.js";

const origin = "https://cloud.example.test";
const databaseUrl = process.env.DATABASE_URL;
type Browser = { actor: Actor; sessionId: string; token: string; confirmation?: string };
type Operation = keyof typeof appContract.cloudOperations;
const fixtureOrderCode = "VNBTESTCLOUD";
const invoicePhone = "+84900000047";
// Word processors turn a hyphen into one that does not break.
const spokenPhone = "0900\u2011000.047";
const keptAddress = "123-125-127 Fixture street, MST 0312345678";
const privateText = "fixture chat text";
const privateKey = "fixture-account-reference";

const inputs = {
  summary: undefined,
  signupSources: undefined,
  customers: {},
  computers: {},
  orders: {},
  buyer: { code: fixtureOrderCode },
  issueInvoice: { code: fixtureOrderCode },
  grants: {},
  setGrant: { email: "additional@example.test", role: "viewer" },
  audit: {},
  renewEnrollment: { email: "additional@example.test" },
  keepOpen: undefined,
  passkeyStatus: undefined,
  beginEnrollment: {},
  beginConfirmation: undefined,
  finishEnrollment: {
    challengeId: "00000000-0000-4000-8000-000000000000",
    credential: {
      id: "test",
      rawId: "test",
      type: "public-key",
      clientExtensionResults: {},
      response: { clientDataJSON: "", attestationObject: "" },
    },
  },
  finishConfirmation: {
    challengeId: "00000000-0000-4000-8000-000000000000",
    credential: {
      id: "test",
      rawId: "test",
      type: "public-key",
      clientExtensionResults: {},
      response: { clientDataJSON: "", authenticatorData: "", signature: "" },
    },
  },
} satisfies { [Key in Operation]: RpcInput<`cloudOperations/${Key}`> };

describe.skipIf(process.env.VERIFY_DATABASE !== "1" || !databaseUrl)(
  "Cloud operations with the application login",
  () => {
    let db: ReturnType<typeof createDb>;
    let prisma: ReturnType<typeof createDb>["prisma"];
    let app: Hono;
    let deps: RouterDeps;
    const sendEmail = vi.fn(async (_email: TransactionalEmail) => {});
    let nonHosted: Hono[];
    let routes: string[];
    const sessionActors = new Map<string, Browser>();
    const account = {} as Record<
      | "admin"
      | "viewer"
      | "accounting"
      | "customer"
      | "owner"
      | "unverified"
      | "deactivated"
      | "removed"
      | "enroll",
      Browser
    >;
    const existingEmail = (key: string) => `cloud-${key}@example.test`;
    const organizationId = "cloud-fixture-organization";
    const spaceId = "cloud-fixture-space";

    async function session(actor: Actor) {
      const sessionId = randomUUID();
      const token = randomUUID();
      await prisma.session.create({
        data: {
          id: sessionId,
          userId: actor.userId,
          token,
          expiresAt: new Date(Date.now() + 86_400_000),
        },
      });
      const browser = { actor, sessionId, token };
      sessionActors.set(token, browser);
      return browser as Browser;
    }

    function api(deps: RouterDeps) {
      const router = createRouter(deps);
      const app = new Hono();
      const env = {
        apiUrl: origin,
        webOrigin: origin,
        authUrl: origin,
        extraAuthOrigins: [],
        maxUploadSizeBytes: 1_048_576,
      };
      mountRpcRoute(
        app,
        router,
        async (request) => {
          const token = (request.headers.get("cookie") ?? "").match(/(?:^|; )session=([^;]+)/)?.[1];
          const browser = token ? sessionActors.get(token) : undefined;
          const active =
            browser &&
            (await prisma.session.findFirst({
              where: { id: browser.sessionId },
              select: { id: true },
            }));
          return browser && active
            ? {
                actor: browser.actor,
                sessionId: browser.sessionId,
                spacePaused: false,
                userLabs: undefined,
              }
            : null;
        },
        env,
      );
      return { app, router };
    }

    async function call(
      operation: Operation,
      browser?: Browser,
      input: unknown = inputs[operation],
      target = app,
      requestOrigin = origin,
    ) {
      const response = await target.request(`/rpc/cloudOperations/${operation}`, {
        method: "POST",
        headers: {
          origin: requestOrigin,
          "content-type": "application/json",
          ...(browser && {
            cookie: `session=${browser.token}${browser.confirmation ? `; ${browser.confirmation}` : ""}`,
          }),
        },
        body: JSON.stringify(input === undefined ? {} : { json: input }),
      });
      return {
        response,
        json: response.headers.get("content-type")?.includes("application/json")
          ? (await response.json()).json
          : undefined,
      };
    }

    async function issueCode(browser: Browser, now?: Date) {
      return prisma.$transaction((tx) =>
        runAsSystem("set up a Cloud enrollment fixture", () =>
          replaceOperationsCode(tx, browser.actor.email, now),
        ),
      );
    }

    async function seedConfirmation(browser: Browser, at = new Date(), lastUsedAt = at) {
      const email = browser.actor.email;
      const cookie = randomUUID();
      const key = await prisma.cloudOperationsKey.create({
        data: {
          id: randomUUID(),
          user: { connect: { id: browser.actor.userId } },
          identity: { connectOrCreate: { where: { email }, create: { email } } },
          publicKey: Buffer.from("fixture public key"),
          counter: 0,
        },
      });
      await prisma.cloudOperationsConfirmation.upsert({
        where: { sessionId: browser.sessionId },
        create: {
          sessionId: browser.sessionId,
          keyId: key.id,
          browserHash: hashOperationsToken(cookie),
          confirmedAt: at,
          lastUsedAt,
        },
        update: {
          keyId: key.id,
          browserHash: hashOperationsToken(cookie),
          confirmedAt: at,
          lastUsedAt,
        },
      });
      browser.confirmation = operationsConfirmationCookie(cookie, true).split(";")[0];
    }

    beforeAll(async () => {
      db = createDb(databaseUrl!);
      prisma = asSystem(db.prisma);
      const [login] = await prisma.$queryRaw<{ super: boolean; bypass: boolean }[]>`
      SELECT rolsuper AS super, rolbypassrls AS bypass FROM pg_roles WHERE rolname = current_user`;
      expect(login).toEqual({ super: false, bypass: false });
      const now = new Date();
      await prisma.organization.create({
        data: {
          id: organizationId,
          slug: organizationId,
          name: "Fixture organization",
          createdAt: now,
        },
      });
      await prisma.space.create({
        data: { id: spaceId, organizationId, name: "Fixture space", isDefault: true },
      });
      for (const key of [
        "admin",
        "viewer",
        "accounting",
        "customer",
        "owner",
        "unverified",
        "deactivated",
        "removed",
        "enroll",
      ] as const) {
        const email = existingEmail(key);
        const id = `cloud-fixture-${key}`;
        await prisma.user.create({
          data: {
            id,
            email,
            // People write their number into their name too.
            name: `Cloud fixture ${key}${key === "owner" ? ` ${spokenPhone}` : ""}`,
            emailVerified: key !== "unverified",
            deactivatedAt: key === "deactivated" ? now : null,
            serverAdmin: key === "admin",
            phoneNumber: key === "owner" ? invoicePhone : undefined,
          },
        });
        await prisma.member.create({
          data: {
            id: `member-${id}`,
            userId: id,
            organizationId,
            role: key === "owner" ? "owner" : "member",
            createdAt: now,
          },
        });
        if (["viewer", "accounting", "unverified", "deactivated", "enroll"].includes(key))
          await prisma.cloudOperationsGrant.create({
            data: { email, role: key === "accounting" ? key : "viewer" },
          });
        account[key] = await session({ userId: id, email, spaceId, isDeploymentOwner: false });
      }
      await prisma.billingAccount.create({
        data: {
          organizationId,
          customerId: "fixture-organization-billing",
          prepaid: true,
          status: "active",
          byokTier: "pro",
          currentPeriodEndsAt: new Date(+now + 86_400_000),
        },
      });
      const order = await prisma.billingOrder.create({
        data: {
          organizationId,
          orderCode: fixtureOrderCode,
          tier: "pro",
          interval: "month",
          currency: "vnd",
          amountMinor: 100,
          status: "paid",
          receivedMinor: 100,
          paidAt: now,
          expiresAt: now,
          accountNumber: privateKey,
        },
      });
      await prisma.companyInvoiceRequest.create({
        data: {
          orderId: order.id,
          companyName: "Fixture buyer",
          taxId: "fixture-tax-id",
          address: `${keptAddress}, ${spokenPhone}`,
          phone: invoicePhone,
          email: "buyer@example.test",
        },
      });
      const userId = account.owner.actor.userId;
      const group = await prisma.chatGroup.create({
        data: { spaceId, userId, name: "Fixture chat" },
      });
      const thread = await prisma.thread.create({ data: { groupId: group.id, spaceId, userId } });
      await prisma.message.create({
        data: {
          threadId: thread.id,
          seq: 1,
          role: "user",
          blocks: [{ type: "text", text: privateText }],
          searchTokens: [],
        },
      });
      await prisma.computer.create({
        data: {
          spaceId,
          userId: account.owner.actor.userId,
          scopeKey: "fixture-scope",
          homeKey: privateKey,
          kind: "fake",
          state: "running",
          runningSince: new Date(+now - 60_000),
        },
      });
      deps = {
        prisma: db.prisma,
        email: { send: sendEmail },
        billing: { prepaidEnabled: true },
        sandbox: { billsWhileRunning: () => true },
        events: {},
        env: { webOrigin: origin, adminEmails: [], defaultProvider: "fake", defaultModel: "fake" },
      } as unknown as RouterDeps;
      const hosted = api(deps);
      app = hosted.app;
      routes = Object.keys("cloudOperations" in hosted.router ? hosted.router.cloudOperations : {});
      nonHosted = [
        api({ ...deps, billing: undefined }).app,
        api({ ...deps, billing: { ...deps.billing!, prepaidEnabled: false } }).app,
        api({ ...deps, localDeviceId: "fixture-device" }).app,
      ];
    });

    afterAll(async () => {
      if (!db) return;
      await db.prisma.$disconnect();
      await db.pool.end();
    });

    it("uses one role and session gate on every registered operations procedure", async () => {
      expect(routes.sort()).toEqual(Object.keys(inputs).sort());
      // A previously issued confirmation never replaces the current account and role check.
      for (const key of ["unverified", "deactivated", "removed"] as const)
        await seedConfirmation(account[key]);
      for (const route of routes as Operation[]) {
        expect((await call(route)).response.status, route).toBe(401);
        for (const key of ["customer", "owner", "unverified", "deactivated", "removed"] as const) {
          expect((await call(route, account[key])).response.status, `${route}: ${key}`).toBe(403);
        }
        for (const deployment of nonHosted)
          expect(
            (await call(route, account.admin, inputs[route], deployment)).response.status,
            route,
          ).toBe(404);
      }
      for (const route of routes as Operation[]) {
        if (route.startsWith("passkey") || route.startsWith("begin") || route.startsWith("finish"))
          continue;
        for (const key of ["admin", "viewer", "accounting"] as const)
          expect(
            (await call(route, account[key])).response.status,
            `${route}: ${key} without confirmation`,
          ).toBe(403);
      }
      await seedConfirmation(account.admin);
      for (const route of routes as Operation[]) {
        const crossSite = await call(
          route,
          account.admin,
          inputs[route],
          app,
          "https://outside.example.test",
        );
        expect(crossSite.response.status, route).toBe(403);
        expect(crossSite.response.headers.get("cache-control"), route).toBe("no-store");
      }
    });

    it("reads scoped pages, masks private fields, and issues one audit event across concurrent requests", async () => {
      await Promise.all([
        seedConfirmation(account.admin),
        seedConfirmation(account.viewer),
        seedConfirmation(account.accounting),
      ]);
      for (const browser of [account.admin, account.viewer, account.accounting]) {
        for (const route of ["passkeyStatus", "beginEnrollment", "beginConfirmation"] as const)
          expect((await call(route, browser)).response.status, route).toBe(200);
        for (const route of ["finishEnrollment", "finishConfirmation"] as const) {
          const refused = await call(route, browser);
          expect(refused.response.status, route).toBe(403);
          expect(refused.json.code, route).toBe("CLOUD_PASSKEY_INVALID");
        }
      }
      for (const route of [
        "summary",
        "signupSources",
        "customers",
        "grants",
        "orders",
        "buyer",
        "computers",
        "audit",
      ] as const) {
        for (const browser of [account.admin, account.viewer]) {
          const reply = await call(route, browser);
          expect(reply.response.status, route).toBe(200);
          expect(reply.response.headers.get("cache-control")).toBe("no-store");
          const content = JSON.stringify(reply.json);
          expect(content).not.toContain(invoicePhone);
          expect(content).not.toContain(spokenPhone);
          expect(content).not.toContain(privateText);
          expect(content).not.toContain(privateKey);
        }
      }
      for (const route of [
        "summary",
        "signupSources",
        "customers",
        "computers",
        "audit",
        "grants",
        "setGrant",
        "renewEnrollment",
      ] as const)
        expect((await call(route, account.accounting)).response.status, route).toBe(403);
      for (const route of ["orders", "buyer"] as const)
        expect((await call(route, account.accounting)).response.status).toBe(200);
      expect(
        (await call("customers", account.viewer, { search: "cloud fixture own" })).json,
      ).toMatchObject({ rows: [{ phone: "•••047" }] });
      expect((await call("buyer", account.accounting)).json).toMatchObject({
        buyer: { phone: "•••047", address: `${keptAddress}, •••047` },
      });
      expect((await call("signupSources", account.admin)).json).toMatchObject({
        channels: expect.any(Array),
        referringDomains: expect.any(Array),
        utmSources: expect.any(Array),
      });
      expect((await call("signupSources", account.viewer)).response.status).toBe(200);
      expect((await call("signupSources", account.accounting)).response.status).toBe(403);
      expect((await call("signupSources", account.customer)).response.status).toBe(403);
      expect((await call("summary", account.admin)).json).toMatchObject({
        waitingInvoices: 1,
        runningComputers: 1,
      });
      expect((await call("issueInvoice", account.viewer)).response.status).toBe(403);
      expect((await call("setGrant", account.viewer)).response.status).toBe(403);
      expect((await call("renewEnrollment", account.viewer)).response.status).toBe(403);
      const issued = await Promise.all([
        call("issueInvoice", account.admin),
        call("issueInvoice", account.accounting),
      ]);
      expect(issued.map(({ response }) => response.status)).toEqual([200, 200]);
      expect((await call("issueInvoice", account.admin)).response.status).toBe(200);
      expect(
        await prisma.cloudOperationsEvent.count({
          where: { action: "invoiceIssued", target: fixtureOrderCode },
        }),
      ).toBe(1);
      expect((await call("orders", account.accounting, { waiting: true })).json).toEqual({
        rows: [],
        next: null,
      });
      await pruneAccountingInvoiceDetails(db.prisma, 0, new Date(Date.now() + 1000));
      expect((await call("buyer", account.accounting)).json).toEqual({
        buyer: null,
        erasedAt: expect.any(String),
      });
      expect(await prisma.$executeRaw`UPDATE cloud_operations_events SET target = 'changed'`).toBe(
        0,
      );
      expect(await prisma.cloudOperationsEvent.count({ where: { target: fixtureOrderCode } })).toBe(
        1,
      );
      expect(await prisma.$executeRaw`DELETE FROM cloud_operations_events`).toBe(0);
      expect(await db.prisma.$queryRaw`SELECT email FROM cloud_operations_grants`).toEqual([]);
    });

    it("enrolls only with a valid once-only code and confirms only with a registered device for this browser", async () => {
      const browser = account.enroll;
      const other = await session(browser.actor);
      const device = softwareAuthenticator("cloud.example.test", origin);
      const code = await issueCode(browser);
      const viewer = { ...account.viewer, confirmation: undefined };
      await issueCode(viewer);
      expect((await call("beginEnrollment", viewer, { code })).response.status).toBe(403);
      expect((await call("beginConfirmation", browser)).response.status).toBe(403);
      for (const rejected of [
        softwareAuthenticator("cloud.example.test", "https://other.example.test"),
        softwareAuthenticator("other.example.test", origin),
        softwareAuthenticator("cloud.example.test", origin, false),
      ]) {
        const started = await call("beginEnrollment", browser, { code });
        expect(started.response.status).toBe(200);
        expect(
          (
            await call("finishEnrollment", browser, {
              challengeId: started.json.challengeId,
              credential: rejected.create(JSON.parse(started.json.options).challenge),
            })
          ).response.status,
        ).toBe(403);
      }
      sendEmail.mockRejectedValueOnce(new Error("fixture email unavailable"));
      const enrollment = await call("beginEnrollment", browser, { code });
      expect(enrollment.response.status).toBe(200);
      const second = await call("beginEnrollment", other, { code });
      expect(second.response.status).toBe(200);
      const registration = {
        challengeId: enrollment.json.challengeId,
        credential: device.create(JSON.parse(enrollment.json.options).challenge),
      };
      expect((await call("finishEnrollment", other, registration)).response.status).toBe(403);
      expect((await call("finishEnrollment", browser, registration)).response.status).toBe(200);
      expect(sendEmail).toHaveBeenCalledWith(
        expect.objectContaining({
          to: browser.actor.email,
          subject: "Thiết bị mới cho mục vận hành VNBot",
        }),
      );
      expect(
        (
          await call("finishEnrollment", other, {
            challengeId: second.json.challengeId,
            credential: softwareAuthenticator("cloud.example.test", origin).create(
              JSON.parse(second.json.options).challenge,
            ),
          })
        ).response.status,
      ).toBe(403);
      expect((await call("beginEnrollment", browser, { code })).response.status).toBe(403);
      const ordinary = softwareAuthenticator("cloud.example.test", origin);
      const ordinaryCredential = ordinary.create("fixture-account-challenge");
      await prisma.passkey.create({
        data: {
          id: "fixture-ordinary-passkey",
          userId: browser.actor.userId,
          credentialID: ordinaryCredential.id,
          publicKey: "fixture ordinary public key",
          counter: 0,
          deviceType: "singleDevice",
          backedUp: false,
        },
      });
      const unusable = await call("beginConfirmation", browser);
      expect(
        JSON.parse(unusable.json.options).allowCredentials.map(({ id }: { id: string }) => id),
      ).not.toContain(ordinaryCredential.id);
      expect(
        (
          await call("finishConfirmation", browser, {
            challengeId: unusable.json.challengeId,
            credential: ordinary.get(JSON.parse(unusable.json.options).challenge),
          })
        ).response.status,
      ).toBe(403);
      const start = await call("beginConfirmation", browser);
      expect(JSON.parse(start.json.options).userVerification).toBe("required");
      const proof = {
        challengeId: start.json.challengeId,
        credential: device.get(JSON.parse(start.json.options).challenge),
      };
      expect((await call("finishConfirmation", other, proof)).response.status).toBe(403);
      const accepted = await call("finishConfirmation", browser, proof);
      expect(accepted.response.status).toBe(200);
      browser.confirmation = accepted.response.headers.getSetCookie()[0]?.split(";")[0];
      expect(browser.confirmation?.startsWith("__Host-")).toBe(true);
      expect((await call("finishConfirmation", browser, proof)).response.status).toBe(403);
      expect((await call("summary", { ...browser, confirmation: undefined })).response.status).toBe(
        403,
      );
      expect(
        (await call("summary", { ...other, confirmation: browser.confirmation })).response.status,
      ).toBe(403);
      expect((await call("summary", browser)).response.status).toBe(200);
      const secondDevice = await call("beginEnrollment", browser, {});
      expect(secondDevice.response.status).toBe(200);
      expect((await call("beginEnrollment", other, {})).response.status).toBe(403);
      expect(
        (
          await call("finishEnrollment", browser, {
            challengeId: secondDevice.json.challengeId,
            credential: softwareAuthenticator("cloud.example.test", origin).create(
              JSON.parse(secondDevice.json.options).challenge,
            ),
          })
        ).response.status,
      ).toBe(200);
      expect(
        await prisma.cloudOperationsEvent.count({
          where: { actorEmail: browser.actor.email, action: "passkeyEnrolled" },
        }),
      ).toBe(2);
      expect(
        await prisma.cloudOperationsEvent.count({
          where: { actorEmail: browser.actor.email, action: "passkeyFailed" },
        }),
      ).toBe(3);
    });

    it("ends an idle confirmation although the page keeps reading, and moves it only for a person", async () => {
      const viewer = account.viewer;
      const at = new Date(Date.now() - 29 * 60_000);
      await seedConfirmation(viewer, at);
      const lastUsed = async () =>
        (
          await prisma.cloudOperationsConfirmation.findUniqueOrThrow({
            where: { sessionId: viewer.sessionId },
          })
        ).lastUsedAt;
      for (const route of ["summary", "customers", "orders", "passkeyStatus"] as const)
        expect((await call(route, viewer)).response.status, route).toBe(200);
      expect(await lastUsed()).toEqual(at);
      const kept = await call("keepOpen", viewer);
      expect(kept.response.status).toBe(200);
      expect(Date.parse(kept.json.expiresAt)).toBeGreaterThan(Date.now() + 29 * 60_000);
      expect(+(await lastUsed())).toBeGreaterThan(+at);
      await seedConfirmation(viewer, new Date(Date.now() - 31 * 60_000));
      expect((await call("keepOpen", viewer)).response.status).toBe(403);
    });

    it("asks for no invoice once an order's money went back, and still for one kept in part", async () => {
      await seedConfirmation(account.accounting);
      const order = async (code: string, refunded: number) => {
        const { id } = await prisma.billingOrder.create({
          data: {
            organizationId,
            orderCode: code,
            tier: "pro",
            interval: "month",
            currency: "vnd",
            amountMinor: 100,
            status: "paid",
            receivedMinor: 100,
            paidAt: new Date(),
            expiresAt: new Date(),
            accountNumber: "fixture-account",
          },
        });
        const payment = await prisma.billingPayment.create({
          data: {
            provider: "fixture",
            providerEventId: code,
            orderId: id,
            matchedCode: code,
            amountMinor: 100,
            currency: "vnd",
            direction: "in",
            content: code,
            outcome: "applied",
          },
        });
        await prisma.billingRefundRecord.create({
          data: { paymentId: payment.id, amountVnd: refunded, operator: "fixture", reason: "test" },
        });
      };
      await order("VNBFULLREFUND", 100);
      await order("VNBPARTREFUND", 40);
      const waiting = await call("orders", account.accounting, { waiting: true });
      const codes = waiting.json.rows.map((row: { code: string }) => row.code);
      expect(codes).toContain("VNBPARTREFUND");
      expect(codes).not.toContain("VNBFULLREFUND");
      const all = await call("orders", account.accounting, {});
      expect(
        all.json.rows.find((row: { code: string }) => row.code === "VNBFULLREFUND").status,
      ).toBe("refunded");
      const refused = await call("issueInvoice", account.accounting, { code: "VNBFULLREFUND" });
      expect(refused.response.status).toBe(409);
      expect(
        (await call("issueInvoice", account.accounting, { code: "VNBPARTREFUND" })).response.status,
      ).toBe(200);
      // The account can be gone before the refund; its payment then only carries the code.
      await prisma.billingOrder.delete({ where: { orderCode: "VNBFULLREFUND" } });
      expect(
        (await call("issueInvoice", account.accounting, { code: "VNBFULLREFUND" })).response.status,
      ).toBe(409);
    });

    it("lets an account carry a very long name", async () => {
      const name = Array.from({ length: 200 }, () => randomUUID()).join("");
      await expect(
        prisma.user.update({ where: { id: account.customer.actor.userId }, data: { name } }),
      ).resolves.toMatchObject({ name });
    });

    it("limits code guesses and expires old enrollments, idle confirmations and signed-out sessions", async () => {
      const browser = account.enroll;
      const expired = await issueCode(browser, new Date(Date.now() - 25 * 3_600_000));
      expect((await call("beginEnrollment", browser, { code: expired })).response.status).toBe(403);
      const code = await issueCode(browser);
      for (let attempt = 0; attempt < 5; attempt++)
        expect(
          (await call("beginEnrollment", browser, { code: "invalid-fixture-code" })).response
            .status,
        ).toBe(403);
      expect((await call("beginEnrollment", browser, { code })).response.status).toBe(403);
      const viewer = account.viewer;
      const now = Date.now();
      await seedConfirmation(viewer, new Date(now - 31 * 60_000));
      expect((await call("summary", viewer)).response.status).toBe(403);
      await seedConfirmation(viewer, new Date(now - 8 * 3_600_000), new Date(now));
      expect((await call("summary", viewer)).response.status).toBe(403);
      const signedOut = await session(viewer.actor);
      await seedConfirmation(signedOut);
      await prisma.session.delete({ where: { id: signedOut.sessionId } });
      expect((await call("summary", signedOut)).response.status).toBe(401);
      expect(
        await prisma.cloudOperationsConfirmation.findUnique({
          where: { sessionId: signedOut.sessionId },
        }),
      ).toBeNull();
    });

    it("follows operations changes only with a live confirmation and sends a final refresh on revocation", async () => {
      const browser = await session(account.admin.actor);
      const changed = deferred<void>();
      const router = createRouter({
        ...deps,
        events: {
          ...deps.events,
          async *followChatAlerts() {
            yield* [];
          },
          async *followSpaceChanges(scope): AsyncGenerator<SpaceChangeKind> {
            if (scope !== cloudOperationsChangesScope) return;
            yield "cloudOperations";
            await changed.promise;
            yield "cloudOperations";
          },
        },
      });
      const subscribe = () =>
        createRouterClient(router, {
          context: {
            actor: browser.actor,
            spacePaused: false,
            sessionId: browser.sessionId,
            request: new Request(origin, {
              headers: { origin, cookie: browser.confirmation ?? "" },
            }),
          },
        }).notifications.subscribe({ cloudOperations: true });

      const unconfirmed = await subscribe();
      expect((await unconfirmed.next()).done).toBe(true);
      await seedConfirmation(browser);
      const confirmed = await subscribe();
      try {
        expect(await confirmed.next()).toMatchObject({ value: { type: "cloudOperations" } });
        await prisma.cloudOperationsConfirmation.delete({
          where: { sessionId: browser.sessionId },
        });
        changed.resolve();
        expect(await confirmed.next()).toMatchObject({ value: { type: "cloudOperations" } });
        expect((await confirmed.next()).done).toBe(true);
      } finally {
        changed.resolve();
        await confirmed.return?.();
      }
    });

    it("removes grants and confirmations without authorizing another admin area, and closes all enrollment", async () => {
      const { admin, viewer, accounting } = account;
      await seedConfirmation(viewer);
      const removed = await call("setGrant", admin, { email: viewer.actor.email, role: null });
      expect(removed.response.status).toBe(200);
      expect((await call("summary", viewer)).response.status).toBe(403);
      expect((await call("passkeyStatus", viewer)).response.status).toBe(403);
      const other = await app.request("/rpc/accessGrants/list", {
        method: "POST",
        headers: {
          origin,
          cookie: `session=${accounting.token}`,
          "content-type": "application/json",
        },
        body: "{}",
      });
      expect(other.status).toBe(403);
      sendEmail.mockClear();
      const granted = await call("setGrant", admin, {
        email: "future@example.test",
        role: "viewer",
      });
      expect(granted.response.status).toBe(200);
      expect(granted.json.code).toEqual(expect.any(String));
      expect(
        (await call("setGrant", admin, { email: "future@example.test", role: "accounting" }))
          .response.status,
      ).toBe(200);
      await vi.waitFor(() => expect(sendEmail).toHaveBeenCalledTimes(2));
      expect(sendEmail).toHaveBeenCalledWith(
        expect.objectContaining({
          to: admin.actor.email,
          subject: "Quyền vận hành VNBot đã thay đổi",
        }),
      );
      const renewed = await call("renewEnrollment", admin, { email: accounting.actor.email });
      expect(renewed.response.status).toBe(200);
      expect((await call("orders", accounting)).response.status).toBe(403);
      const cliContext = { prisma: db.prisma, env: { adminEmails: [] } } as unknown as AdminContext;
      const close = cloudOperationsClose.parse([], { confirm: true });
      expect(await close?.(cliContext)).toMatchObject({ json: { closed: true } });
      expect((await call("summary", admin)).response.status).toBe(403);
      expect((await call("passkeyStatus", admin)).json).toEqual({
        hasDevice: false,
        expiresAt: null,
      });
      expect(
        (await call("beginEnrollment", accounting, { code: renewed.json.code })).response.status,
      ).toBe(403);
      expect(
        await prisma.cloudOperationsEvent.count({ where: { action: "operationsClosed" } }),
      ).toBe(1);
      const enrollAdmin = cloudOperationsEnroll.parse([admin.actor.email], { confirm: true });
      expect(await enrollAdmin?.(cliContext)).toMatchObject({ json: { code: expect.any(String) } });
      const wrongRole = cloudOperationsEnroll.parse([accounting.actor.email], { confirm: true });
      await expect(wrongRole?.(cliContext)).rejects.toThrow(/quản trị viên/);
    });
  },
);
