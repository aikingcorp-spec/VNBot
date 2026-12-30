// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import type { PrismaClient } from "@rakazo/db";
import { describe, expect, it, vi } from "vitest";
import { cloudSignupSources } from "./cloud-operations-reads.js";

describe("cloudSignupSources", () => {
  it("groups known channels case-insensitively, hides free text as Khác, and splits 30d vs all time", async () => {
    const now = new Date("2026-12-25T12:00:00.000Z");
    const recent = new Date("2026-12-20T12:00:00.000Z");
    const older = new Date("2026-10-01T12:00:00.000Z");
    const privateFreeText = "Nghe qua anh Minh ở quán cà phê số 12";
    const prisma = {
      user: {
        findMany: vi.fn(async () => [
          {
            createdAt: recent,
            signupReferringDomain: "Example.COM",
            signupUtmSource: "Social_Launch",
            signupSurvey: { source: "facebook", createdAt: recent },
          },
          {
            createdAt: older,
            signupReferringDomain: "example.com",
            signupUtmSource: "social_launch",
            signupSurvey: { source: "FACEBOOK", createdAt: older },
          },
          {
            createdAt: recent,
            signupReferringDomain: "blog.example.org",
            signupUtmSource: "Newsletter",
            signupSurvey: { source: privateFreeText, createdAt: recent },
          },
          {
            createdAt: older,
            signupReferringDomain: null,
            signupUtmSource: null,
            signupSurvey: { source: "zalo", createdAt: older },
          },
        ]),
      },
    } as unknown as PrismaClient;

    const result = await cloudSignupSources(prisma, now);
    expect(result.channels).toEqual([
      { label: "Facebook", last30Days: 1, allTime: 2 },
      { label: "Khác", last30Days: 1, allTime: 1 },
      { label: "Zalo", last30Days: 0, allTime: 1 },
    ]);
    expect(result.referringDomains).toEqual([
      { label: "example.com", last30Days: 1, allTime: 2 },
      { label: "blog.example.org", last30Days: 1, allTime: 1 },
    ]);
    expect(result.utmSources).toEqual([
      { label: "social_launch", last30Days: 1, allTime: 2 },
      { label: "newsletter", last30Days: 1, allTime: 1 },
    ]);
    expect(JSON.stringify(result)).not.toContain(privateFreeText);
  });
});
