import { abortableDelay } from "@rakazo/core";
import { fields, media, responseFields, str, timestamp, upload } from "./common.js";
import type { Emit, Send } from "./protocol.js";
import { ChannelFailure, Inbound, splitText } from "./protocol.js";

/** The code inside what was pasted: people copy the whole message Zalo sent them. */
export function pastedToken(text: string): string {
  return (
    /\d{5,}:[A-Za-z0-9_.:-]{8,}/.exec(text)?.[0].replace(/[.:]+$/, "") ??
    text.replace(/[\s\u200b-\u200d\ufeff]/g, "")
  );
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

export class Bot {
  constructor(
    private token: string,
    private emit: Emit,
    private request = fetch,
  ) {}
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
  async start() {
    // A slow or unusual answer says nothing against the token either.
    const account = str(fields(await this.call("getMe", {})).id);
    if (!account) throw new ChannelFailure("unavailable", "getMe without an id");
    const webhook = await this.call("getWebhookInfo", {});
    if (webhook === undefined) throw new ChannelFailure("unavailable");
    if (str(fields(webhook).url).trim()) throw new ChannelFailure("webhook_in_use");
    await this.emit({ type: "ready", account });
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
