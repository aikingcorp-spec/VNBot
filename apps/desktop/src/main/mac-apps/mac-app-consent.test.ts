import { mkdir, mkdtemp, rename, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { deferred } from "@rakazo/core/test-async";
import type { WebContents, WebFrameMain } from "electron";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { IpcCaller } from "../ipc/ipc.js";
import { createMacAppConsent } from "./mac-app-consent.js";
import { createMacApps } from "./mac-apps.js";

const A = "https://a.example";
const B = "https://b.example";

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "mac-app-consent-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const sender = {} as WebContents;
const frames = new Map<string, WebFrameMain>();
const page = (url: string) => {
  const frame = frames.get(url) ?? ({ url } as WebFrameMain);
  frames.set(url, frame);
  return { sender, senderFrame: frame } as IpcCaller;
};

function setup(answer: boolean) {
  const confirm = vi.fn(async (_host: string, _kind: string) => answer);
  const consent = createMacAppConsent({ file: path.join(dir, "mac-app-access.json"), confirm });
  const perform = vi.fn(async () => ({ status: "ok", data: {} }) as const);
  const prepare = vi.fn(async () => ({ perform }));
  const mac = createMacApps({
    handlers: { mail: { prepare } },
    verifyClaim: async () => true,
    helper: vi.fn(),
    stillFromApp: () => true,
    origin: (caller) => (caller.senderFrame ? new URL(caller.senderFrame.url).origin : null),
    consent,
    confirmSend: async () => true,
    report: vi.fn(),
  });
  const run = async (url: string) => {
    const prepared = await mac.prepare(page(url), { kind: "mail", operation: {} });
    return "ticket" in prepared ? mac.perform(page(url), prepared.ticket) : prepared;
  };
  return { confirm, consent, mac, prepare, perform, run };
}

it("runs no handler until the person allows this server on the Mac", async () => {
  const { confirm, prepare, perform, run } = setup(false);
  expect(await run(`${A}/chat`)).toEqual({ status: "cancelled" });
  expect(confirm).toHaveBeenCalledWith("a.example", "mail");
  expect(prepare).not.toHaveBeenCalled();
  expect(perform).not.toHaveBeenCalled();
});

it("keeps one server's yes from covering another server", async () => {
  const { confirm, consent, run } = setup(true);
  expect(await run(`${A}/chat`)).toEqual({ status: "ok", data: {} });
  expect(await run(`${A}/other`)).toEqual({ status: "ok", data: {} });
  expect(confirm).toHaveBeenCalledOnce();

  confirm.mockResolvedValue(false);
  expect(await run(`${B}/chat`)).toEqual({ status: "cancelled" });
  expect(confirm).toHaveBeenLastCalledWith("b.example", "mail");
  expect(consent.allows(B, "mail")).toBe(false);

  const relaunched = createMacAppConsent({ file: path.join(dir, "mac-app-access.json"), confirm });
  await relaunched.load();
  expect(relaunched.allows(A, "mail")).toBe(true);
  expect(relaunched.allows(A, "messages")).toBe(false);
  expect(relaunched.allows(B, "mail")).toBe(false);
});

it("refuses a prepared request once access is revoked, and on the next launch", async () => {
  const { confirm, consent, mac, perform, run } = setup(true);
  expect(await run(`${A}/chat`)).toEqual({ status: "ok", data: {} });

  const prepared = await mac.prepare(page(A), { kind: "mail", operation: {} });
  if (!("ticket" in prepared)) throw new Error("expected a ticket");
  await consent.revoke(A);
  expect(await mac.perform(page(A), prepared.ticket)).toEqual({ status: "unavailable" });
  expect(perform).toHaveBeenCalledOnce();

  const relaunched = createMacAppConsent({ file: path.join(dir, "mac-app-access.json"), confirm });
  await relaunched.load();
  expect(relaunched.hasAny(A)).toBe(false);

  confirm.mockResolvedValue(false);
  expect(await run(A)).toEqual({ status: "cancelled" });
  expect(confirm).toHaveBeenCalledTimes(2);
});

it("ignores an Allow answered after the same server was revoked", async () => {
  const answer = deferred<boolean>();
  const confirm = vi.fn(async () => false).mockImplementationOnce(() => answer.promise);
  const consent = createMacAppConsent({ file: path.join(dir, "mac-app-access.json"), confirm });
  const asking = consent.authorize(A, "mail");
  await vi.waitFor(() => expect(confirm).toHaveBeenCalled());
  await consent.revoke(A);
  // A new request cannot reuse the dialog opened before the revocation.
  const next = consent.authorize(A, "mail");
  answer.resolve(true);
  expect(await asking).toBe(false);
  expect(await next).toBe(false);
  expect(confirm).toHaveBeenCalledTimes(2);
  expect(consent.allows(A, "mail")).toBe(false);
});

it("keeps a failed revocation available for retry until a restart is safe", async () => {
  const { consent, confirm } = setup(true);
  await consent.authorize(A, "mail");
  const file = path.join(dir, "mac-app-access.json");
  // A directory blocks both atomic replacement and unlink even as root.
  await rename(file, `${file}.saved`);
  await mkdir(file);
  await expect(consent.revoke(A)).rejects.toThrow();
  expect(consent.allows(A, "mail")).toBe(false);
  expect(consent.revokePending(A)).toBe(true);
  expect(await consent.authorize(A, "mail")).toBe(false);
  await rm(file, { recursive: true });
  await rename(`${file}.saved`, file);
  await consent.revoke(A);
  expect(consent.revokePending(A)).toBe(false);
  const restarted = createMacAppConsent({ file, confirm });
  await restarted.load();
  expect(restarted.allows(A, "mail")).toBe(false);
});
