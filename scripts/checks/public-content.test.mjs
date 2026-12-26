import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { env } from "node:process";
import { test } from "node:test";
import { checkProductSummary } from "./product-summary.mjs";
import { checkChangePath, checkPath, checkText } from "./public-content.mjs";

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
    ["**Doanh thu", "** 12"].join(":"),
    ['{"revenue"', "12}"].join(":"),
    ["ARR", "12"].join(" = "),
    ["ARR nội bộ", "12"].join(": "),
    ["arr nội bộ", "12"].join(": "),
    ["Revenue", "**$12**"].join(": "),
    ["**Doanh thu:**", "**12 đ**"].join(" "),
    ["Monthly recurring revenue", "$123"].join(" = "),
    ["t3-thread", "//synthetic"].join(":"),
  ]) {
    const reason = checkText(text);
    assert.ok(reason);
    assert.ok(!reason.includes(text));
  }
  for (const text of [
    "Price: $12 per month",
    "const arr = 0;",
    "Xem báo cáo doanh thu",
    "A confidential OAuth client",
    "/home/user/work /Users/example/demo C:\\Users\\you\\docs",
  ])
    assert.equal(checkText(text), undefined);
});

test("quoted and formatted amounts keep the same privacy check", () => {
  for (const label of ['"revenue":', "ARR =", "Doanh thu nội bộ:"]) {
    for (const quote of ["", "'", '"']) {
      for (const currency of ["", "$", "€", "₫"]) {
        for (const gap of ["", " ", "\t"]) {
          const amount = `${quote}${gap}${currency}${gap}12${quote}`;
          assert.ok(checkText(`${label} ${amount}`));
          assert.ok(checkText(`${label} **${amount}**`));
          assert.equal(checkText(`Price: ${amount}`), undefined);
        }
      }
    }
  }
});

function git(...args) {
  const { error, status, stdout } = spawnSync("git", args, {
    cwd: new URL("../../", import.meta.url),
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
  });
  if (error?.code === "ENOBUFS")
    assert.fail(`Git ${args[0]} exceeded the public-tree output buffer.`);
  if (status !== 0)
    assert.fail(
      `Could not inspect the public tree with git ${args[0]}. Fetch the base and commit history.`,
    );
  return stdout;
}

function checkPaths(paths) {
  for (const file of paths.split("\0")) {
    const reason = checkPath(file) || checkText(file);
    if (reason) assert.fail(reason);
  }
}

test("commit and PR summaries describe product changes", () => {
  for (const text of [
    "chore: pull upstream",
    "feat: upgrade the VNBot platform to Rakazo v0.30.0",
    "Update server switching\n\nKéo upstream về",
    "Đồng bộ từ upstream",
    "Upstream-sync",
    "Pulled changes from upstream",
    "Upstream-adapted: abcdef",
    "cap nhat tu upstream",
  ])
    assert.ok(checkProductSummary(text));
  for (const text of [
    "Open each saved server in a separate window",
    "Handle an upstream proxy timeout",
    "Update upstream proxy headers",
    "Keep license notices in source distributions",
  ])
    assert.equal(checkProductSummary(text), undefined);
});

test("tracked files, documentation and pull request additions are safe for public review", async () => {
  checkPaths(git("ls-files", "-z"));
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
    const summary = checkProductSummary([pr.title, pr.body].join("\n"));
    if (summary) assert.fail(summary);
  }
  checkChanges("--cached");
  await checkAddedLines("--cached");
  if (env.CI && !env.PUBLIC_CHANGE_BASE) {
    checkChanges("HEAD^1", "HEAD");
    await checkAddedLines("HEAD^1", "HEAD");
  }
  if (env.PUBLIC_CHANGE_BASE) {
    for (const commit of outgoingCommits(env.PUBLIC_CHANGE_BASE)) {
      const text = git("log", "-1", "--format=%B", commit);
      const message = checkText(text);
      // An open PR can contain published commits that predate this convention.
      if (git("ls-tree", "--name-only", commit, "--", "scripts/checks/product-summary.mjs")) {
        const summary = checkProductSummary(text);
        if (summary) assert.fail(summary);
      }
      if (message) assert.fail(message);
      const parent = `${commit}^1`;
      checkChanges(parent, commit);
      await checkAddedLines(parent, commit);
    }
  }
});

// A platform upgrade can produce a patch larger than the synchronous Git buffer.
// Read the complete patch in order without retaining it or printing any matched text.
async function checkAddedLines(...refs) {
  const diff = spawn(
    "git",
    [
      "diff",
      "--no-ext-diff",
      "--no-textconv",
      "--no-color",
      "--no-renames",
      "--output-indicator-new=>",
      "-U0",
      ...refs,
    ],
    { cwd: new URL("../../", import.meta.url), stdio: ["ignore", "pipe", "ignore"] },
  );
  const completed = new Promise((resolve) => {
    diff.once("error", () => resolve(false));
    diff.once("close", (status) => resolve(status === 0));
  });
  try {
    await inspectPatch(diff.stdout.setEncoding("utf8"));
    assert.ok(await completed, "Could not inspect the complete public diff.");
  } finally {
    if (diff.exitCode === null) diff.kill();
  }
}

