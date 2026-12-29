import { oc } from "@orpc/contract";
import * as z from "zod";
import { Id } from "../ids.js";
import { PluginRuntimeSchema } from "./plugins.js";

export const ZaloWaySchema = z.enum(["bot", "oa", "personal"]);
export type ZaloWay = z.infer<typeof ZaloWaySchema>;
export const ZaloErrorSchema = z.enum([
  "public_address_required",
  "invalid_credentials",
  "login_required",
  "account_in_use",
  "rate_limited",
  "quota_exceeded",
  "outside_free_window",
  "window_closed",
  "unsupported_attachment",
  "unavailable",
]);
export type ZaloError = z.infer<typeof ZaloErrorSchema>;
export const ZaloConnectionSchema = z.object({
  id: Id,
  way: ZaloWaySchema,
  botId: Id,
  status: z.enum(["setup", "starting", "connected", "error"]),
  lastError: ZaloErrorSchema.nullable(),
  webhookUrl: z.string().url().optional(),
  callbackUrl: z.string().url().optional(),
  authorizationUrl: z.string().url().optional(),
  pausedThreadIds: z.array(Id),
});
export type ZaloConnection = z.infer<typeof ZaloConnectionSchema>;
export const ZaloStatusSchema = z.object({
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
export const ZaloSubmitSchema = z.discriminatedUnion("way", [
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
  begin: oc.input(z.object({ way: ZaloWaySchema, botId: Id })).output(ZaloConnectionSchema),
  submit: oc.input(ZaloSubmitSchema).output(ZaloConnectionSchema),
  pollQr: oc.input(connection).output(ZaloQrSchema),
  changeBot: oc.input(connection.extend({ botId: Id })).output(ZaloConnectionSchema),
  setPaused: oc
    .input(connection.extend({ threadId: Id, paused: z.boolean() }))
    .output(ZaloConnectionSchema),
  reconnect: oc.input(connection).output(ZaloConnectionSchema),
  disconnect: oc.input(connection).output(z.object({ ok: z.literal(true) })),
};
