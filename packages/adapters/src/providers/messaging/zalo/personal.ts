import { abortableDelay } from "@rakazo/core";
import type { API, Credentials as Login, Message, Zalo } from "zca-js";
import { imageHeaderDimensions } from "../../../media/image-dimensions.js";
import { fields, media, str, timestamp } from "./common.js";
import type { Emit, Send } from "./protocol.js";
import { ChannelFailure, Inbound, splitText } from "./protocol.js";

export function personalMessage(
  event: Pick<Message, "threadId" | "isSelf" | "type"> & { data: unknown },
) {
  const data = fields(event.data);
  const content = fields(data.content);
  const files = media(content, data.msgType === "chat.photo");
  return Inbound.safeParse({
    event: str(data.msgId),
    chat: event.threadId,
    sender: str(data.uidFrom),
    self: event.isSelf,
    group: event.type === 1,
    name: str(data.dName),
    time: timestamp(data.ts),
    text: str(data.content) || str(content.description),
    files,
  }).data;
}
export class Personal {
  private api?: API;
  private sending: Promise<unknown> = Promise.resolve();
  constructor(
    private emit: Emit,
    private wait = abortableDelay,
  ) {}
  async start(session?: string, client?: Pick<Zalo, "login" | "loginQR">) {
    const zalo =
      client ??
      new (await import("zca-js")).Zalo({ selfListen: true, checkUpdate: false, logging: false });
    let login: Login | undefined;
    let pending = Promise.resolve();
    try {
      const api = session
        ? await zalo.login(JSON.parse(session))
        : await zalo.loginQR({}, (event) => {
            if (event.type === 4) {
              login = event.data;
              return;
            }
            const qr =
              event.type === 0
                ? { state: "waiting" as const, image: `data:image/png;base64,${event.data.image}` }
                : event.type === 2
                  ? { state: "scanned" as const }
                  : { state: "expired" as const };
            pending = pending.then(() =>
              this.emit({ type: "credentials-changed", credentials: { way: "personal", qr } }),
            );
            if (qr.state === "expired") event.actions.abort();
          });
      await pending;
      const stored = login ? JSON.stringify(login) : session;
      if (!stored) throw new ChannelFailure("login_required");
      await this.emit({
        type: "credentials-changed",
        credentials: { way: "personal", session: stored },
      });
      this.api = api;
      await this.emit({ type: "ready", account: api.getOwnId() });
      api.listener.on("message", (event) => {
        const message = personalMessage(event);
        if (!message) return;
        // A self echo can arrive before sendMessage returns the provider handle.
        void (async () => {
          if (message.self) await this.sending;
          await this.emit({ type: "inbound", message });
        })().catch(() => this.emit({ type: "status", error: "unavailable" }));
      });
      api.listener.on("closed", () => void this.emit({ type: "status", error: "login_required" }));
      api.listener.on("error", () => void this.emit({ type: "status", error: "unavailable" }));
      api.listener.start();
    } catch {
      throw new ChannelFailure("login_required");
    }
  }
  stop() {
    this.api?.listener.stop();
  }
  send(input: Send) {
    const result = this.sending.then(() => this.deliver(input));
    this.sending = result.then(
      () => true,
      () => false,
    );
    return result;
  }
  private async deliver(input: Send) {
    if (!this.api) throw new ChannelFailure("login_required");
    const kind = input.group ? 1 : 0;
    let handle = "";
    if (input.attachment) {
      const { data, name, mimeType } = input.attachment;
      const bytes = Buffer.from(data, "base64");
      const size = imageHeaderDimensions(data, mimeType);
      if (!name.includes(".")) throw new ChannelFailure("unsupported_attachment");
      await this.wait(1800);
      const sent = await this.api.sendMessage(
        {
          msg: "",
          attachments: {
            data: bytes,
            filename: name as `${string}.${string}`,
            metadata: {
              totalSize: bytes.length,
              ...(size ? { width: size[0], height: size[1] } : {}),
            },
          },
        },
        input.chat,
        kind,
      );
      handle = str(sent.attachment[0]?.msgId);
    }
    for (const text of splitText(input.text)) {
      await this.wait(1800);
      handle = str((await this.api.sendMessage(text, input.chat, kind)).message?.msgId);
    }
    if (!handle) throw new ChannelFailure("unavailable");
    return handle;
  }
}
