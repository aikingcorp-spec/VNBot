import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

// No targets or input values. Even an authorized runner must not change the desktop.
const ops = ["front", "frontInfo", "named", "click", "drag", "wheel", "keys", "text", "openUrl"];
const input = ops.map((op, id) => JSON.stringify({ id, op })).join("\n");
const helper = fileURLToPath(new URL("../../build/point/vnbot-point", import.meta.url));
const output = execFileSync(helper, { input, encoding: "utf8", timeout: 10000 });
const replies = output
  .trim()
  .split("\n")
  .map((line) => JSON.parse(line));
assert.equal(replies.length, ops.length);
assert.equal(replies[0].drive, true);
for (const [id, op] of ops.entries()) {
  const { id: returned, status } = replies[id];
  assert.equal(returned, id);
  assert.notEqual(status, "unsupported", op);
  if (id >= 2) assert.ok(["error", "blocked", "none"].includes(status), op);
}
