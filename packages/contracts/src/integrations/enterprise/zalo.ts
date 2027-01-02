// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import { oc } from "@orpc/contract";
import * as z from "zod";
import { Id } from "../../ids.js";
import { PluginRuntimeSchema } from "../plugins.js";

export const ZaloWaySchema = z.enum(["bot", "oa", "personal"]);
export type ZaloWay = z.infer<typeof ZaloWaySchema>;
export const ZaloErrorSchema = z.enum([
  "public_address_required",
  "invalid_credentials",
  "login_required",
  "account_in_use",
  "webhook_in_use",
  "rate_limited",
  "quota_exceeded",
  "outside_free_window",
  "window_closed",
  "unsupported_attachment",
  "bot_archived",
  "plan_ended",
  "plan_limit",
  "idle",
  "server_full",
  "unavailable",
]);
export type ZaloError = z.infer<typeof ZaloErrorSchema>;
/** Whom a personal account answers. Friends and family are never read unless everyone is chosen. */
export const ZaloAudienceSchema = z.object({
  people: z.enum(["strangers", "everyone"]),
  /** Group chats, and there only when the account is mentioned. */
  groups: z.boolean(),
});
export type ZaloAudience = z.infer<typeof ZaloAudienceSchema>;
export const ZALO_DEFAULT_AUDIENCE: ZaloAudience = { people: "strangers", groups: false };
export const ZaloConnectionSchema = z.object({
  id: Id,
  way: ZaloWaySchema,
  botId: Id,
  /**
   * "scan": a personal account waits for its code to be scanned, also when reconnecting.
   * "paused": the plan does not cover this account or its bot is archived.
   */
  status: z.enum(["setup", "scan", "starting", "connected", "paused", "error"]),
  lastError: ZaloErrorSchema.nullable(),
  webhookUrl: z.string().url().optional(),
  callbackUrl: z.string().url().optional(),
  authorizationUrl: z.string().url().optional(),
  /** Personal accounts only. */
  audience: ZaloAudienceSchema.optional(),
});
export type ZaloConnection = z.infer<typeof ZaloConnectionSchema>;
const ZaloStatusSchema = z.object({
  canManage: z.boolean(),
  edition: PluginRuntimeSchema,
  ways: z.array(z.object({ way: ZaloWaySchema, unavailableReason: ZaloErrorSchema.nullable() })),
  bots: z.array(z.object({ id: Id, name: z.string() })),
  connections: z.array(ZaloConnectionSchema),
});
export type ZaloStatus = z.infer<typeof ZaloStatusSchema>;
export const ZaloQrSchema = z.object({
  state: z.enum(["waiting", "scanned", "done", "expired"]),
  image: z
    .string()
    .max(512000)
    .regex(/^data:image\/png;base64,[A-Za-z0-9+/]+=*$/)
    .optional(),
});
export type ZaloQr = z.infer<typeof ZaloQrSchema>;

const connection = z.object({ connectionId: Id });
const field = z.string().trim().min(1).max(4096);
const ZaloSubmitSchema = z.discriminatedUnion("way", [
  connection.extend({ way: z.literal("bot"), token: field }),
  connection.extend({
    way: z.literal("oa"),
    appId: field.regex(/^\d+$/),
    appSecret: field,
    oaSecret: field,
  }),
]);
export type ZaloSubmit = z.infer<typeof ZaloSubmitSchema>;

/** Begin shows OA URLs before submit, or starts personal QR login immediately. */
export const zaloRpc = {
  list: oc.output(ZaloStatusSchema),
  begin: oc
    .input(z.object({ way: ZaloWaySchema, botId: Id, audience: ZaloAudienceSchema.optional() }))
    .output(ZaloConnectionSchema),
  submit: oc.input(ZaloSubmitSchema).output(ZaloConnectionSchema),
  pollQr: oc.input(connection).output(ZaloQrSchema),
  changeBot: oc.input(connection.extend({ botId: Id })).output(ZaloConnectionSchema),
  setAudience: oc
    .input(connection.extend({ audience: ZaloAudienceSchema }))
    .output(ZaloConnectionSchema),
  reconnect: oc.input(connection).output(ZaloConnectionSchema),
  disconnect: oc.input(connection).output(z.object({ ok: z.literal(true) })),
};
