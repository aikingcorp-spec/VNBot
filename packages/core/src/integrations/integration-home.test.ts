import { expect, it } from "vitest";
import { appGroup, appMarket, popularApps } from "./integration-home.js";
import { appCategory } from "./plugin-catalog.js";

const app = (slug: string, name = slug) => ({ slug, name });

it("puts the apps of the person's market first and never leaves a gap for a missing one", () => {
  const apps = ["slack", "googlesheets", "gmail", "whatsapp", "facebook", "googlecalendar"].map(
    (slug) => app(slug),
  );
  expect(popularApps(apps, "vietnam").map(({ slug }) => slug)).toEqual([
    "facebook",
    "gmail",
    "googlesheets",
    "googlecalendar",
    "slack",
  ]);
  expect(popularApps(apps, "world")[0]?.slug).toBe("whatsapp");
  expect(popularApps([app("google_sheets", "Google Sheets")], "vietnam")).toHaveLength(1);
});

it("reads the market from the language or the clock", () => {
  expect(appMarket("vi", "Europe/Berlin")).toBe("vietnam");
  expect(appMarket("en", "Asia/Saigon")).toBe("vietnam");
  expect(appMarket("en", "Asia/Bangkok")).toBe("world");
});

it("files an app under one plain group whichever catalog names it", () => {
  expect(appGroup(appCategory(app("googlesheets", "Google Sheets")))).toBe("work");
  expect(appGroup(appCategory(app("x1", "Shopify")))).toBe("sell");
  expect(appGroup(appCategory(app("github", "GitHub")))).toBe("build");
  expect(appGroup(appCategory(app("whatsapp", "WhatsApp")))).toBe("chat");
  expect(appGroup(appCategory(app("orbit", "Orbit")))).toBeNull();
});
