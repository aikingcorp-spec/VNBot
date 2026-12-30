// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import { describe, expect, it } from "vitest";
import { customerCare } from "./customer-care.js";

describe("customerCare", () => {
  it("reads rows saved with retired fields and images='ask' from an earlier release", async () => {
    const db = {
      customerChannel: {
        findUnique: async () => ({
          id: "ch_legacy",
          care: {
            guide: "Be brief.",
            guardPrices: true,
            sendFiles: "auto",
            images: "ask",
            replies: "auto",
          },
        }),
      },
    } as unknown as Parameters<typeof customerCare>[0];

    const care = await customerCare(db, { provider: "zalo", workspaceId: "biz:1" });

    expect(care.guide).toBe("Be brief.");
    expect(care.images).toBe("auto");
    expect(care.replies).toBe("auto");
    expect(care.whenStuck).toBe("");
  });
});
