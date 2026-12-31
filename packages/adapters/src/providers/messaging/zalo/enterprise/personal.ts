// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import type { ZaloError } from "@rakazo/contracts";
import { ZALO_DEFAULT_AUDIENCE } from "@rakazo/contracts";
import { abortableDelay, retry } from "@rakazo/core";
import type { API, Credentials as Login, Message, Zalo } from "zca-js";
import { imageHeaderDimensions } from "../../../../media/image-dimensions.js";
import { fields, media, str, timestamp } from "./common.js";
import { deferred } from "./deferred.js";
import type { Emit, Send } from "./protocol.js";
import { ChannelFailure, Inbound, MAX_WAITING, splitText } from "./protocol.js";

/** Zalo names the kind of a message, not of its file, which may come without an extension. */
function personalFiles(kind: string, content: Record<string, unknown>) {
  const named = (name: string, mimeType: string) => {
    const title = str(content.title);
    return media({ ...content, name: /\.\w{2,5}$/.test(title) ? title : name, mimeType });
  };
  if (kind === "chat.voice") return media({ ...content, name: "voice.m4a", mimeType: "audio/mp4" });
  if (kind === "chat.photo") return media({ ...content, name: "photo.jpg" }, true);
  if (kind === "chat.gif") return named("image.gif", "image/gif");
  if (kind.startsWith("chat.video")) return named("video.mp4", "video/mp4");
  return kind === "share.file" ? media(content) : [];
}

function personalMessage(event: Message) {
  const data = fields(event.data);
  const content = fields(data.content);
  const files = personalFiles(str(data.msgType), content);
  // A photo's caption is its title.
  const caption = data.msgType === "chat.photo" ? str(content.title) : "";
  const words = str(data.content) || caption || str(content.description);
  // Anything else that points somewhere, a shared link or a sticker page, is only words.
  const link = files.length || str(data.content) ? "" : str(content.href);
  return Inbound.safeParse({
    audienceChecked: true,
    human: data.is_bot === false || data.isBot === false,
    event: str(data.msgId),
    chat: event.threadId,
    sender: str(data.uidFrom),
    self: event.isSelf,
    group: event.type === 1,
    name: str(data.dName),
    time: timestamp(data.ts),
    text: [words, link !== words ? link : ""].filter(Boolean).join("\n"),
    files,
  }).data;
}
const RECOVER_MAX = 100;
const BATCH_SIZE = 8;

export class Personal {
  private api?: API;
  private lifetime = new AbortController();
  private closed = deferred<void>();
  private listening = false;
  private cancelScan?: () => void;
  private waiting = 0;
  private failedOnce = false;
  private queue: Message[] = [];
  private batchSize = 0;

  failed(error: ZaloError) {
    if (this.failedOnce || this.lifetime.signal.aborted) return;
    this.failedOnce = true;
    void this.emit({ type: "status", error }).catch(() => this.stop());
  }

