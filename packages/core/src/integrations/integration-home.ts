import type { ConnectionCatalogItem } from "@rakazo/contracts";
import { normalizeConnectorKey } from "./featured-connectors.js";
import type { PluginCategory } from "./plugin-catalog.js";

/** The filters over all apps on the Integrations page, in the order shown. */
export const APP_GROUPS = ["chat", "sell", "work", "build"] as const;
export type AppGroup = (typeof APP_GROUPS)[number];

const GROUP_OF_CATEGORY: Record<PluginCategory, AppGroup> = {
  communication: "chat",
  sales: "sell",
  marketing: "sell",
  finance: "sell",
  productivity: "work",
  people: "work",
  design: "work",
  data: "work",
  code: "build",
  ops: "build",
};

export function appGroup(category: string | null): AppGroup | null {
  return GROUP_OF_CATEGORY[category as PluginCategory] ?? null;
}

export type AppMarket = "vietnam" | "world";

/** Where a person most likely runs their shop. A Vietnamese screen abroad still counts. */
export function appMarket(locale: string, timeZone: string): AppMarket {
  return locale.startsWith("vi") || /^Asia\/(?:Ho_Chi_Minh|Saigon|Hanoi)$/.test(timeZone)
    ? "vietnam"
    : "world";
}

export const POPULAR_APP_COUNT = 6;

/** More than the count shown, so an app this deployment lacks leaves no gap. */
const POPULAR: Record<AppMarket, readonly string[]> = {
  vietnam: [
    "zalo",
    "facebook",
    "gmail",
    "googlesheets",
    "googlecalendar",
    "telegram",
    "googledrive",
    "notion",
    "shopify",
    "slack",
  ],
  world: [
    "whatsapp",
    "gmail",
    "googlesheets",
    "googlecalendar",
    "slack",
    "googledrive",
    "notion",
    "facebook",
    "telegram",
    "hubspot",
  ],
};

type NamedApp = Pick<ConnectionCatalogItem, "slug" | "name">;

/** The apps to offer first. Only apps that can really be opened here are ever returned. */
export function popularApps<T extends NamedApp>(apps: readonly T[], market: AppMarket): T[] {
  return POPULAR[market]
    .flatMap(
      (key) =>
        apps.find(
          (app) =>
            normalizeConnectorKey(app.slug) === key || normalizeConnectorKey(app.name) === key,
        ) ?? [],
    )
    .slice(0, POPULAR_APP_COUNT);
}
