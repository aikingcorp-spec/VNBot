import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";

const root = new URL("../../", import.meta.url);
const require = createRequire(new URL("apps/desktop/package.json", root));
const { parse } = require("yaml");
const read = (path) => readFileSync(new URL(path, root), "utf8");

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
