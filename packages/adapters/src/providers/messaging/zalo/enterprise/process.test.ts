// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deferred } from "@rakazo/core/test-async";
import { expect, it, vi } from "vitest";
import { builtinChannel, channelBuildOptions } from "./builtin.js";
import type { Placement } from "./personal-programs.js";
import { PersonalPrograms, START_SPACING_MS } from "./personal-programs.js";
import { startChannel, startProgram } from "./process.js";
import type { Event } from "./protocol.js";
import { PERSONAL_LIMIT } from "./protocol.js";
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

// Exercise the packaged IPC and the SDK's cookie parser without making a network request.
async function personalSource() {
  const { build } = createRequire(import.meta.url)("esbuild");
  const { entryPoints: _, ...options } = channelBuildOptions("child.ts");
  const result = await build({
    ...options,
    stdin: {
      resolveDir: import.meta.dirname,
      contents: `
        import { EventEmitter } from "node:events";
        import { Zalo } from "zca-js";
        import "./child.ts";
        globalThis.fetch = () => { throw new Error("offline"); };
        const flags = ["--permission", "--max-old-space-size=384", "--max-semi-space-size=1", "--optimize-for-size"];
        if (!flags.every(flag=>process.execArgv.includes(flag)) ||
          process.permission.has("fs.read") || process.permission.has("child") ||
          process.env.DATABASE_URL || process.env.NODE_OPTIONS) throw new Error("unsafe channel");
        const listeners = [];
        Zalo.prototype.login = async function({cookie}) {
          if ([...process.execArgv, ...process.argv, ...Object.values(process.env)].some(
            value=>value.includes(JSON.stringify(cookie)))) throw new Error("exposed credentials");
          const jar = this.parseCookies(cookie);
          const id = jar.getCookiesSync("https://example.test")[0].value;
          if (id === "failure") throw new Error("synthetic-private-error");
          const listener = new EventEmitter();
          listener.requestOldMessages = () => {};
          listener.stop = () => listener.emit("closed");
          const message = (i) => listener.emit("message", {
            type:0,threadId:"buyer",isSelf:false,
            data:{uidFrom:"buyer",msgId:id+"-"+i,content:jar.getCookieStringSync("https://example.test")}
          });
          listener.start = () => {
            if (id === "signed-out") return listener.emit("closed");
            if (id === "broken-frame") return Promise.reject(new Error("synthetic-private-frame"));
            listener.emit("cipher_key");
            if (id === "burst") {
              for(let i=0;i<240;i++)message(i);
              for (const send of listeners) send(1);
            } else {
              listeners.push(message);
              message(0);
            }
          };
          return {listener,getOwnId:()=>id,getAllFriends:async()=>[{userId:"buyer"}]};
        };
      `,
    },
  });
  return String(result.outputFiles[0].text);
}
const login = (id: string, people: "everyone" | "strangers" = "everyone") => ({
  type: "start" as const,
  since: 1,
  credentials: {
    way: "personal" as const,
    audience: { people, groups: false },
    session: JSON.stringify({
      cookie: [{ key: "account", value: id, domain: "example.test", path: "/" }],
    }),
  },
});

it("separates sessions, cookies, audience, recovery, errors and stop in the same child", async () => {
  const program = startProgram(await personalSource());
  const controller = new AbortController();
  const connect = async (account: string, people?: "everyone" | "strangers") => {
    const events: Event[] = [];
    const child = program.open(async (event) => {
      events.push(event);
    }, controller.signal);
    await child.call({ type: "describe" });
    const command = login(account, people);
    if (account === "bad") command.credentials.session = "{";
    await child.call(command);
    return { child, events, session: command.credentials.session };
  };
  const first = await connect("first");
  try {
    const second = await connect("second", "strangers");
    const failed = await connect("failure");
    const signedOut = await connect("signed-out");
    const broken = await connect("broken-frame");
    const bad = await connect("bad");
    await vi.waitFor(() =>
      expect(bad.events).toEqual([{ type: "status", error: "login_required" }]),
    );
    bad.child.stop();
    await bad.child.exited;
    await expect(bad.child.call({ type: "health" })).rejects.toThrow("unavailable");
    await vi.waitFor(() => {
      expect(first.events).toMatchObject([
        { credentials: { session: first.session } },
        { type: "ready", account: "first" },
        { type: "recovering" },
        { message: { text: "account=first", event: "first-0" } },
      ]);
      expect(second.events).toMatchObject([
        { credentials: { session: second.session } },
        { type: "ready", account: "second" },
        { type: "recovering" },
      ]);
      expect(failed.events).toEqual([{ type: "status", error: "unavailable" }]);
      expect(broken.events.at(-1)).toEqual({ type: "status", error: "unavailable" });
      expect(signedOut.events.at(-1)).toEqual({ type: "status", error: "login_required" });
    });
    first.child.stop();
    await first.child.exited;
    const replacement = await connect("replacement");
    await vi.waitFor(() =>
      expect(replacement.events.at(-1)).toMatchObject({ message: { text: "account=replacement" } }),
    );
    expect(await second.child.call({ type: "health" })).toEqual({});
  } finally {
    controller.abort();
    await first.child.exited;
  }
}, 15000);

