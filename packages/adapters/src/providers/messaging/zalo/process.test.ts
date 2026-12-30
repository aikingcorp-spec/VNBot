import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { builtinChannel } from "./builtin.js";
import { startChannel } from "./process.js";
import { releases, signedFields, verified } from "./registry.js";

it("starts all three setup paths in the packaged permission-mode child", async () => {
  const source = await builtinChannel();
  const child = startChannel(source, async () => {}, new AbortController().signal);
  try {
    expect(await child.call({ type: "describe" })).toEqual({ ways: ["bot", "oa", "personal"] });
    for (const [way, step] of [
      ["bot", "token"],
      ["oa", "oauth"],
      ["personal", "qr"],
    ] as const)
      expect(await child.call({ type: "setup", way })).toEqual({ step });
  } finally {
    child.stop();
    await child.exited;
  }
}, 30000);
it("exposes no host files, process launch or database environment and settles requests on crash", async () => {
  const child = startChannel(
    `process.on("message",({id,command})=>{
    if(command.type==="stop")process.exit(1);
    const isolated=!process.env.DATABASE_URL&&!process.permission.has("fs.read")&&!process.permission.has("child");
    process.send({v:1,id,result:{handle:isolated?"isolated":"unsafe"}});
  })`,
    async () => {},
    new AbortController().signal,
  );
  try {
    expect(await child.call({ type: "health" })).toEqual({ handle: "isolated" });
    expect(await child.call({ type: "stop" })).toEqual({ error: "unavailable" });
  } finally {
    child.stop();
    await child.exited;
  }
});
it("rejects changes to the account methods, bytes, signature or trust root", () => {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const key = publicKey.export({ type: "spki", format: "pem" }).toString();
  const source = "export {}";
  const manifest: Parameters<typeof signedFields>[0] = {
    id: "zalo",
    version: "1.0.2",
    contractVersion: 1,
    ways: ["bot", "oa", "personal"],
    sha256: createHash("sha256").update(source).digest("hex"),
    signature: "",
  };
  manifest.signature = sign(null, Buffer.from(signedFields(manifest)), privateKey).toString(
    "base64",
  );
  expect(verified(source, manifest, key).source).toBe(source);
  expect(() => verified(`${source} `, manifest, key)).toThrow();
  expect(() => verified(source, { ...manifest, ways: ["oa"] }, key)).toThrow();
  expect(() => verified(source, { ...manifest, version: "1.0.3" }, key)).toThrow();
  expect(() => verified(source, { ...manifest, signature: "" }, key)).toThrow();
  expect(() =>
    verified(
      source,
      manifest,
      generateKeyPairSync("ed25519").publicKey.export({ type: "spki", format: "pem" }).toString(),
    ),
  ).toThrow();
});

it("keeps the previous signed release available after a failed launch or damaged update", async () => {
  const dir = await mkdtemp(join(tmpdir(), "channel-test-"));
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const key = publicKey.export({ type: "spki", format: "pem" }).toString();
  const publish = (version: string, source: string) => {
    const manifest: Parameters<typeof signedFields>[0] = {
      id: "zalo",
      version,
      contractVersion: 1,
      ways: ["bot", "oa", "personal"],
      sha256: createHash("sha256").update(source).digest("hex"),
      signature: "",
    };
    manifest.signature = sign(null, Buffer.from(signedFields(manifest)), privateKey).toString(
      "base64",
    );
    return releases(dir, key, "https://example.test/", async (url) =>
      String(url).endsWith("manifest.json") ? Response.json(manifest) : new Response(source),
    );
  };
  try {
    const good = 'process.on("message",({id})=>process.send({v:1,id,result:{ways:["bot"]}}))';
    expect((await publish("1.0.1", good).next()).value).toMatchObject({ version: "1.0.1" });
    const attempts: string[] = [];
    for await (const release of publish("1.0.2", "process.exit(1)")) {
      attempts.push(release.version);
      const child = startChannel(release.source, async () => {}, new AbortController().signal);
      try {
        if ((await child.call({ type: "describe" })).ways?.includes("bot")) break;
      } finally {
        child.stop();
        await child.exited;
      }
    }
    expect(attempts).toEqual(["1.0.2", "1.0.1"]);
    await writeFile(join(dir, "1.0.2"), "corrupt");
    expect((await releases(dir, key, "").next()).value).toMatchObject({ version: "1.0.1" });
    expect((await releases(dir, "", "").next()).value).toMatchObject({ version: "1.0.0" });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}, 30000);

it("keeps a sibling responsive through a hung listener and an unacknowledged burst", async () => {
  const source = await builtinChannel();
  const signal = new AbortController().signal;
  const healthy = startChannel(source, async () => {}, signal);
  const hung = startChannel('process.on("message",()=>{});', async () => {}, signal);
  let count = 0;
  const busy = startChannel(
    `
    import {randomUUID} from 'node:crypto';
    process.once("message",()=>{
      for(let i=0;i<257;i++)process.send({v:1,id:randomUUID(),event:{type:"inbound",message:{
        chat:"chat",sender:"user",name:"shop",event:String(i),text:"question",self:false}}});
    });`,
    async () => {
      count++;
      await new Promise(() => {});
    },
    signal,
  );
  try {
    expect(await healthy.call({ type: "health" })).toEqual({});
    await expect(hung.call({ type: "health" }, 100)).rejects.toThrow();
    await hung.exited;
    expect(await busy.call({ type: "health" }, 5000)).toEqual({ error: "unavailable" });
    await busy.exited;
    expect(count).toBe(256);
    expect(await healthy.call({ type: "health" })).toEqual({});
  } finally {
    for (const child of [busy, hung, healthy]) child.stop();
    await Promise.all([busy.exited, hung.exited, healthy.exited]);
  }
}, 15000);
