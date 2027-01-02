// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise

import { abortableDelay } from "@rakazo/core";
import { mintToken } from "@rakazo/core/node/opaque-token";
import { secretEquals } from "@rakazo/core/node/secret-equals";
import { fields, media, responseFields, str, timestamp, upload } from "./common.js";
import type { Credentials, Emit, Send } from "./protocol.js";
import { ChannelFailure, failure, Inbound, splitText } from "./protocol.js";

/** The code inside what was pasted: people copy the whole message Zalo sent them. */
export function pastedToken(text: string): string {
  return (
    /\d{5,}:[A-Za-z0-9_.:-]{8,}/.exec(text)?.[0].replace(/[.:]+$/, "") ??
    text.replace(/[\s\u200b-\u200d\ufeff]/g, "")
  );
}

export function fromZalo(sent: string | null, secret: string | undefined) {
  if (!sent || !secret) return false;
  const [a, b] = [Buffer.from(sent), Buffer.from(secret)];
  return a.length === b.length && secretEquals(a, b);
}

export function botMessage(update: unknown) {
  const envelope = fields(update);
  const message = fields(envelope.message);
  const chat = fields(message.chat);
  const from = fields(message.from);
  if (from.is_bot || from.isBot) return;
  const files = [
    ...media({
      url: message.voice_url,
      name: "voice.m4a",
      mime_type: message.voice_mime_type ?? "audio/mp4",
    }),
    ...media(message.photo ?? message.photo_url, true),
    ...media(message.file ?? (message.file_url ? message : undefined)),
  ];
  const caption = str(message.text) || str(message.caption);
  const link = str(message.link_url);
  const text = [caption, link !== caption ? link : ""].filter(Boolean).join("\n");
  const unsupported =
    envelope.event_name === "message.unsupported.received" || (!text && !files.length);
  if (unsupported && !str(envelope.event_name).startsWith("message.")) return;
  return Inbound.safeParse({
    event: str(message.message_id),
    chat: str(chat.id),
    sender: str(from.id),
    name: str(from.display_name),
    self: false,
    group: chat.chat_type === "GROUP",
    groupName: str(chat.chat_name) || str(chat.title) || undefined,
    text: unsupported ? "VNBot chưa hỗ trợ loại tin nhắn này." : text,
    unsupported,
    human: from.is_bot === false,
    files,
    time: timestamp(message.date),
  }).data;
}

type Account = Extract<Credentials, { way: "bot" }>;

/** The path names one connection of one server, which keeps it when its address changes. */
function samePath(one: string, other: string | undefined) {
  const path = other && URL.parse(other)?.pathname;
  return Boolean(path) && URL.parse(one)?.pathname === path;
}

export class Bot {
  private token: string;
  constructor(
    private credentials: Account,
    private emit: Emit,
    private request = fetch,
  ) {
    this.token = credentials.token ?? "";
  }
  private async call(method: string, data: FormData | Record<string, string>) {
    if (!/^[A-Za-z0-9_.:-]+$/.test(this.token))
      throw new ChannelFailure("invalid_credentials", "not a token");
    const res = await this.request(`https://bot-api.zaloplatforms.com/bot${this.token}/${method}`, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(35000),
      ...(data instanceof FormData
        ? { body: data }
        : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) }),
    });
    if (res.status === 408) return;
    // Zalo's own list of codes: only 401 is about the token. 403 is a fault on its side, to try
    // again, and must not have the owner paste a good token over and over.
    const body = await responseFields(res, [401]);
    if (body.ok !== true) {
      const code = Number(body.error_code ?? body.code);
      // What a new bot answers while it has no webhook. Its token is good: getMe came first.
      if (code === 404 && ["getWebhookInfo", "deleteWebhook"].includes(method)) return {};
      if (code === 408 || code === -408) return;
      if (/quota|hạn mức/i.test(str(body.description))) throw new ChannelFailure("quota_exceeded");
      if (code === 429) throw new ChannelFailure("rate_limited");
      if (code === 401 || code === 404)
        throw new ChannelFailure("invalid_credentials", `${method} ${code}`);
      if ([424, 431, 432, 433].includes(code)) throw new ChannelFailure("unsupported_attachment");
      throw new ChannelFailure("unavailable", `${method} ${code}`);
    }
    return body.result;
  }
  private async webhook() {
    const info = await this.call("getWebhookInfo", {});
    if (info === undefined) throw new ChannelFailure("unavailable");
    return str(fields(info).url).trim();
  }
  /** Stops Zalo handing messages in here, so the bot can be connected elsewhere. */
  async release() {
    const { address } = this.credentials;
    if (samePath(await this.webhook(), address)) await this.call("deleteWebhook", {});
  }
  /** Asks for messages at `address`; false when Zalo cannot reach it. */
  private async subscribe(address: string) {
    const secret = mintToken();
    // Saved first: Zalo tries the address before it answers this.
    const credentials: Account = { ...this.credentials, address, secret };
    await this.emit({ type: "credentials-changed", credentials });
    this.credentials = credentials;
    try {
      const set = fields(await this.call("setWebhook", { url: address, secret_token: secret }));
      if (fields(set.verification).ok === true) return true;
    } catch (error) {
      if (failure(error) !== "unavailable") throw error;
    }
    await this.call("deleteWebhook", {});
    return false;
  }
  /** True when Zalo hands messages in at `address`; otherwise they have to be fetched. */
  async start(address?: string) {
    // A slow or unusual answer says nothing against the token either.
    const account = str(fields(await this.call("getMe", {})).id);
    if (!account) throw new ChannelFailure("unavailable", "getMe without an id");
    const current = await this.webhook();
    const known = this.credentials.address;
    if (current && !samePath(current, known) && !samePath(current, address))
      throw new ChannelFailure("webhook_in_use");
    const pushed = address
      ? (current === address && known === address) || (await this.subscribe(address))
      : false;
    if (current && !address) await this.call("deleteWebhook", {});
    await this.emit({ type: "ready", account });
    return pushed;
  }
  async poll() {
    const updates = await this.call("getUpdates", { timeout: "25" });
    if (!updates || (Array.isArray(updates) && !updates.length)) return abortableDelay(400);
    for (const update of Array.isArray(updates) ? updates : [updates]) {
      const message = botMessage(update);
      if (message) await this.emit({ type: "inbound", message });
    }
  }
  async send(input: Send) {
    let result: unknown;
    if (input.attachment) {
      const file = input.attachment;
      const photo = /^image\/(jpeg|png|webp)$/i.test(file.mimeType);
      if (
        !photo &&
        !/\.(pdf|docx?|xlsx?|pptx?|odt|ods|odp|rtf|txt|csv|zip|rar|7z|gz|png|jpe?g|gif|webp|mp3|m4a|aac|wav|mp4|mov)$/i.test(
          file.name,
        )
      )
        throw new ChannelFailure("unsupported_attachment");
      const form = upload(file, (photo ? 10 : 50) * 1024 * 1024, photo ? "photo" : "file");
      form.set("chat_id", input.chat);
      result = await this.call(photo ? "sendPhoto" : "sendFile", form);
    }
    for (const text of splitText(input.text))
      result = await this.call("sendMessage", { chat_id: input.chat, text });
    const handle = str(fields(result).message_id);
    if (!handle) throw new ChannelFailure("unavailable");
    return handle;
  }
}
