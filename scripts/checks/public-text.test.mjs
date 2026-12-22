import assert from "node:assert/strict";
import test from "node:test";
import { namesAnotherProject } from "../../.github/scripts/public-text.mjs";

test("a pull request describes VNBot in its branch, title, description and commits", () => {
  assert.deepEqual(
    namesAnotherProject({ title: "Keep bot names readable", body: null, branch: "fix/bot-names" }),
    [],
  );
  assert.deepEqual(
    namesAnotherProject({
      title: "Sync Upstream v1",
      body: "Port a fix from RAKAZO",
      branch: "sync/upstream",
      commit: "Fix chat",
    }),
    ["title", "body", "branch"],
  );
});
