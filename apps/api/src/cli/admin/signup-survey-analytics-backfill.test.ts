import type { PrismaClient } from "@rakazo/db";
import { describe, expect, it, vi } from "vitest";
import { AdminCommandError } from "./admin-command.js";
import { backfillSignupSurveyAnalytics } from "./signup-survey-analytics-backfill.js";

const surveys: Array<{
  userId: string;
  role: string | null;
  reason: string | null;
  source: string | null;
}> = Array.from({ length: 201 }, (_, index) => ({
  userId: `user_${String(index).padStart(3, "0")}`,
  role: null,
  reason: index === 0 ? "   " : `Automate inbox for me@example.test #${index}`,
  source: index === 0 ? null : index === 200 ? "From friend@example.test on YouTube" : null,
}));
const guidedSurvey = {
  userId: "user_guided",
  role: "shop",
  reason: "Private shop workflow note from interview",
  source: null,
};

const findMany = vi.fn(
  async ({
    where,
    take,
    cursor,
  }: {
    where?: { role?: null };
    take: number;
    cursor?: { userId: string };
  }) => {
    const all = [...surveys, guidedSurvey].filter((row) =>
      where && "role" in where ? row.role === where.role : true,
    );
    const start = cursor ? all.findIndex((survey) => survey.userId === cursor.userId) + 1 : 0;
    return all.slice(start, start + take);
  },
);

const prisma = {
  signupSurvey: {
    findMany,
  },
} as unknown as PrismaClient;

describe("signup survey analytics backfill", () => {
  it("counts without sending anything on a dry run", async () => {
    await expect(backfillSignupSurveyAnalytics(prisma, "dry-run")).resolves.toMatchObject({
      json: { dryRun: true, surveys: 201, set: 200, empty: 1 },
    });
  });

  it("redacts emails, sets person properties, and delivers every page", async () => {
    const analytics = {
      capture: vi.fn(),
      setPersonProperties: vi.fn(),
      aliasVisitor: vi.fn(),
      flush: vi.fn(),
    };
    await expect(backfillSignupSurveyAnalytics(prisma, analytics)).resolves.toMatchObject({
      json: { dryRun: false, surveys: 201, set: 200, empty: 1 },
    });
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ role: null }),
      }),
    );
    expect(analytics.setPersonProperties).toHaveBeenCalledTimes(200);
    expect(analytics.setPersonProperties).not.toHaveBeenCalledWith(
      "user_guided",
      expect.anything(),
    );
    expect(analytics.setPersonProperties).toHaveBeenLastCalledWith("user_200", {
      signupSurveyReason: "Automate inbox for [redacted-email] #200",
      signupSurveySource: "From [redacted-email] on YouTube",
    });
    expect(analytics.flush).toHaveBeenCalledTimes(2);
    expect(analytics.capture).not.toHaveBeenCalled();
  });

  it("never sends rows with a role even if returned by the query", async () => {
    const unfilteredPrisma = {
      signupSurvey: {
        findMany: vi.fn(async () => [guidedSurvey]),
      },
    } as unknown as PrismaClient;
    const analytics = {
      capture: vi.fn(),
      setPersonProperties: vi.fn(),
      aliasVisitor: vi.fn(),
      flush: vi.fn(),
    };
    await expect(backfillSignupSurveyAnalytics(unfilteredPrisma, analytics)).resolves.toMatchObject(
      { json: { dryRun: false, surveys: 0, set: 0, empty: 0 } },
    );
    expect(analytics.setPersonProperties).not.toHaveBeenCalled();
  });

  it("refuses to run when product analytics is not configured", async () => {
    await expect(backfillSignupSurveyAnalytics(prisma, undefined)).rejects.toBeInstanceOf(
      AdminCommandError,
    );
  });
});
