import type { HOST_COMPUTER_PERMISSION_DENIED } from "@rakazo/contracts";
import {
  BrowserEgressConsentProof,
  BrowserEgressHost,
  BrowserEgressHosts,
  PURCHASE_CARD_FIELDS,
} from "@rakazo/contracts";
import { boundedSandboxCommandTimeoutMs } from "@rakazo/core/node/sandbox-command";
import { z } from "zod";
import { hostScreenMethods, hostWireActions, screenDestination } from "../screens/host-screen.js";
import { liveDriveMethod } from "../screens/live-drive.js";

export const HOST_COMPUTER_MAX_BYTES = 12 * 1024 * 1024;
export const HOST_COMPUTER_MAX_FILE_BYTES = 8 * 1024 * 1024;
/** Largest file that fits both the per-file cap and the base64 content cap of one frame. */
export const HOST_COMPUTER_TRANSFER_MAX_FILE_BYTES = Math.min(
  HOST_COMPUTER_MAX_FILE_BYTES,
  Math.floor(HOST_COMPUTER_MAX_BYTES / 4) * 3,
);
const file = z.object({
  path: z.string().max(4096),
  content: z.string().max(HOST_COMPUTER_MAX_BYTES),
  executable: z.boolean().optional(),
});
const command = z.object({
  argv: z
    .array(z.string().max(1024 * 1024))
    .min(1)
    .max(1024),
  cwd: z.string().max(4096).optional(),
  env: z.record(z.string(), z.string()).optional(),
  unsetEnv: z.array(z.string()).optional(),
  timeoutMs: z.number().int().positive().optional(),
});
const directories = z.discriminatedUnion("action", [
  z.object({ action: z.literal("ensure"), paths: z.array(z.string().max(4096)).max(256) }),
  z.object({ action: z.literal("list") }),
  z.object({
    action: z.literal("remove"),
    parent: z.enum(["bots", ".browser-profiles"]),
    names: z.array(z.string().max(256)).max(256),
  }),
]);
const coordinates = { x: z.number(), y: z.number() };
const computerInput = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("key"), key: z.string(), modifiers: z.array(z.string()).optional() }),
  z.object({
    kind: z.literal("pointer"),
    ...coordinates,
    button: z.enum(["left", "right"]).optional(),
    type: z.enum(["move", "down", "up", "click"]),
  }),
  z.object({ kind: z.literal("clipboard"), text: z.string() }),
]);
const application = { application: z.string(), uri: z.string().optional() };
const computerAction = z.union([
  computerInput,
  z.object({
    kind: z.literal("scroll"),
    direction: z.enum(["up", "down", "left", "right"]),
    amount: z.number().optional(),
    x: z.number().optional(),
    y: z.number().optional(),
  }),
  z.object({ kind: z.literal("wait"), ms: z.number() }),
  z.object({ kind: z.literal("open"), path: z.string() }),
  z.object({ kind: z.literal("launch"), ...application }),
  z.object({ kind: z.literal("focus"), ...application }),
]);
const browserStep = z.union([
  z.object({
    kind: z.literal("click"),
    ref: z.string(),
    approved: z.boolean().optional(),
    site: z.string().optional(),
    label: z.string().optional(),
    amount: z.string().optional(),
    total: z.string().optional(),
  }),
  z.object({
    kind: z.literal("upload"),
    ref: z.string(),
    paths: z.array(z.string()),
    roots: z.array(z.string()).optional(),
  }),
  z.object({
    kind: z.literal("fill"),
    ref: z.string(),
    text: z.string(),
    origin: z.string().optional(),
    field: z.enum(["username", "password", "card", "code"]).optional(),
  }),
  z.object({
    kind: z.literal("type"),
    ref: z.string().optional(),
    text: z.string(),
    origin: z.string().optional(),
    field: z.enum(["username", "password", "card", "code"]).optional(),
  }),
  z.object({
    kind: z.literal("scroll"),
    ref: z.string().optional(),
    direction: z.enum(["up", "down", "left", "right"]).optional(),
    amount: z.number().optional(),
  }),
  z.object({ kind: z.literal("press"), key: z.string() }),
  z.object({ kind: z.literal("wait"), ms: z.number().optional() }),
  z.object({
    kind: z.literal("fill"),
    ref: z.undefined().optional(),
    text: z.string(),
    origin: z.string(),
    field: z.literal("card"),
    cardField: z.enum(PURCHASE_CARD_FIELDS),
  }),
  z.object({
    kind: z.literal("pay_token"),
    ref: z.undefined().optional(),
    text: z.string(),
    origin: z.string(),
    merchantAccountId: z.string(),
  }),
]);
const downloads = z.string().optional();
const browserRequest = z.discriminatedUnion("command", [
  z.object({ command: z.literal("navigate"), url: z.string(), downloads }),
  z.object({ command: z.literal("snapshot"), query: z.string().optional(), downloads }),
  z.object({ command: z.literal("act"), actions: z.array(browserStep), downloads }),
  z.object({
    command: z.literal("purchase_check"),
    actions: z.array(z.object({ kind: z.string(), ref: z.string().optional() })).optional(),
    desktop: z.boolean().optional(),
    enter: z.boolean().optional(),
    points: z.array(z.object(coordinates)).optional(),
    unplaced: z.boolean().optional(),
  }),
]);
const base = { botId: z.string().min(1).max(256), runId: z.string().min(1).max(256).optional() };
export const hostComputerRequest = z.discriminatedUnion("method", [
  z.object({
    ...base,
    method: z.enum([
      "provision",
      "prepare",
      "isRunning",
      "exportWorkspace",
      "snapshot",
      "stop",
      "destroy",
      "environment",
    ]),
  }),
  z.object({ ...base, method: z.literal("execute"), command }),
  z.object({ ...base, method: z.literal("workspaceDirectories"), directories }),
  z.object({
    ...base,
    method: z.literal("cancelRunWork"),
    targetRunId: z.string().min(1).max(256),
  }),
  z.object({ ...base, method: z.literal("listFiles"), path: z.string().max(4096) }),
  z.object({
    ...base,
    method: z.literal("readFile"),
    path: z.string().max(4096),
    maxBytes: z.number().int().positive().max(HOST_COMPUTER_MAX_FILE_BYTES).optional(),
  }),
  z.object({ ...base, method: z.literal("writeFile"), file }),
  z.object({
    ...base,
    method: z.literal("screenCheck"),
    app: hostScreenMethods.screenObserve.app,
    liveGrant: z.string().min(1).max(64),
  }),
  z.object({
    ...base,
    method: z.literal("screenSession"),
    botName: hostScreenMethods.screenObserve.botName,
    liveGrant: z.string().min(1).max(64),
    switchTo: screenDestination.optional(),
  }),
  z.object({ ...base, method: z.literal("screenDrive"), ...liveDriveMethod }),
  z.object({ ...base, method: z.literal("screenObserve"), ...hostScreenMethods.screenObserve }),
  z.object({
    ...base,
    method: z.literal("screenWatch"),
    liveGrant: z.string().min(1).max(64),
    app: hostScreenMethods.screenObserve.app,
    snapshot: z.string().min(1).max(512),
  }),
  z.object({
    ...base,
    method: z.literal("screenAct"),
    ...hostScreenMethods.screenAct,
    actions: hostWireActions,
  }),
  z.object({
    ...base,
    method: z.literal("connectScreen"),
    screenRequest: z.object({
      view: z.enum(["stream", "snapshot"]),
      interactive: z.boolean().optional(),
      controlToken: z.string().max(512).optional(),
    }),
  }),
  z.object({
    ...base,
    method: z.literal("setScreenControl"),
    interactive: z.boolean(),
    controlToken: z.string().max(512).optional(),
  }),
  z.object({
    ...base,
    method: z.literal("releaseScreen"),
    keepScreenWarm: z.boolean().optional(),
  }),
  z.object({
    ...base,
    method: z.literal("pageBrowser"),
    browserRequest,
  }),
  z.object({
    ...base,
    method: z.literal("observe"),
  }),
  z.object({
    ...base,
    method: z.literal("act"),
    actionRequest: z.object({
      actions: z.array(computerAction).max(64),
      observe: z.boolean().optional(),
      settleMs: z.number().optional(),
    }),
  }),
  z.object({
    ...base,
    method: z.literal("sendInput"),
    input: computerInput,
    lease: z.object({
      leaseId: z.string().max(512),
      holder: z.enum(["user", "bot"]),
      fence: z.number(),
    }),
  }),
  z.object({
    ...base,
    method: z.literal("browserEgress"),
    host: BrowserEgressHost,
    approvedHosts: BrowserEgressHosts,
    consent: BrowserEgressConsentProof,
    ticket: z.string().min(1).max(7500),
  }),
  z.object({
    ...base,
    method: z.literal("browserEgressStatus"),
    approvedHosts: BrowserEgressHosts,
    consent: BrowserEgressConsentProof,
  }),
]);
export type HostComputerRequest = z.infer<typeof hostComputerRequest>;

