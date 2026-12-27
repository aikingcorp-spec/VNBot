import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate } from "node:timers/promises";

test("an unknown status never invites pairing and a failed refresh restores the last controls", async (t) => {
  const elements = new Map();
  const get = (id) => {
    if (!elements.has(id)) {
      const classes = new Set(["hidden"]);
      elements.set(id, {
        value: "",
        classList: {
          add: (name) => classes.add(name),
          remove: (name) => classes.delete(name),
          toggle: (name, on) => (on ? classes.add(name) : classes.delete(name)),
          contains: (name) => classes.has(name),
        },
        replaceChildren() {},
        addEventListener(name, fn) {
          this[name] = fn;
        },
      });
    }
    return elements.get(id);
  };
  let response = { ok: false, error: "private detail" };
  let refusal = "private detail";
  globalThis.document = { getElementById: get };
  globalThis.chrome = {
    runtime: {
      async sendMessage({ type }) {
        if (response === null) throw new Error("private detail");
        return type === "getState" ? response : { ok: false, error: refusal };
      },
    },
  };
  t.after(() => {
    delete globalThis.chrome;
    delete globalThis.document;
  });
  await import("./popup.js");
  const hidden = (id) => get(id).classList.contains("hidden");
  const click = async (id) => {
    get(id).click();
    await setImmediate();
  };
  await setImmediate();
  assert.ok(hidden("connect-view"));
  assert.ok(!hidden("retry-status-btn"));
  response = { connected: true, config: { paused: false } };
  await click("retry-status-btn");
  assert.ok(hidden("retry-status-btn"));
  assert.ok(!hidden("connected-view"));
  await click("sync-now-btn");
  assert.doesNotMatch(get("error-banner").textContent, /private detail/);
  response = null;
  await click("sync-now-btn");
  assert.ok(!hidden("connected-view"));
  assert.ok(!hidden("retry-status-btn"));
  assert.equal(get("sync-now-btn").disabled, false);
  response = { connected: true, config: { paused: true, pendingDisconnect: true } };
  await click("retry-status-btn");
  assert.ok(!hidden("pending-disconnect-view"));
  assert.ok(hidden("status-pill"));
  // The worker can finish revocation during the status check after the action fails.
  refusal = "DISCONNECT_PENDING";
  response = { connected: false };
  await click("retry-disconnect-btn");
  assert.ok(hidden("error-banner"));
  get("code-input").value = "invalid";
  await click("connect-btn");
  assert.match(get("error-banner").textContent, /mã mới/);
});
