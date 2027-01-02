import type { Page } from "@playwright/test";
import { expect, test } from "@playwright/test";
import { completeOnboarding, rpc, signup, useExistingOnboarding } from "../helpers/helpers";

/**
 * Opens every place a person can reach, in Vietnamese, and compares the two sides: what the screen
 * offers, the server must accept. A refusal, a failed read or a page that never settles is a place
 * where the screen's idea of what is allowed differs from the server's.
 */
const SETTINGS = [
  "general",
  "activity",
  "spaces",
  "organization",
  "models",
  "voice",
  "memory",
  "confirmations",
  "messaging",
  "vault",
  "computer",
  "connection",
  "billing",
  "benefits",
  "usage",
  "wallet",
  "updates",
  "labs",
];
const PLACES = [
  "/app",
  "/app/artifacts",
  "/app/collections",
  "/app/customers",
  "/app/dashboard",
  "/app/mail",
  "/app/calendar",
  "/app?integrations=",
  "/app?skills=",
  "/app?templates=",
  "/app?mcp=",
  "/app?import=",
  ...SETTINGS.map((section) => `/app?settings=${section}`),
];
/** Names, codes, addresses and commands read the same in every language. */
function sameEverywhere(text: string) {
  return (
    /^(?:https?:|www\.|npx|pnpm|docker|curl)/u.test(text) ||
    text.split(" ").every((word) => !/^\p{Ll}/u.test(word))
  );
}
const ENGLISH =
  /\b(?:the|your|you|this|that|with|from|when|for|and|are|is|was|not|can|cannot|could|choose|connect|add|open|settings|available|unavailable|please|try|again|no|yet|when|where|use|used|set)\b/i;

async function visit(page: Page, path: string) {
  const failures: string[] = [];
  const onResponse = (response: import("@playwright/test").Response) => {
    const url = new URL(response.url());
    if (response.status() >= 400 && /^\/(?:rpc|api)\//.test(url.pathname))
      failures.push(`${response.status()} ${url.pathname}`);
  };
  const onError = (error: Error) => failures.push(`page error: ${error.message.slice(0, 200)}`);
  page.on("response", onResponse);
  page.on("pageerror", onError);
  await page.goto(path);
  await page.waitForLoadState("networkidle", { timeout: 4_000 }).catch(() => undefined);
  const loading = page.locator('[aria-busy="true"]:visible');
  await expect(loading)
    .toHaveCount(0, { timeout: 20_000 })
    .catch(() => undefined);
  const busy = await loading.count();
  const texts = await page.evaluate(() => {
    const found = new Set<string>();
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode;
      const parent = node.parentElement;
      const text = node.textContent?.trim().replace(/\s+/g, " ") ?? "";
      if (
        !parent ||
        text.length < 4 ||
        parent.closest("script,style,code,pre,[data-testid*=message],svg,title")
      )
        continue;
      if (parent.getClientRects().length) found.add(text);
    }
    for (const el of document.querySelectorAll("[aria-label],[placeholder]"))
      if (el.getClientRects().length)
        found.add((el.getAttribute("aria-label") ?? el.getAttribute("placeholder") ?? "").trim());
    return [...found];
  });
  page.off("response", onResponse);
  page.off("pageerror", onError);
  return {
    failures,
    busy,
    english: texts.filter(
      (text) =>
        ENGLISH.test(text) &&
        !sameEverywhere(text) &&
        !/[àáảãạăâđêèéẻẽẹìíỉĩịòóỏõọôơùúủũụưỳýỷỹỵ]/iu.test(text),
    ),
  };
}

async function report(page: Page, who: string) {
  await page.evaluate(() => localStorage.setItem("rakazo.uiLocale", "vi"));
  const lines: string[] = [];
  for (const path of PLACES) {
    const { failures, busy, english } = await visit(page, path);
    for (const failure of new Set(failures)) lines.push(`${who} ${path}: ${failure}`);
    if (busy) lines.push(`${who} ${path}: still loading`);
    for (const text of english) lines.push(`${who} ${path}: in English: ${text.slice(0, 140)}`);
  }
  return lines;
}

test("both sides agree on every place the owner and an invited member can open", async ({
  page,
  browser,
}) => {
  test.setTimeout(600_000);
  const stamp = Date.now();
  await useExistingOnboarding(page);
  await signup(page, `both-owner-${stamp}@example.test`, "password12", "Lan");
  await completeOnboarding(page);
  const { spaceId } = await rpc<{ spaceId: string }>(page, "me", {});
  const invite = await rpc<{ url: string }>(page, "spaces/invites/create", { spaceId });
  const token = new URL(invite.url).pathname.split("/").at(-1);

  const member = await (await browser.newContext()).newPage();
  await useExistingOnboarding(member);
  await signup(member, `both-member-${stamp}@example.test`, "password12", "Minh");
  await completeOnboarding(member);
  await rpc(member, "spaces/invites/accept", { token });
  await member.evaluate((id) => localStorage.setItem("rakazo:space-id", id), spaceId);

  expect([...(await report(page, "owner")), ...(await report(member, "member"))]).toEqual([]);
});
