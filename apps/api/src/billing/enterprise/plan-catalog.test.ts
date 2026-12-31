// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import { SepayBillingProvider } from "@rakazo/adapters";
import { expect, it } from "vitest";
import { byokTierOffers } from "../byok-terms.js";

it("offers Standard and Pro at their VND prices and measures hours at both sizes", async () => {
  const provider = new SepayBillingProvider({
    bankCode: "TEST",
    bankName: "Test",
    accountNumber: "000",
    accountHolder: "Test",
  });
  const offers = byokTierOffers(true, 50_000, await provider.getByokCatalog(), true);
  expect(offers).toMatchObject([
    {
      tier: "standard",
      name: "Standard",
      monthlyPriceCents: 199000,
      annualPriceCents: 1990000,
      computerSize: "standard",
      computerHours: 100,
      hoursAtPlanSize: 100,
      memberLimit: 5,
      storageLimitBytes: 10_000_000_000,
    },
    {
      tier: "pro",
      name: "Pro",
      monthlyPriceCents: 599000,
      annualPriceCents: 5990000,
      computerSize: "large",
      computerHours: 300,
      hoursAtPlanSize: 150,
      memberLimit: 20,
      storageLimitBytes: 30_000_000_000,
    },
  ]);
});
