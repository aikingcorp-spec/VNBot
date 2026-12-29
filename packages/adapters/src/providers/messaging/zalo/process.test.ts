import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { expect, it } from "vitest";
import { builtinChannel } from "./builtin.js";
import { startChannel } from "./process.js";
import { signedFields, verified } from "./registry.js";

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
