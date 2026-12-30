// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import { expect, it } from "vitest";
import { creditBalance, creditsFromMicros, wholeCredits } from "../billing.js";
import { CommerceConfigSchema, prepaidComputerSizes } from "./commerce.js";

const CREDIT_CENTS = 0.17;

it("converts the provider's hourly rates to credits an hour", () => {
  expect([17_000, 34_000, 68_000].map((micros) => creditsFromMicros(micros, CREDIT_CENTS))).toEqual(
    [10, 20, 40],
  );
});

it("shows exactly the credits an allowance holds, and rounds any part of one down", () => {
  // Every whole number of credits survives the trip through fractional cents.
  for (let credits = 1; credits <= 5_000; credits++) {
    const cents = Number((credits * CREDIT_CENTS).toFixed(4));
    expect(wholeCredits(cents * 10_000, CREDIT_CENTS)).toBe(credits);
  }
  expect(creditBalance({ limitMicros: 85_000, usedMicros: 1 }, CREDIT_CENTS)).toEqual({
    left: 49,
    total: 50,
  });
  expect(creditBalance({ limitMicros: 85_000, usedMicros: 90_000 }, CREDIT_CENTS).left).toBe(0);
});

function prepaid(extra: object = {}, standard: object = {}) {
  const resources = { computerAllowanceCents: 8.5, computerHours: 5, storageGB: 1 };
  const paid = { ...resources, monthlyVnd: 100_000 };
  return CommerceConfigSchema.parse({
    benefits: [],
    prepaid: {
      trial: { ...resources, days: 7, referralDays: 1 },
      standard: { ...paid, ...standard },
      pro: paid,
      ...extra,
    },
  }).prepaid!;
}

it("offers a plan's configured sizes only where plans are shown in credits", () => {
  const sizes = { computerSizes: ["standard", "small"] };
  expect(prepaidComputerSizes(prepaid({ creditCents: CREDIT_CENTS }, sizes), "standard")).toEqual([
    "small",
    "standard",
  ]);
  expect(prepaidComputerSizes(prepaid({ creditCents: CREDIT_CENTS }), "standard")).toEqual([
    "standard",
  ]);
  expect(prepaidComputerSizes(prepaid({}, sizes), "standard")).toEqual(["standard"]);
});

it("refuses a plan without Standard and amounts finer than a micro-dollar", () => {
  expect(() => prepaid({}, { computerSizes: ["small"] })).toThrow();
  expect(() => prepaid({}, { computerAllowanceCents: 1.00001 })).toThrow();
  expect(() => prepaid({ creditCents: 0 })).toThrow();
});