export function isHostComputerLifecycle({ method }: HostComputerRequest) {
  return method === "cancelRunWork" || method === "stop" || method === "destroy";
}

export function hostComputerRequestPool(request: HostComputerRequest) {
  switch (request.method) {
    case "browserEgress":
    case "browserEgressStatus":
      return request.method;
    default:
      return "command";
  }
}
export interface HostComputerEnvironment {
  platform: string;
  home: string;
  shell: string;
}
export type HostComputerFrame<T> =
  | { value: T }
  | { done: true }
  | { error: string; code?: typeof HOST_COMPUTER_PERMISSION_DENIED }
  | { heartbeat: true };

/**
 * A managed native bridge is HTTP on 127.0.0.1 with a 64-character hex token.
 * Docker gateway addresses, localhost, and inherited credentials are not a bridge.
 */
export function managedLoopbackHost(
  hostComputer: { url?: string; token?: string } | undefined,
): { url: string; token: string } | undefined {
  if (!hostComputer?.url || !hostComputer.token || !/^[a-f0-9]{64}$/.test(hostComputer.token)) {
    return undefined;
  }
  let parsed: URL;
  try {
    parsed = new URL(hostComputer.url);
  } catch {
    return undefined;
  }
  const port = Number(parsed.port);
  if (
    parsed.protocol !== "http:" ||
    parsed.hostname !== "127.0.0.1" ||
    parsed.username !== "" ||
    parsed.password !== "" ||
    parsed.pathname !== "/" ||
    parsed.search !== "" ||
    parsed.hash !== "" ||
    !Number.isInteger(port) ||
    port < 1 ||
    port > 65535
  ) {
    return undefined;
  }
  return { url: `http://127.0.0.1:${port}`, token: hostComputer.token };
}

/**
 * The text of the error frame for a file over the size limit. Desktop apps already installed
 * send and read exactly this, so it is the wire format.
 */
export function hostComputerFileTooLargeMessage(maxBytes: number) {
  return `computer file exceeds ${maxBytes} bytes`;
}
/** The limit in a file-too-large error frame, or undefined for any other error frame. */
export function hostComputerFileTooLargeLimit(message: string): number | undefined {
  const limit = /^computer file exceeds (\d+) bytes$/.exec(message)?.[1];
  return limit === undefined ? undefined : Number(limit);
}

/** Leave time for the command timeout event and final response to cross the bridge. */
export function hostComputerDeadlineMs(request: HostComputerRequest) {
  if (request.method === "screenWatch") return 10_000;
  if (request.method === "execute")
    return boundedSandboxCommandTimeoutMs(request.command.timeoutMs) + 30_000;
  return request.method.startsWith("screen") ? 2 * 60_000 : 10 * 60_000;
}
