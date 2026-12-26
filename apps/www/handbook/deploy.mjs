// Publishes one module to the `vnbot-help` worker and nothing else.
// CLOUDFLARE_ACCOUNT_ID=… CLOUDFLARE_API_TOKEN=… node deploy.mjs <module to publish> <new file for the previous module>
// Rolling back is the same command with the saved previous module as the first argument.
import { readFileSync, writeFileSync } from "node:fs";

const { CLOUDFLARE_ACCOUNT_ID: account, CLOUDFLARE_API_TOKEN: token } = process.env;
const [source, previous] = process.argv.slice(2);
if (!account || !token || !source || !previous) throw new Error("see the header of deploy.mjs");

const url = `https://api.cloudflare.com/client/v4/accounts/${account}/workers/scripts/vnbot-help`;
const headers = { authorization: `Bearer ${token}` };
const code = readFileSync(source, "utf8");

const current = await fetch(url, { headers });
if (!current.ok) throw new Error(`reading the live worker failed: ${current.status}`);
const parts = await current.formData();
const [live] = [...parts.values()];
writeFileSync(previous, typeof live === "string" ? live : Buffer.from(await live.arrayBuffer()), { flag: "wx" });

const form = new FormData();
const metadata = { main_module: "worker.js", compatibility_date: "2026-11-14", bindings: [] };
form.append("metadata", new Blob([JSON.stringify(metadata)], { type: "application/json" }));
form.append("worker.js", new Blob([code], { type: "application/javascript+module" }), "worker.js");
const result = await fetch(url, { method: "PUT", headers, body: form });
const body = await result.json();
if (!result.ok || !body.success) throw new Error(`upload failed: ${result.status} ${JSON.stringify(body.errors)}`);
console.log("vnbot-help published");
