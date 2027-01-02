import assert from "node:assert/strict";
import { test } from "node:test";
import { RULES } from "../invariants/rules.mjs";
import { rulesFor, staleRules } from "../invariants/verify.mjs";

test("every product rule still points at the code that keeps it and the test that proves it", () => {
  assert.deepEqual(staleRules(), []);
  assert.equal(new Set(RULES.map(({ id }) => id)).size, RULES.length);
});

test("a rule whose code moved is reported instead of passing", () => {
  const rule = { id: "r", proof: "a.test.ts", breaks: [{ file: "a.ts", from: "x", to: "y" }] };
  assert.equal(staleRules([rule], () => "moved").length, 1);
  assert.equal(staleRules([rule], () => "x x").length, 1);
  assert.deepEqual(
    staleRules([rule], () => "x"),
    [],
  );
});

test("a change checks the rules whose code or proof it touches", () => {
  const rule = { id: "r", proof: "a.test.ts", breaks: [{ file: "a.ts", from: "x", to: "y" }] };
  assert.equal(rulesFor(["a.ts"], [rule]).length, 1);
  assert.equal(rulesFor(["b.ts"], [rule]).length, 0);
  assert.equal(rulesFor(["scripts/invariants/rules.mjs"], [rule]).length, 1);
});
