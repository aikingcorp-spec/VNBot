// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise

import { createHash } from "node:crypto";
import { retry } from "@rakazo/core";
import { secretEquals } from "@rakazo/core/node/secret-equals";
import { fields, media, responseFields, str, timestamp, upload } from "./common.js";
import type { Credentials, Emit, Send } from "./protocol.js";
import { ChannelFailure, Inbound, splitText } from "./protocol.js";

type Account = Extract<Credentials, { way: "oa" }>;
const api = "https://openapi.zalo.me";
const hour = 3600000;
export function verifyWebhook(raw: Buffer, signature: string, account: Account, now = Date.now()) {
  if (!account.appId || !account.oaSecret || !account.account) return;
  const hex = signature.replace(/^mac=/i, "");
  if (!/^[0-9a-f]{64}$/i.test(hex)) return;
  let body: Record<string, unknown>;
  try {
    body = fields(JSON.parse(raw.toString("utf8")));
  } catch {
    return;
  }
  const time = timestamp(body.timestamp);
  if (!time || Math.abs(now - time) > 5 * 60000 || str(body.app_id) !== account.appId) return;
  const expected = createHash("sha256")
    .update(account.appId)
    .update(raw)
    .update(str(body.timestamp))
    .update(account.oaSecret)
    .digest();
  if (!secretEquals(expected, Buffer.from(hex, "hex"))) return;
  const name = str(body.event_name);
  const self = name.startsWith("oa_send_");
  if (!self && !name.startsWith("user_send_")) return null;
  const sender = fields(body.sender),
    recipient = fields(body.recipient);
  if (str(self ? sender.id : recipient.id) !== account.account) return;
  const chat = str(self ? recipient.id : sender.id);
  const message = fields(body.message);
  const files = Array.isArray(message.attachments)
    ? message.attachments.flatMap((a) => media(fields(a).payload, fields(a).type === "image"))
    : [];
  return Inbound.safeParse({
    chat,
    sender: str(sender.id),
    name: str(sender.display_name),
    self,
    time,
    event: str(message.msg_id ?? message.message_id),
    text: str(message.text),
    files,
  }).data;
}
export class OfficialAccount {
  private rotating?: Promise<string>;
  constructor(
    private credentials: Account,
    private emit: Emit,
    private request = fetch,
  ) {}
  async start() {
    const token = await this.access();
    if (!this.credentials.account) {
      const body = await responseFields(
        await this.request(`${api}/v2.0/oa/getoa`, {
          headers: { access_token: token },
          redirect: "error",
          signal: AbortSignal.timeout(12000),
        }),
      );
      const data = fields(body.data);
      const account = str(data.oaid ?? data.oa_id ?? data.id);
      if (!account) throw new ChannelFailure("invalid_credentials");
      await this.save({ ...this.credentials, account });
    }
    await this.emit({ type: "ready", account: this.credentials.account! });
  }
  private async save(next: Account) {
    await this.emit({ type: "credentials-changed", credentials: next });
    this.credentials = next;
  }
  private access(invalid?: string) {
    const { access, expires } = this.credentials;
    if (access && expires && expires > Date.now() + 60000 && access !== invalid)
      return Promise.resolve(access);
    this.rotating ??= this.rotate().finally(() => {
      this.rotating = undefined;
    });
    return this.rotating;
  }
  private async rotate() {
    const { appId, appSecret, refresh, code, verifier } = this.credentials;
    if (!appId || !appSecret || (!refresh && !code)) throw new ChannelFailure("login_required");
    const form = new URLSearchParams({
      app_id: appId,
      grant_type: refresh ? "refresh_token" : "authorization_code",
    });
    if (refresh) form.set("refresh_token", refresh);
    else {
      form.set("code", code!);
      if (verifier) form.set("code_verifier", verifier);
    }
    const row = await responseFields(
      await this.request("https://oauth.zaloapp.com/v4/oa/access_token", {
        method: "POST",
        headers: { secret_key: appSecret },
        body: form,
        signal: AbortSignal.timeout(12000),
        redirect: "error",
      }),
    );
    const access = str(row.access_token),
      next = str(row.refresh_token);
    if (!access || !next) throw new ChannelFailure("login_required");
    await this.save({
      ...this.credentials,
      code: undefined,
      verifier: undefined,
      access,
      refresh: next,
      expires: Date.now() + (Number(row.expires_in) || 3600) * 1000,
    });
    return access;
  }
  async webhook(raw: string, signature: string) {
    const message = verifyWebhook(Buffer.from(raw, "base64"), signature, this.credentials);
    if (message === undefined) return false;
    if (message) await this.emit({ type: "inbound", message });
    return true;
  }
  private async post(path: string, body: FormData | Record<string, unknown>) {
    let token = await this.access();
    const rejected = new ChannelFailure("login_required");
    return retry(
      async () => {
        const res = await this.request(api + path, {
          method: "POST",
          redirect: "error",
          signal: AbortSignal.timeout(15000),
          headers: {
            access_token: token,
            ...(body instanceof FormData ? {} : { "Content-Type": "application/json" }),
          },
          body: body instanceof FormData ? body : JSON.stringify(body),
        });
        const result: Record<string, unknown> =
          res.status === 401 ? { error: -216 } : await responseFields(res);
        const error = Number(result.error ?? 0);
        if (!error) return fields(result.data);
        if ([-124, -216].includes(error)) throw rejected;
        if ([-213, -214].includes(error)) throw new ChannelFailure("window_closed");
        if (error === -210) throw new ChannelFailure("quota_exceeded");
        throw new ChannelFailure("unavailable");
      },
      {
        attempts: 2,
        delayMs: 0,
        retryable: async (error) => {
          if (error !== rejected) return false;
          token = await this.access(token);
          return true;
        },
      },
    );
  }
  async send(input: Send) {
    const age = Date.now() - (input.lastInbound ?? 0);
    if (age >= 7 * 24 * hour) throw new ChannelFailure("window_closed");
    if (age >= 48 * hour) throw new ChannelFailure("outside_free_window");
    const send = (message: unknown) =>
      this.post("/v3.0/oa/message/cs", { recipient: { user_id: input.chat }, message });
    let result: Record<string, unknown> = {};
    if (input.attachment) {
      const image = /^image\/(jpeg|png)$/.test(input.attachment.mimeType);
      const uploaded = await this.post(
        `/v2.0/oa/upload/${image ? "image" : "file"}`,
        upload(input.attachment, 5 * 1024 * 1024, "file"),
      );
      const key = image ? "attachment_id" : "token";
      if (!uploaded[key]) throw new ChannelFailure("unsupported_attachment");
      result = await send({
        attachment: image
          ? {
              type: "template",
              payload: {
                template_type: "media",
                elements: [{ media_type: "image", attachment_id: uploaded[key] }],
              },
            }
          : { type: "file", payload: { token: uploaded[key] } },
      });
    }
    for (const text of splitText(input.text)) result = await send({ text });
    const handle = str(result.message_id ?? result.msg_id);
    if (!handle) throw new ChannelFailure("unavailable");
    return handle;
  }
}
