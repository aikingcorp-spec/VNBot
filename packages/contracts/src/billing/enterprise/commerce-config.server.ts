// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { CommerceConfigSchema } from "@rakazo/contracts/commerce";
import defaults from "./commerce-config.json" with { type: "json" };

type PricingConfig = Pick<ReturnType<typeof CommerceConfigSchema.parse>, "prepaid" | "showcase">;
let cached: { path: string; pricing: PricingConfig } | undefined;

// Size checks run synchronously. Deployment settings change on restart.
export function prepaidPricingConfig() {
  const path = process.env.COMMERCE_CONFIG_PATH;
  if (!path) return undefined;
  if (cached?.path !== path) {
    const { prepaid, showcase } = CommerceConfigSchema.parse(
      JSON.parse(readFileSync(path, "utf8")),
    );
    cached = { path, pricing: { prepaid, showcase } };
  }
  return cached.pricing;
}

export function prepaidConfig() {
  return prepaidPricingConfig()?.prepaid;
}

export function commerceDemoEnabled() {
  return (
    process.env.COMMERCE_DEMO === "1" &&
    (process.env.NODE_ENV === "development" || process.env.NODE_ENV === "test")
  );
}

export async function readCommerceConfig(includeEnded = false) {
  const path = process.env.COMMERCE_CONFIG_PATH;
  const config = CommerceConfigSchema.parse(
    path ? JSON.parse(await readFile(path, "utf8")) : defaults,
  );
  const demo = commerceDemoEnabled();
  const visible = (item: { enabled: boolean; demo: boolean }) =>
    item.enabled && (!item.demo || demo);
  return {
    prepaid: config.prepaid,
    benefits: config.benefits.filter(visible),
    launchOffers: config.launchOffers.filter(
      (offer) =>
        visible(offer) &&
        Date.parse(offer.startsAt) <= Date.now() &&
        (includeEnded || Date.now() < Date.parse(offer.endsAt)),
    ),
    referralMilestones: config.referralMilestones.filter(visible),
  };
}
