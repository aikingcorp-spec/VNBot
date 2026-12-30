// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import { describe, expect, it } from "vitest";
import { CommerceConfigSchema } from "./commerce.js";

const resources = { computerAllowanceCents: 11, computerHours: 25, storageGB: 7 };
const prepaid = {
  trial: { ...resources, days: 12, referralDays: 4 },
  standard: { ...resources, monthlyVnd: 123_000 },
  pro: { ...resources, monthlyVnd: 345_000 },
};
const config = { benefits: [], prepaid };

describe("pricing showcase config", () => {
  it("preserves legacy config without showcase fields", () => {
    const result = CommerceConfigSchema.parse(config);
    expect(result.prepaid).toEqual(prepaid);
    expect(result.showcase).toBeUndefined();
  });

  it("accepts grouped rows with independent tier values and optional copy", () => {
    const showcase = {
      banner: { lead: "Example campaign", title: "Example plans", endsLabel: "Ends on" },
      tiers: {
        trial: { tagline: "Example trial" },
        standard: { badge: "Example badge" },
        pro: { note: "Example note" },
      },
      rows: [
        {
          group: "Example group",
          label: "Example benefit",
          values: { trial: false, standard: true, pro: "Example level" },
          accent: ["standard", "pro"],
        },
      ],
      comparison: { text: "Example comparison", strike: "Example old", highlight: "Example new" },
    };
    expect(CommerceConfigSchema.parse({ ...config, showcase }).showcase).toEqual(showcase);
  });
});
