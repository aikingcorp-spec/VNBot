import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const SERVER = ["api", "db", "core", "adapters", "auth", "contracts"].map((name) =>
  name === "api" ? "apps/api/src" : `packages/${name}/src`,
);
/** Not shown to a person in an app: tests, the operator's command line and offline stand-ins. */
const ELSEWHERE = /\.test\.|test-support|\/cli\/|emulator|fake/;
const REFUSAL =
  /new (?:ClientError|ORPCError)\(\s*(?:"[A-Z_]+"|[\w.]+),\s*(?:\{\s*message:\s*)?("(?:[^"\\]|\\.)*")/g;
const OWN_CLASS = /super\(\s*"[A-Z_]+",\s*("(?:[^"\\]|\\.)*")/g;
const VIETNAMESE = /[ăâđêôơưàảãáạằẳẵắặầẩẫấậèẻẽéẹềểễếệìỉĩíịòỏõóọồổỗốộờởỡớợùủũúụừửữứựỳỷỹýỵ]/i;

function refusals(source) {
  return [REFUSAL, OWN_CLASS].flatMap((pattern) =>
    [...source.matchAll(pattern)].map((match) => JSON.parse(match[1])),
  );
}

test("people can read every refusal of the server in their own language", () => {
  const files = execFileSync("git", ["ls-files", ...SERVER], { encoding: "utf8" })
    .split("\n")
    .filter((file) => file.endsWith(".ts") && !ELSEWHERE.test(file));
  const known = ["errors/server-refusals.ts", "user-error.ts"]
    .map((file) => readFileSync(`packages/i18n/src/${file}`, "utf8"))
    .join("\n");
  const missing = files.flatMap((file) =>
    refusals(readFileSync(file, "utf8"))
      .filter((text) => !VIETNAMESE.test(text) && !known.includes(JSON.stringify(text)))
      .map((text) => `${file}: ${text}`),
  );
  assert.deepEqual(
    missing,
    [],
    "Add the sentence to packages/i18n/src/errors/server-refusals.ts with its Vietnamese in locales/vi, or give the error a code the apps translate.",
  );
});

test("reads a refusal in every form the server writes it", () => {
  assert.deepEqual(
    refusals(
      'new ClientError("NOT_FOUND", "A"); new ORPCError("X", { message: "B" }); super("FORBIDDEN", "C", "CODE")',
    ),
    ["A", "B", "C"],
  );
});
