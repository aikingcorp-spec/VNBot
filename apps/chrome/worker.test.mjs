import assert from "node:assert/strict";
import test from "node:test";
import { HASHES_KEY, PENDING_KEY, STORAGE_KEY } from "./storage.mjs";

test("a failed parent cookie read leaves only that site pending until an actual logout can be read", async (t) => {
  const site = "mail.example.test";
  const other = "other.test";
  const newSite = "new.test";
  let openNewSite = false;
  const config = {
    apiUrl: "https://example.test",
    token: "fixture",
    mode: "allowlist",
    allowedHosts: [site, other],
  };
  const store = {
    [STORAGE_KEY]: config,
    [HASHES_KEY]: { [site]: "saved", [other]: "saved" },
  };
  const uploads = [];
  const listener = { addListener() {} };
  let dispatch;
  let denied = true;
  const chrome = {
    runtime: {
      onInstalled: listener,
      onStartup: listener,
      onMessage: {
        addListener(fn) {
          dispatch = fn;
        },
      },
    },
    alarms: { onAlarm: listener, clear() {}, get() {}, create() {} },
    action: { setBadgeText() {}, setBadgeBackgroundColor() {} },
    tabs: {
      onActivated: listener,
      onUpdated: listener,
      query: async () => (openNewSite ? [{ url: "https://new.test" }] : []),
    },
    cookies: {
      onChanged: listener,
      getAll: async ({ domain }) => {
        if (denied && (domain === "example.test" || domain === newSite))
          throw new Error("permission denied");
        if (denied && domain === site) return [{ domain, name: "partial", path: "/" }];
        return [];
      },
    },
    storage: {
      local: {
        async get(key) {
          return { [key]: structuredClone(store[key]) };
        },
        async set(values) {
          Object.assign(store, structuredClone(values));
        },
        async remove(key) {
          delete store[key];
        },
      },
    },
  };
  globalThis.chrome = chrome;
  t.after(() => {
    delete globalThis.chrome;
  });
  t.mock.method(globalThis, "fetch", async (url, init) => {
    if (url.endsWith("/disconnect")) throw new Error("private network detail");
    if (init.method === "PUT") uploads.push(...JSON.parse(init.body).sites);
    return Response.json({ connection: config, sites: [] });
  });
  await import("./worker.js");
  const send = (type) => new Promise((resolve) => dispatch({ type }, {}, resolve));
  assert.deepEqual(await send("syncNow"), { ok: false, error: "COOKIE_READ_FAILED" });
  assert.deepEqual(
    uploads.map((p) => p.siteKey),
    [other],
  );
  assert.equal(store[HASHES_KEY][site], "saved");
  assert.ok(store[PENDING_KEY][site]);
  assert.equal((await send("getState")).lastError, "COOKIE_READ_FAILED");
  denied = false;
  assert.equal((await send("syncNow")).ok, true);
  assert.deepEqual(
    uploads.filter((p) => p.siteKey === site).map((p) => p.cookies),
    [[]],
  );
  assert.equal(store[PENDING_KEY][site], undefined);
  assert.equal((await send("getState")).lastError, "");
  store[STORAGE_KEY] = { ...config, mode: "all" };
  denied = true;
  openNewSite = true;
  assert.deepEqual(await send("syncNow"), { ok: false, error: "COOKIE_READ_FAILED" });
  assert.ok(store[PENDING_KEY][newSite]);
  denied = false;
  openNewSite = false;
  assert.equal((await send("syncNow")).ok, true);
  assert.equal(store[PENDING_KEY][newSite], undefined);
  assert.ok(!uploads.some((payload) => payload.siteKey === newSite));

  chrome.tabs.query = async () => {
    throw new Error("private tab detail");
  };
  assert.deepEqual(await send("getState"), { ok: false, error: "STATUS_FAILED" });
  assert.deepEqual(await send("disconnect"), { ok: false, error: "DISCONNECT_PENDING" });
  assert.equal(store[STORAGE_KEY].pendingDisconnect, true);
});