it("lets the other listeners deliver in the middle of a burst at capacity", async () => {
  const program = startProgram(await personalSource());
  const controller = new AbortController();
  const received: string[] = [];
  const accounts = [];
  try {
    for (let i = 1; i <= PERSONAL_LIMIT; i++) {
      const child = program.open(async (event) => {
        if (event.type === "inbound") received.push(event.message.event);
      }, controller.signal);
      accounts.push(child);
      await child.call({ type: "describe" });
      await child.call(login(i === PERSONAL_LIMIT ? "burst" : `shop${i}`));
    }
    expect(program.available()).toBe(false);
    await vi.waitFor(() => expect(received).toHaveLength(240 + 2 * (PERSONAL_LIMIT - 1)));
    const busy = received.filter((id) => id.startsWith("burst-"));
    expect(busy).toEqual(Array.from({ length: 240 }, (_, i) => `burst-${i}`));
    expect(received.at(-1)).toBe("burst-239");
  } finally {
    controller.abort();
    await Promise.all(accounts.map((c) => c.exited));
  }
}, 15000);

const tagged = `
  import {randomUUID} from "node:crypto";
  process.on("message", ({account,id,command})=>{
    if(!command)return;
    if(command.type==="send")process.exit(1);
    if(command.type==="stop" && account===3) return;
    if(command.type==="setup" && account===1) {
      process.send({v:1,account:2,id:randomUUID(),event:{type:"recovering"}});
      for(let i=0;i<257;i++)process.send({v:1,account,id:randomUUID(),event:{type:"recovering"}});
      return;
    }
    if(command.type==="health" && account===2) {
      for(const stale of [1,999])process.send({v:1,account:stale,id:randomUUID(),event:{type:"status",error:"login_required"}});
      process.send({v:1,account:999,id,result:{error:"login_required"}});
    }
    process.send({v:1,account,id,result:{handle:String(process.pid)}});
  });
`;

it("limits outstanding events per account, rejects stale frames and forces out a stuck listener", async () => {
  const program = startProgram(tagged);
  const controller = new AbortController();
  const blocked = deferred();
  let seen = 0;
  const busy = program.open(async () => {
    seen++;
    await blocked.promise;
  }, controller.signal);
  const { handle } = await busy.call({ type: "describe" });
  const healthyEvents: Event[] = [];
  const healthy = program.open(async (e) => {
    healthyEvents.push(e);
    await blocked.promise;
  }, controller.signal);
  await healthy.call({ type: "describe" });
  try {
    expect(await busy.call({ type: "setup", way: "personal" })).toEqual({ error: "unavailable" });
    await busy.exited;
    expect(seen).toBe(256);
    expect(await healthy.call({ type: "health" })).toEqual({ handle });
    expect(healthyEvents).toEqual([{ type: "recovering" }]);
    const stuck = new AbortController();
    const unresponsive = program.open(async () => {}, stuck.signal);
    await unresponsive.call({ type: "describe" });
    stuck.abort();
    await Promise.all([healthy.exited, unresponsive.exited]);
    await expect(healthy.call({ type: "health" })).rejects.toThrow();
  } finally {
    blocked.resolve();
    controller.abort();
    await healthy.exited;
  }
}, 10000);

