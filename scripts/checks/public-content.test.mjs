import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { env } from "node:process";
import { test } from "node:test";
import { checkPath, checkText } from "./public-content.mjs";

test("private files stay out of the public tree, even in nested folders", () => {
  for (const file of [
    "ops/.env",
    "support/.env.production.local",
    "tools/credentials.json",
    "docs/id_ed25519",
    "docs/client.p12",
    "docs/meeting notes.md",
    "review/Agent-Transcript.jsonl",
    "docs/internal-plans/pricing.md",
    "sales/pitch_deck.pptx",
    "reports/Doanh thu.xlsx",
    "docs/Kế-hoạch-nội-bộ.md",
    "ops/private.env",
    "docs/test.pem",
    "ops/config.private.json",
  ])
    assert.ok(checkPath(file));

  for (const file of [
    ".env.example",
    "ops/.env.test.example",
    "docs/self-host-secrets.md",
    "apps/mobile/app/meeting-transcript.tsx",
    "billing/plan.ts",
    "docs/price-list.md",
  ])
    assert.equal(checkPath(file), undefined);
});

test("public content checks give a reason without echoing the matched content", () => {
  const sample = "synthetic";
  for (const text of [
    `/home/${sample}/repo`,
    `C:\\Users\\${sample}\\project`,
    `/Users/${sample}/Desktop`,
    `C:\\Users\\${sample} Account\\project`,
    ["Strictly", "confidential"].join(" "),
    "# Confidential",
    ["Nội bộ", "không công khai"].join(" – "),
    ["Internal", "roadmap"].join(" "),
    ["Doanh thu nội bộ", "123 đ"].join(": "),
    ["Unit cost", "$12"].join(": "),
    ["Monthly recurring revenue", "$123"].join(" = "),
    ["t3-thread", "//synthetic"].join(":"),
  ]) {
    const reason = checkText(text);
    assert.ok(reason);
    assert.ok(!reason.includes(text));
  }
  for (const text of [
    "Price: $12 per month",
    "Xem báo cáo doanh thu",
    "A confidential OAuth client",
    "/home/user/work /Users/example/demo C:\\Users\\you\\docs",
  ])
    assert.equal(checkText(text), undefined);
});

function git(...args) {
  const { status, stdout } = spawnSync("git", args, {
    cwd: new URL("../../", import.meta.url),
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
  });
  if (status !== 0)
    assert.fail("Could not inspect the public tree. Check the checkout and diff size.");
  return stdout;
}

test("tracked files, documentation and pull request additions are safe for public review", () => {
  for (const file of git("ls-files", "-z").split("\0")) {
    const reason = checkPath(file);
    if (reason) assert.fail(reason);
  }
  const docs = git("grep", "--cached", "-Ih", "-e", ".", "--", "*.md", "*.mdx", "*.txt", "*.rst");
  const reason = checkText(docs);
  if (reason) assert.fail(reason);
  if (env.GITHUB_EVENT_NAME === "pull_request" && env.GITHUB_EVENT_PATH) {
    let pr;
    try {
      pr = JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, "utf8")).pull_request;
    } catch {
      assert.fail("Could not inspect pull request metadata.");
    }
    const problem = checkText([pr.title, pr.body, pr.head.ref].join("\n"));
    if (problem) assert.fail(problem);
  }
  if (env.CI) {
    const diff = git(
      "diff",
      "--no-ext-diff",
      "--no-textconv",
      "--no-color",
      "--output-indicator-new=>",
      "-U0",
      "HEAD^1",
      "HEAD",
    );
    for (const line of diff.split("\n")) {
      if (!line.startsWith(">")) continue;
      const added = checkText(line.slice(1));
      if (added) assert.fail(added);
    }
  }
});
