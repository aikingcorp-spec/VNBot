import { expect, test } from "@playwright/test";
import type { Bot } from "@rakazo/contracts";
import { activeBotId, completeOnboarding, rpc, signup } from "../helpers/helpers";

test("a new account's Chief creates a bot when asked", async ({ page }) => {
  await signup(page, `chief-bot-${Date.now()}@rakazo.test`, "password12", "Chief Bot");
  await completeOnboarding(page);
  const bots = () => rpc<Bot[]>(page, "bots/list", {});
  const chief = (await bots()).find((bot) => bot.id === activeBotId(page));
  expect(chief).toMatchObject({ name: "Chief", conversationMode: "private" });

  const composer = page.getByPlaceholder("Message Chief");
  await composer.fill("spawn a bot named Scout to research venues");
  await page.keyboard.press("Enter");
  await expect
    .poll(async () => (await bots()).map((bot) => bot.name), { timeout: 60_000 })
    .toContain("Scout");
});