  // Yield to other sockets and IPC between batches, even when a whole burst arrives in one frame.
  private enqueue(api: API, event: Message) {
    if (this.lifetime.signal.aborted) return;
    if (this.waiting >= MAX_WAITING) return this.failed("unavailable");
    this.waiting++;
    if (this.batchSize < BATCH_SIZE) this.accept(api, event);
    else this.queue.push(event);
  }
  private accept(api: API, event: Message) {
    if (!this.batchSize++)
      setImmediate(() => {
        this.batchSize = 0;
        if (!this.lifetime.signal.aborted)
          for (const next of this.queue.splice(0, BATCH_SIZE)) this.accept(api, next);
      });
    void this.receive(api, event)
      .catch(() => this.failed("unavailable"))
      .finally(() => this.waiting--);
  }
  private sending: Promise<unknown> = Promise.resolve();
  constructor(
    private emit: Emit,
    private wait = abortableDelay,
    private audience = ZALO_DEFAULT_AUDIENCE,
  ) {}
  private friends?: Promise<Set<string>>;
  private async allowed(person: string) {
    if (this.audience.people === "everyone") return true;
    if (!this.api || !person) return false;
    // A list that cannot be read answers nobody, and shows as a problem on the connection.
    // Share a lookup across a burst, but don't cache a stranger after they become a friend.
    const { api } = this;
    this.friends ??= retry(
      async () => {
        const list = await api.getAllFriends();
        if (!Array.isArray(list) || list.length >= 20000 || list.some((f) => !str(f.userId)))
          throw new ChannelFailure("unavailable");
        return new Set(list.map((f) => str(f.userId)));
      },
      { attempts: 3, delayMs: [1000, 3000], delay: this.wait, retryable: () => true },
    ).finally(() => {
      this.friends = undefined;
    });
    return !(await this.friends).has(person);
  }
  private groupNames = new Map<string, string>();
  /** A group's name, asked for once a connection; a group without one still gets its answer. */
  private async groupName(api: API, id: string) {
    const known = this.groupNames.get(id);
    if (known !== undefined) return known;
    const [info] = await Promise.allSettled([api.getGroupInfo(id)]);
    if (info.status === "rejected") return "";
    const name = str(fields(info.value.gridInfoMap[id]).name).slice(0, 150);
    if (name) this.groupNames.set(id, name);
    if (this.groupNames.size > 512) this.groupNames.delete(this.groupNames.keys().next().value!);
    return name;
  }
  private order: Promise<unknown> = Promise.resolve();
  /** Hands messages on in the order they came, however long looking up each one's sender takes. */
  private async receive(api: API, event: Message, recovered = false) {
    const before = this.order;
    const sending = this.sending;
    const read = this.read(api, event);
    // Keep no result: each message would otherwise stay reachable from the next one.
    this.order = Promise.allSettled([before, read]).then(() => undefined);
    await before;
    const message = await read;
    if (!message) return;
    // A self echo can arrive before sendMessage returns the provider handle.
    if (message.self) await sending;
    if (recovered) message.recovered = true;
    await this.emit({ type: "inbound", message });
  }
  /** What was written while nobody listened: Zalo sends each message once, to who is there. */
  private async recover(api: API, events: Message[], since: number) {
    const missed = events
      // Only the time: what is written is read once its sender is known to be a customer.
      .map((event) => ({
        event,
        time: timestamp((event.data as { ts?: unknown } | null)?.ts) ?? 0,
      }))
      .filter(({ time }) => time > since)
      .sort((a, b) => a.time - b.time)
      .slice(-RECOVER_MAX);
    // One after another: a busy shop's backlog would otherwise count as a flood.
    for (const { event } of missed) await this.receive(api, event, true);
  }
  private async read(api: API, event: Message) {
    const data = event.data;
    if (!data || typeof data !== "object" || !("uidFrom" in data)) return;
    if (
      ("isBot" in data && data.isBot) ||
      ("is_bot" in data && data.is_bot) ||
      ("botId" in data && data.botId) ||
      ("isAutomated" in data && data.isAutomated)
    )
      return;
    if (event.type === 1) {
      if (
        !this.audience.groups ||
        !("mentions" in data) ||
        !Array.isArray(data.mentions) ||
        !data.mentions.some((m) => str(fields(m).uid) === api.getOwnId())
      )
        return;
    } else if (event.type !== 0 || (!event.isSelf && str(data.uidFrom) !== event.threadId)) return;
    const person = event.type === 0 ? event.threadId : str(data.uidFrom);
    if (!(await this.allowed(person))) return;
    const message = personalMessage(event);
    if (!message) return;
    if (message.group) message.groupName = (await this.groupName(api, message.chat)) || undefined;
    return message;
  }
  async start(session?: string, client?: Pick<Zalo, "login" | "loginQR">, since?: number) {
    const { signal } = this.lifetime;
    const zalo =
      client ??
      new (await import("zca-js")).Zalo({
        selfListen: true,
        checkUpdate: false,
        logging: false,
        polyfill: (url, init) =>
          fetch(url, {
            ...init,
            signal: init?.signal ? AbortSignal.any([signal, init.signal]) : signal,
          }),
      });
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
            this.cancelScan = event.actions.abort;
            if (signal.aborted) return event.actions.abort();
            const qr =
              event.type === 0
                ? { state: "waiting" as const, image: `data:image/png;base64,${event.data.image}` }
                : event.type === 2
                  ? { state: "scanned" as const }
                  : { state: "expired" as const };
            pending = pending
              .then(() =>
                this.emit({ type: "credentials-changed", credentials: { way: "personal", qr } }),
              )
              .catch(() => this.failed("unavailable"));
            if (qr.state === "expired") event.actions.abort();
          });
      this.cancelScan = undefined;
      await pending;
      signal.throwIfAborted();
      const stored = login ? JSON.stringify(login) : session;
      if (!stored) throw new ChannelFailure("login_required");
      await this.emit({
        type: "credentials-changed",
        credentials: { way: "personal", session: stored },
      });
      signal.throwIfAborted();
      this.api = api;
      await this.emit({ type: "ready", account: api.getOwnId() });
      signal.throwIfAborted();
      const taking = (work: Promise<void>) => void work.catch(() => this.failed("unavailable"));
      api.listener.on("message", (event) => this.enqueue(api, event));
      if (since) {
        api.listener.on("old_messages", (events) => taking(this.recover(api, events, since)));
        // Only from then on can its answer be read.
        api.listener.on("cipher_key", () => {
          api.listener.requestOldMessages(0);
          if (this.audience.groups) api.listener.requestOldMessages(1);
          taking(this.emit({ type: "recovering" }));
        });
      }
      api.listener.on("closed", () => {
        this.closed.resolve();
        this.failed("login_required");
      });
      api.listener.on("error", () => this.failed("unavailable"));
      api.listener.start();
      this.listening = true;
    } catch (error) {
      // A saved sign-in that Zalo did not turn down is kept for the next try: the network, or Zalo
      // itself, may be out for a moment, and scanning again would cost the owner for nothing.
      const refusedByZalo =
        !session || /Đăng nhập thất bại|Khởi tạo ngữ cảnh/.test((error as Error)?.message);
      throw refusedByZalo || error instanceof SyntaxError
        ? new ChannelFailure("login_required")
        : new ChannelFailure("unavailable");
    }
  }
  stop() {
    if (!this.lifetime.signal.aborted) {
      this.lifetime.abort();
      this.cancelScan?.();
      this.api?.listener.stop();
    }
    // The SDK initiates the close synchronously but the socket may still be live.
    if (this.listening) return this.closed.promise;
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
    if (input.group ? !this.audience.groups : !(await this.allowed(input.chat)))
      throw new ChannelFailure("unavailable");
    const kind = input.group ? 1 : 0;
    let handle = "";
    if (input.attachment) {
      const { data, name, mimeType } = input.attachment;
      const bytes = Buffer.from(data, "base64");
      const size = imageHeaderDimensions(data, mimeType);
      if (!name.includes(".")) throw new ChannelFailure("unsupported_attachment");
      await this.wait(1800);
      this.lifetime.signal.throwIfAborted();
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
      this.lifetime.signal.throwIfAborted();
      handle = str((await this.api.sendMessage(text, input.chat, kind)).message?.msgId);
    }
    if (!handle) throw new ChannelFailure("unavailable");
    return handle;
  }
}
