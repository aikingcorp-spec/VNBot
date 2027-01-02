#!/usr/bin/env node
// Proves each rule in rules.mjs twice: its test passes on the code as it is, and fails on every
// listed break. `--changed <base>` checks only the rules whose files differ from that commit.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { RULES } from "./rules.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
let reports;
const read = (file) => readFileSync(path.join(root, file), "utf8");

/** What is wrong with a rule before anything runs: a break that no longer finds its code. */
export function staleRules(rules = RULES, source = read) {
  return rules.flatMap((rule) => {
    const problems = rule.breaks.length ? [] : [`${rule.id}: list at least one break`];
    try {
      source(rule.proof);
    } catch {
      problems.push(`${rule.id}: ${rule.proof} is gone`);
    }
    for (const { file, from, to } of rule.breaks) {
      let found = 0;
      try {
        found = source(file).split(from).length - 1;
      } catch {
        // A missing file finds nothing.
      }
      if (found !== 1 || from === to)
        problems.push(`${rule.id}: found its code ${found} times in ${file}, expected once`);
    }
    return problems;
  });
}

/** The rules a change can affect: those whose proof or guarded code is in it. */
export function rulesFor(changed, rules = RULES) {
  const files = new Set(changed);
  if ([...files].some((file) => file.startsWith("scripts/invariants/"))) return rules;
  return rules.filter(
    (rule) => files.has(rule.proof) || rule.breaks.some(({ file }) => files.has(file)),
  );
}

/** Vitest's own count, so a proof that was skipped or never collected is not taken for a pass. */
function prove(rule) {
  const report = path.join(reports, "report.json");
  rmSync(report, { force: true });
  const run = spawnSync(
    "pnpm",
    [
      ...["exec", "vitest", "run", "--maxWorkers=1", "--reporter=json"],
      ...[`--outputFile=${report}`, rule.proof],
    ],
    { cwd: root, encoding: "utf8", maxBuffer: 1 << 28 },
  );
  try {
    const { numPassedTests, numFailedTests } = JSON.parse(readFileSync(report, "utf8"));
    return { passed: numPassedTests, failed: numFailedTests };
  } catch {
    return { passed: 0, failed: 0, output: `${run.stdout}\n${run.stderr}`.slice(-1500) };
  }
}

function main(argv) {
  reports = mkdtempSync(path.join(tmpdir(), "invariants-"));
  const problems = staleRules();
  const base = argv[argv.indexOf("--changed") + 1];
  const chosen = argv.includes("--changed")
    ? rulesFor(
        spawnSync("git", ["diff", "--name-only", `${base}...HEAD`], { cwd: root, encoding: "utf8" })
          .stdout.trim()
          .split("\n"),
      )
    : RULES;
  const database = process.env.VERIFY_DATABASE === "1";
  if (problems.length === 0)
    for (const rule of chosen) {
      if (rule.database && !database) {
        console.log(`-  ${rule.id}: needs PostgreSQL, not checked here`);
        continue;
      }
      const sound = prove(rule);
      if (sound.failed || !sound.passed) {
        problems.push(
          `${rule.id}: its proof does not pass (${sound.passed} passed, ${sound.failed} failed)${sound.output ? `\n${sound.output}` : ""}`,
        );
        continue;
      }
      let missed = 0;
      for (const [index, { file, from, to }] of rule.breaks.entries()) {
        const original = read(file);
        try {
          writeFileSync(
            path.join(root, file),
            original.replace(from, () => to),
          );
          // A break that stops the file from loading fails no test, and proves nothing.
          if (!prove(rule).failed) {
            missed++;
            problems.push(`${rule.id}: no test noticed break ${index + 1} in ${file}`);
          }
        } finally {
          writeFileSync(path.join(root, file), original);
        }
      }
      console.log(`${missed ? "✗" : "✓"}  ${rule.id}: ${rule.promise}`);
    }
  rmSync(reports, { recursive: true, force: true });
  if (problems.length) {
    console.error(problems.map((problem) => `::error::${problem}`).join("\n"));
    process.exitCode = 1;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main(process.argv.slice(2));
