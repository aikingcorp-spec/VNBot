// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import type { ZaloError } from "@rakazo/contracts";
import {
  ZaloAudienceSchema,
  ZaloErrorSchema,
  ZaloQrSchema,
  ZaloWaySchema,
} from "@rakazo/contracts";
import * as z from "zod";

const id = z.string().regex(/^[a-zA-Z0-9_.-]{1,200}$/);
const text = z
  .string()
  .max(32000)
  .refine((s) => !s.includes("\0"));
const file = z.object({
  name: text,
  mimeType: z.string().max(150),
  url: z.string().max(8192).url().startsWith("https://"),
});
export const Inbound = z.object({
  chat: id,
  sender: id,
  name: text,
  event: id,
  text,
  self: z.boolean(),
  group: z.boolean().optional(),
  /** What the group is called; absent when Zalo does not say. */
  groupName: text.optional(),
  readyAt: z.number().int().positive().optional(),
  /** Asked for after a time without a connection; it may have been handed in before. */
  recovered: z.boolean().optional(),
  audienceChecked: z.boolean().optional(),
  human: z.boolean().optional(),
  unsupported: z.boolean().optional(),
  time: z.number().int().positive().optional(),
  files: z.array(file).max(10).optional(),
});
export type Inbound = z.infer<typeof Inbound>;
const field = z.string().min(1).max(8192);
export const Credentials = z.discriminatedUnion("way", [
  z.object({
    way: z.literal("bot"),
    token: field.optional(),
    /** What Zalo sends along with each message to our address, so nobody else can write there. */
    secret: field.optional(),
    /** The address of ours that Zalo was last given. */
    address: field.optional(),
  }),
  z.object({
    way: z.literal("oa"),
    appId: field.optional(),
    appSecret: field.optional(),
    oaSecret: field.optional(),
    verifier: field.optional(),
    state: field.optional(),
    deadline: z.number().optional(),
    code: field.optional(),
    access: field.optional(),
    refresh: field.optional(),
    expires: z.number().optional(),
    account: id.optional(),
  }),
  z.object({
    way: z.literal("personal"),
    audience: ZaloAudienceSchema.optional(),
    session: z.string().max(256000).optional(),
    qr: ZaloQrSchema.optional(),
  }),
]);
export type Credentials = z.infer<typeof Credentials>;
export const Send = z.object({
  type: z.literal("send"),
  chat: id,
  group: z.boolean(),
  text,
  lastInbound: z.number().optional(),
  attachment: z
    .object({
      name: z.string().max(255),
      mimeType: z.string().max(150),
      data: z.string().max(70000000),
    })
    .optional(),
});
export type Send = z.infer<typeof Send>;
export const Webhook = z.object({
  type: z.literal("webhook"),
  raw: z.string().max(350000),
  signature: z.string().max(128),
});
export const Command = z.discriminatedUnion("type", [
  z.object({ type: z.literal("describe") }),
  z.object({ type: z.literal("health") }),
  z.object({ type: z.literal("stop") }),
  z.object({ type: z.literal("setup"), way: ZaloWaySchema }),
  z.object({
    type: z.literal("start"),
    credentials: Credentials,
    /** Where Zalo can hand messages in; absent when the internet does not reach this server. */
    webhook: z.string().max(2048).url().optional(),
    /** Asks a personal account for what was written since then, while nobody listened. */
    since: z.number().int().positive().optional(),
  }),
  Send,
  Webhook,
]);
export type Command = z.infer<typeof Command>;
export const Result = z.object({
  error: ZaloErrorSchema.optional(),
  detail: z.string().max(80).optional(),
  handle: id.optional(),
  rejected: z.boolean().optional(),
  ways: z.array(ZaloWaySchema).max(3).optional(),
  step: z.enum(["qr", "token", "oauth"]).optional(),
  /** Nothing to listen to: it may be stopped, and started again when there is work. */
  resting: z.boolean().optional(),
});
export type Result = z.infer<typeof Result>;
export const Event = z.discriminatedUnion("type", [
  z.object({ type: z.literal("inbound"), message: Inbound }),
  z.object({
    type: z.literal("status"),
    error: ZaloErrorSchema,
    detail: z.string().max(80).optional(),
  }),
  z.object({ type: z.literal("ready"), account: id }),
  /** A personal account has asked for what was written while nobody listened. */
  z.object({ type: z.literal("recovering") }),
  z.object({ type: z.literal("credentials-changed"), credentials: Credentials }),
]);
export type Event = z.infer<typeof Event>;
export type Emit = (event: Event) => Promise<void>;
// A handle belongs to just one lifetime in one child. Older releases use a dedicated, untagged pipe.
export const MAX_WAITING = 256;
// Bound the impact of a crash to 25 reconnects (five seconds at the worker start rate).
export const PERSONAL_LIMIT = 25;
const envelope = z.object({
  v: z.literal(1),
  id: z.string().uuid(),
  account: z.number().int().positive().optional(),
});
export const ToChild = envelope
  .extend({ command: Command })
  .or(envelope.extend({ saved: z.boolean() }));
export const FromChild = envelope.extend({ event: Event }).or(envelope.extend({ result: Result }));
export type FromChild = z.infer<typeof FromChild>;
export class ChannelFailure extends Error {
  constructor(
    readonly code: ZaloError,
    /** What Zalo answered, as a number and never its words: for the server's log alone. */
    readonly detail?: string,
  ) {
    super(code);
  }
}
export function failureDetail(error: unknown): string | undefined {
  return error instanceof ChannelFailure ? error.detail : undefined;
}
export function failure(error: unknown): ZaloError {
  return error instanceof ChannelFailure ? error.code : "unavailable";
}

export function splitText(body: string) {
  const parts: string[] = [];
  let part = "";
  for (const c of body) {
    if (part.length + c.length > 2000) {
      parts.push(part);
      part = "";
    }
    part += c;
  }
  if (part) parts.push(part);
  return parts;
}