async function inspectPatch(chunks) {
  function inspect(line) {
    if (!line.startsWith(">")) return;
    const reason = checkText(line.slice(1));
    if (reason) assert.fail(reason);
  }

  // Git delimits records with LF. A bare CR can be part of the added text.
  let pending = "";
  for await (const chunk of chunks) {
    const lines = (pending + chunk).split("\n");
    pending = lines.pop();
    for (const line of lines) inspect(line);
  }
  inspect(pending);
}

test("scan complete additions across chunks and embedded carriage returns", async () => {
  const sample = "synthetic";
  const path = `/home/${sample}/repo`;
  await inspectPatch([`-${path}\n>ok\n`]);
  await assert.rejects(inspectPatch([">prefix\r/home/", sample, "/repo"]), (error) => {
    assert.equal(error.message, checkText(path));
    return true;
  });
});

function checkChanges(...refs) {
  const entries = git(
    "diff",
    "--no-renames",
    "--diff-filter=AMT",
    "--name-status",
    "-z",
    ...refs,
  ).split("\0");
  for (let i = 0; i < entries.length - 1; i += 2) {
    const reason = checkChangePath(entries[i + 1], entries[i]);
    if (reason) assert.fail(reason);
  }
}

test("documents stay private even with generic names, hidden extensions or a renamed path", () => {
  for (const file of [
    "readme",
    "a/b.MDX",
    "draft.docx",
    "notes.xlsm",
    "x.PDF",
    "budget.csv",
    "dashboard.html",
    "a.txt",
    "release.pptx",
    "a.rar",
    "a.zip",
    "docs/x.json",
    "packages/demo/docs/weekly.json",
    "exports/chart.png",
    "a/Reports/chart.png",
    "plan.md ",
    "apps/web/other.html",
    "apps/web/x.md",
  ]) {
    assert.ok(checkChangePath(file, "A"));
  }
  assert.ok(checkChangePath("apps/web/index.html", "T"));
  assert.ok(checkChangePath("reports/NOTICE.txt", "A"));
  for (const file of [
    "LICENSE",
    "NOTICE.md",
    "assets/Font-OFL.txt",
    "apps/web/report.ts",
    "src/plans/index.ts",
  ])
    assert.equal(checkChangePath(file, "A"), undefined);
  assert.equal(checkChangePath("apps/web/index.html", "M"), undefined);
  assert.equal(checkChangePath("docs/build-a-plugin.md", "M"), undefined);
  assert.equal(checkChangePath("README.md", "M"), undefined);
  assert.ok(checkChangePath("README.md", "A"));
  assert.ok(checkChangePath("docs/build-a-plugin.md", "A"));
  assert.equal(checkChangePath("docs/bot-api.md", "A"), undefined);
  assert.ok(checkChangePath("docs/bot-api.md", "T"));
  assert.ok(checkChangePath("docs/evals/history-findings.md", "M"));
  assert.ok(checkChangePath("docs/internal-roadmap.md", "M"));
  assert.ok(checkChangePath("docs/computer.pdf", "M"));
});

// New staging branches have no previous SHA. Inspect commits beyond the
// already published main and integration branches, including intermediate trees.
// Commits already in a published release tag are public; only newer commits need review.
function outgoingCommits(before, run = git) {
  const released = "--tags=v[0-9]*";
  let range = [
    "HEAD",
    "--not",
    "refs/remotes/origin/main",
    "--remotes=origin/integration/*",
    released,
  ];
  if (!/^0{40}$/.test(before)) {
    const base = run("rev-parse", "--verify", "--end-of-options", `${before}^{commit}`).trim();
    // A pull request runs on the merge of its head into the base, so review the head's own commits.
    const [, first, second, extra] = run("rev-list", "--parents", "-n", "1", "HEAD")
      .trim()
      .split(" ");
    const tip = first === base && second && !extra ? second : "HEAD";
    range = [`${base}..${tip}`, "--not", released];
  }
  return run("rev-list", ...range)
    .split("\n")
    .filter(Boolean);
}

test("commits inside a published release tag are not reviewed again", () => {
  const dir = mkdtempSync(join(tmpdir(), "public-content-tags-"));
  const run = (...args) =>
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.test", ...args], {
      cwd: dir,
      encoding: "utf8",
    });
  try {
    run("init", "-q", "-b", "main");
    run("commit", "-q", "--allow-empty", "-m", "base");
    const base = run("rev-parse", "HEAD").trim();
    writeFileSync(join(dir, "guide.md"), "released\n");
    run("add", "guide.md");
    run("commit", "-q", "-m", "released guide");
    const released = run("rev-parse", "HEAD").trim();
    run("tag", "v1.0.0");
    run("tag", "preview-1");
    writeFileSync(join(dir, "notes.md"), "new\n");
    run("add", "notes.md");
    run("commit", "-q", "-m", "new notes");
    const fresh = run("rev-parse", "HEAD").trim();
    assert.deepEqual(outgoingCommits(base, run), [fresh]);
    run("tag", "-d", "v1.0.0");
    assert.deepEqual(
      outgoingCommits(base, run),
      [fresh, released],
      "preview tags do not exempt commits",
    );
    run("tag", "v1.0.0", released);
    // The pull request merge ref: the base merged with the head, as GitHub checks it out.
    run("switch", "-q", "--detach", base);
    run("merge", "-q", "--no-ff", "--no-edit", fresh);
    assert.deepEqual(
      outgoingCommits(base, run),
      [fresh],
      "the merge ref reviews only the head's commits",
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
