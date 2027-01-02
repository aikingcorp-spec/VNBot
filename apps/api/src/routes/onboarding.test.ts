import { RPCHandler } from "@orpc/server/fetch";
import type { OnboardingChecklist } from "@rakazo/contracts";
import { expect, it } from "vitest";
import type { RouterDeps } from "../router.js";
import { createRouter } from "../router-test-support.js";

const none = async () => null;
const prisma = {
  user: { findUnique: async () => ({ createdAt: new Date() }) },
  space: {
    findUnique: async () => ({
      isDefault: true,
      createdByUserId: "user-a",
      organizationId: "org-a",
      organization: { billing: { status: "active", cancelAtPeriodEnd: false } },
    }),
  },
  message: { findFirst: none },
  run: { findFirst: none },
  connection: { findFirst: none },
  capabilityInstall: { findFirst: none },
  mcpServer: { findFirst: none },
  messagingIdentity: { findFirst: none },
  messagingInstallation: { findFirst: none },
  routine: { findFirst: none },
  bot: { count: async () => 0 },
  modelCreditEntry: { findMany: async () => [] },
};

it.each([true, false])("promises credits only where they can be spent (%s)", async (enabled) => {
  const handler = new RPCHandler(
    createRouter({
      billing: { modelCreditsEnabled: enabled },
      prisma,
      dataDir: "/tmp/onboarding-test",
      env: { webOrigin: "http://example.test", screenProxySecret: "test-only" },
      jobs: {},
    } as unknown as RouterDeps),
  );
  const { response } = await handler.handle(
    new Request("http://example.com/rpc/onboarding/checklist", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ json: {} }),
    }),
    {
      prefix: "/rpc",
      context: {
        actor: {
          spaceId: "space-a",
          userId: "user-a",
          email: "test@example.com",
          isDeploymentOwner: false,
        },
      },
    },
  );
  if (!response) throw new Error("The checklist route did not answer");
  expect(response.status).toBe(200);
  const { json } = (await response.json()) as { json: OnboardingChecklist };
  expect(json.eligible).toBe(true);
  expect(json.totalRewardCents > 0).toBe(enabled);
});

it("keeps the guide dismissed on subsequent reads, and never offers it to existing accounts", async () => {
  let latest = { id: "run-1", status: "cancelled" };
  let old: { id: string } | null = null;
  let walkEndedAt: Date | null = null;
  const users = new Map<string, boolean | null>([
    ["new-user", false],
    ["existing-user", null],
  ]);
  const handler = new RPCHandler(
    createRouter({
      prisma: {
        ...prisma,
        user: {
          findUnique: async ({ where }: { where: { id: string } }) => ({
            guidedOnboarding: true,
            buttonGuideDismissed: users.get(where.id),
            signupSurvey: { firstDayStartedAt: null, walkEndedAt },
          }),
          updateMany: async ({
            where,
            data,
          }: {
            where: { id: string; buttonGuideDismissed: boolean };
            data: { buttonGuideDismissed: boolean };
          }) => {
            if (users.get(where.id) !== where.buttonGuideDismissed) return { count: 0 };
            users.set(where.id, data.buttonGuideDismissed);
            return { count: 1 };
          },
        },
        bot: { findFirst: async () => ({ id: "chief" }) },
        signupSurvey: {
          updateMany: async ({ data }: { data: { walkEndedAt: Date } }) => {
            walkEndedAt = data.walkEndedAt;
          },
        },
        run: {
          findFirst: async ({ where }: { where: { createdAt?: unknown } }) =>
            where.createdAt ? old : latest,
        },
      },
      events: {},
      dataDir: "/tmp/onboarding-test",
      env: { webOrigin: "http://example.test", screenProxySecret: "test-only" },
      jobs: {},
    } as unknown as RouterDeps),
  );
  const call = async (action: "guideStatus" | "dismissGuide" | "endWalk", userId: string) => {
    const { response } = await handler.handle(
      new Request(`http://example.com/rpc/onboarding/${action}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      }),
      {
        prefix: "/rpc",
        context: {
          actor: {
            spaceId: "space-a",
            userId,
            email: "test@example.com",
            isDeploymentOwner: false,
          },
        },
      },
    );
    expect(response?.status).toBe(200);
    return (await response!.json()).json;
  };

  expect(await call("guideStatus", "existing-user")).toBeNull();
  expect(await call("guideStatus", "new-user")).toEqual({ botId: "chief", firstDay: null });
  latest = { id: "run-2", status: "completed" };
  expect(await call("guideStatus", "new-user")).toMatchObject({ completedRunId: "run-2" });
  // Someone who has used the bot for a while is not walked through it on another device.
  old = { id: "run-0" };
  expect(await call("guideStatus", "new-user")).toMatchObject({ walkOver: true });
  old = null;
  expect(await call("guideStatus", "new-user")).not.toHaveProperty("walkOver");
  expect(await call("endWalk", "new-user")).toEqual({ ok: true });
  expect(await call("guideStatus", "new-user")).toMatchObject({ walkOver: true });
  expect(await call("dismissGuide", "new-user")).toEqual({ ok: true });
  expect(await call("guideStatus", "new-user")).toBeNull();
});