it("staggers reconnects for a crashed group in smaller groups until the repeat offender runs alone", async () => {
  const pool = new PersonalPrograms();
  const controller = new AbortController();
  const placements: Placement[] = Array.from({ length: 4 }, () => ({}));
  const connect = async (placement: Placement, source = tagged) => {
    const seat = await pool.reserve(source, placement, controller.signal);
    const account = seat.open(async () => {});
    const { handle } = await account.call({ type: "describe" });
    void account.exited.then(seat.leave);
    return { account, handle };
  };
  const crash = async (victims: Awaited<ReturnType<typeof connect>>[]) => {
    await victims[0]!.account.call({ type: "send", text: "crash", chat: "buyer", group: false });
    await Promise.all(victims.map((v) => v.account.exited));
  };
  const original = [];
  try {
    for (const p of placements) original.push(await connect(p));
    expect(new Set(original.map((v) => v.handle)).size).toBe(1);
    const newer = await connect({}, `${tagged}\n// next release`);
    expect(newer.handle).not.toBe(original[0]!.handle);
    await crash(original);
    expect(placements.map((p) => p.delay)).toEqual([0, 1, 2, 3].map((n) => n * START_SPACING_MS));
    const restarted = [];
    for (const p of placements) restarted.push(await connect(p));
    expect(restarted[0]!.handle).toBe(restarted[2]!.handle);
    expect(restarted[1]!.handle).not.toBe(restarted[0]!.handle);
    await crash([restarted[0]!, restarted[2]!]);
    const alone = await connect(placements[0]!);
    const survivor = await connect(placements[2]!);
    expect(alone.handle).not.toBe(survivor.handle);
    await crash([alone]);
    for (const neighbor of [newer, survivor, restarted[1]!, restarted[3]!])
      expect(await neighbor.account.call({ type: "health" })).toEqual({ handle: neighbor.handle });
  } finally {
    controller.abort();
  }
}, 15000);

it("puts accounts that all start at once into one program", async () => {
  const pool = new PersonalPrograms();
  const controller = new AbortController();
  try {
    const handles = await Promise.all(
      Array.from({ length: 5 }, async () => {
        const seat = await pool.reserve(tagged, {}, controller.signal);
        const account = seat.open(async () => {});
        void account.exited.then(seat.leave);
        return (await account.call({ type: "describe" })).handle;
      }),
    );
    expect(new Set(handles).size).toBe(1);
  } finally {
    controller.abort();
  }
}, 15000);

it("the bundled child refuses commands for unknown and retired handles, including a repeated handshake", async () => {
  // Inject the bad destination after the parent has validated its own handle. Forward the
  // resulting refusal on the caller's pipe so the test can observe the child's decision.
  const source = `
    const replyForTest=process.send.bind(process);
    const probes=new Set();
    process.on("message",frame=>{
      if(frame.command?.type!=="setup")return;
      probes.add(frame.id);
      frame.account=frame.command.way==="oa"?999:1;
      if(frame.command.way==="bot")frame.command={type:"describe"};
    });
    process.send=(frame,...rest)=>replyForTest(probes.delete(frame.id)?{...frame,account:2}:frame,...rest);
  ${await builtinChannel()}`;
  const program = startProgram(source);
  const first = new AbortController();
  const retired = program.open(async () => {}, first.signal);
  await retired.call({ type: "describe" });
  const live = program.open(async () => {}, new AbortController().signal);
  try {
    await live.call({ type: "describe" });
    first.abort();
    await retired.exited;
    for (const way of ["bot", "oa", "personal"] as const)
      expect(await live.call({ type: "setup", way })).toEqual({ error: "unavailable" });
    expect(await live.call({ type: "health" })).toEqual({});
  } finally {
    live.stop();
    await live.exited;
  }
});

it("reserves a whole program for an older signed channel that does not echo account handles", async () => {
  const program = startProgram(`
    process.on("message",({id})=>process.send({v:1,id,result:{ways:["personal"]}}));
  `);
  const signal = new AbortController().signal;
  const child = program.open(async () => {}, signal);
  try {
    expect(await child.call({ type: "describe" })).toEqual({ ways: ["personal"] });
    expect(() => program.open(async () => {}, signal)).toThrow("unavailable");
  } finally {
    child.stop();
    await child.exited;
  }
});
