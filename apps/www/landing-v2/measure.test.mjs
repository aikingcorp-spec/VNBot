import assert from "node:assert/strict";
import { test } from "node:test";
import { measure } from "./measure.mjs";

const send = async (body, { origin = "https://vnbot.run", method = "POST" } = {}) => {
  const rows = [];
  const response = await measure(
    new Request("https://vnbot.run/measure", {
      method,
      headers: { origin },
      ...(method === "POST" && { body: typeof body === "string" ? body : JSON.stringify(body) }),
    }),
    { VISITS: { writeDataPoint: (row) => rows.push(row) } },
  );
  return { status: response.status, rows };
};

test("a click is counted with its button and source, without unexpected characters", async () => {
  const { status, rows } = await send({
    event: "start",
    path: "/bang-gia/",
    place: "plan-starter",
    source: "l.facebook.com",
    campaign: "tet<script>@",
    device: "phone",
  });
  assert.equal(status, 204);
  assert.deepEqual(rows[0].blobs, ["start", "/bang-gia/", "plan-starter", "l.facebook.com", "tetscript", "phone", "", ""]);
});

test("other sites, unknown events, long and broken messages count nothing", async () => {
  for (const [body, options] of [
    [{ event: "view" }, { origin: "https://example.com" }],
    [{ event: "other" }],
    [{ event: "view", path: "a".repeat(2000) }],
    ["{"],
  ])
    assert.deepEqual(await send(body, options), { status: 204, rows: [] });
  assert.equal((await send(null, { method: "GET" })).status, 405);
});

test("a site without the dataset still answers", async () => {
  const request = new Request("https://vnbot.run/measure", { method: "POST", headers: { origin: "https://vnbot.run" }, body: "{}" });
  assert.equal((await measure(request, {})).status, 204);
});
