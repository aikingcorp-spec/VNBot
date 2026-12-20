import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { stagingBuilderConfig } from "../../.github/scripts/staging-desktop-identity.mjs";

const root = new URL("../../", import.meta.url);
const require = createRequire(new URL("apps/desktop/package.json", root));
const { parse } = require("yaml");
const read = (path) => readFileSync(new URL(path, root), "utf8");

test("the checked-in preview configuration isolates stable desktop links and updates", () => {
  const { build } = JSON.parse(read("apps/desktop/package.json"));
  const preview = JSON.parse(read("apps/desktop/electron-builder.staging.json"));
  assert.ok(build.protocols.some(({ schemes }) => schemes.includes("vnbot")));
  assert.equal(preview.protocols, undefined);
  assert.equal(preview.publish, null);
  assert.deepEqual(preview, stagingBuilderConfig(build));
});

test("staging and stable release assemble native resources before packaging every desktop target", () => {
  for (const [channel, job] of [
    ["staging", "package"],
    ["release", "build"],
  ]) {
    const workflow = parse(read(`.github/workflows/${channel}-desktop.yml`));
    const steps = workflow.jobs[job].steps;
    const setup = steps.findIndex(
      (step) =>
        step.uses === "./.github/actions/setup-workspace" ||
        step.run === "pnpm install --frozen-lockfile",
    );
    const pin = steps.findIndex((step) => step.run?.includes("require-public"));
    assert.ok(setup >= 0 && pin > setup, `${channel} needs workspace imports for the pin check`);
    const nativeIndex = steps.findIndex((step) =>
      /^\s*pnpm --filter @rakazo\/desktop run build:native\b/m.test(step.run ?? ""),
    );
    const packages = steps
      .map((step, index) => (/\bexec electron-builder\b/.test(step.run ?? "") ? index : -1))
      .filter((index) => index >= 0);
    assert.ok(pin < nativeIndex);
    assert.ok(nativeIndex >= 0, `${channel} needs build:native`);
    assert.equal(steps[nativeIndex].if, undefined, `${channel} must build native on every runner`);
    assert.equal(steps[nativeIndex]["continue-on-error"], undefined);
    assert.ok(packages.length > 0, `${channel} needs an Electron packaging step`);
    assert.ok(
      packages.every((index) => index > nativeIndex),
      `${channel} packages too early`,
    );
  }
});

test("stable release requires and uploads the configured MSI and Debian targets", () => {
  const { build } = JSON.parse(read("apps/desktop/package.json"));
  const { jobs } = parse(read(".github/workflows/release-desktop.yml"));
  const upload = jobs.build.steps.find((step) => step.uses?.startsWith("actions/upload-artifact@"));
  const verify = jobs.publish.steps.find(
    (step) => step.name === "Verify the complete stable update feed",
  );
  for (const [os, extension] of [
    ["win", "msi"],
    ["linux", "deb"],
  ]) {
    assert.ok(build[os].target.some(({ target }) => target === extension));
    assert.ok(upload.with.path.split("\n").includes(`apps/desktop/out/*.${extension}`));
    assert.ok(verify.run.includes(`compgen -G 'release-artifacts/*.${extension}'`));
  }
});

test("a manual desktop candidate must match both the checkout and desktop version", () => {
  const workflow = parse(read(".github/workflows/staging-desktop.yml"));
  assert.equal(workflow.on.workflow_dispatch.inputs.candidate.default, "");
  const steps = workflow.jobs.package.steps;
  assert.equal(steps.filter((step) => step.env?.CANDIDATE).length, 1);
  const gate = steps.findIndex((step) => step.env?.CANDIDATE);
  assert.ok(gate > 0 && gate < steps.findIndex((step) => step.uses?.endsWith("setup-workspace")));
  const sha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
  const { version } = JSON.parse(read("apps/desktop/package.json"));
  for (const [candidate, expected] of [
    [`${sha}@${version}`, 0],
    [`stale@${version}`, 1],
    [`${sha}@0.0.0`, 1],
  ]) {
    const result = spawnSync("bash", ["-ec", steps[gate].run], {
      cwd: root,
      env: { ...process.env, CANDIDATE: candidate },
    });
    assert.equal(result.status, expected, result.stderr?.toString());
  }
});

test("stable builds reject stale update hashes and publication rejects changed downloads", (t) => {
  const { jobs } = parse(read(".github/workflows/release-desktop.yml"));
  const { version } = JSON.parse(read("apps/desktop/package.json"));
  const build = jobs.build.steps.find(
    (step) => step.name === "Verify the packaged native manifest and VNBot update feed",
  );
  const publish = jobs.publish.steps.find(
    (step) => step.name === "Verify the complete stable update feed",
  );
  const cwd = mkdtempSync(join(tmpdir(), "desktop release "));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  symlinkSync(new URL(".github", root), join(cwd, ".github"), "junction");
  const desktop = join(cwd, "apps/desktop");
  const out = join(desktop, "out");
  const resources = join(out, "win-unpacked/resources");
  for (const directory of [join(desktop, "build/native"), join(resources, "native")]) {
    mkdirSync(directory, { recursive: true });
    writeFileSync(join(directory, "manifest.json"), "{}");
  }
  writeFileSync(
    join(resources, "app-update.yml"),
    "provider: generic\nurl: https://dl.vnbot.run/desktop/\n",
  );
  const exe = join(out, "VNBot.exe");
  writeFileSync(exe, "installer");
  writeFileSync(join(out, "VNBot.msi"), "MSI");
  const sha512 = createHash("sha512").update("installer").digest("base64");
  writeFileSync(
    join(out, "latest.yml"),
    `version: ${version}
files:
  - url: VNBot.exe
    sha512: ${sha512}
path: VNBot.exe
sha512: ${sha512}
`,
  );
  const run = (script) =>
    spawnSync("bash", ["-ec", script], {
      cwd,
      encoding: "utf8",
      env: {
        ...process.env,
        LC_ALL: "C",
        RUNNER_OS: "Windows",
        RELEASE_VERSION: version,
        RELEASE_TAG: `v${version}`,
        RELEASE_SHA: "a".repeat(40),
        RELEASE_PLATFORMS: JSON.stringify([{ artifact: "windows" }]),
      },
    });
  writeFileSync(exe, "stale");
  const stale = run(build.run);
  assert.notEqual(stale.status, 0);
  assert.match(stale.stderr, /update feed/);
  writeFileSync(exe, "installer");
  const valid = run(build.run);
  assert.equal(valid.status, 0, valid.stderr);
  symlinkSync(out, join(cwd, "release-artifacts"), "junction");
  // The simulated tag remains at the build commit. Only the downloaded bytes change.
  const verify = () =>
    run(
      'git() { case "$1" in fetch) return 0 ;; rev-parse) echo "$RELEASE_SHA" ;; *) return 1 ;; esac; }\n' +
        publish.run,
    );
  writeFileSync(exe, "changed after build");
  const changed = verify();
  assert.notEqual(changed.status, 0);
  assert.match(changed.stdout, /VNBot.exe: FAILED/);
  writeFileSync(exe, "installer");
  const extra = join(out, "unverified.exe");
  writeFileSync(extra, "not part of the build");
  const unexpected = verify();
  assert.notEqual(unexpected.status, 0);
  assert.match(unexpected.stderr, /release assets/i);
  rmSync(extra);
  const verified = verify();
  assert.equal(verified.status, 0, verified.stderr);
  const sums = readFileSync(join(out, "SHA256SUMS"), "utf8");
  assert.match(sums, /VNBot.exe/);
  assert.doesNotMatch(sums, /SHA256SUMS-/);
});
