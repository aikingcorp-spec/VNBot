import { liveVoiceErrorText } from "@rakazo/i18n/user-error";

/** Longest wait for the end of a sentence whose work was already handed over. */
const WORDLESS_WAIT_MS = 1_000;

/** Browser media adapter for Codex's native voice. Account tokens never enter this module. */
export class NativeVoice {
  private readonly controller = new AbortController();
  private pc: RTCPeerConnection | null = null;
  private channel: RTCDataChannel | null = null;
  private stream: MediaStream | null = null;
  private audio: HTMLAudioElement | null = null;
  private handshake: ReturnType<typeof setTimeout> | null = null;
  private disconnected: ReturnType<typeof setTimeout> | null = null;
  private readonly delegations = new Set<string>();
  private muted = false;
  private speaking = false;
  /** What the user said and the model has not handed over yet. */
  private unasked = "";
  /** The pieces of the sentence being said. */
  private heard = "";
  private handedOver = false;
  /** Hand-overs without words, waiting for the caller's sentence to be complete. */
  private wordless: string[] = [];
  private wordlessTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly hooks: {
      connect: (offer: string, signal: AbortSignal) => Promise<string>;
      ready: (microphone: boolean) => void;
      /** The caller reads instead of hearing the model. */
      silent?: boolean;
      listenOnly?: (error: unknown) => void;
      speechStarted?: () => void;
      transcript: (role: "user" | "bot", text: string) => void;
      delegate: (id: string, text: string) => Promise<void>;
      error: (message: string) => void;
    },
  ) {}

  async start() {
    const signal = this.controller.signal;
    this.handshake = setTimeout(() => this.fail(liveVoiceErrorText(undefined)), 45_000);
    try {
      let stream: MediaStream | null = null;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true },
          video: false,
        });
      } catch (error) {
        if (!this.hooks.listenOnly) throw error;
        if (!signal.aborted) this.hooks.listenOnly(error);
      }
      if (signal.aborted) {
        for (const track of stream?.getTracks() ?? []) track.stop();
        return;
      }
      this.stream = stream;
      const pc = new RTCPeerConnection();
      this.pc = pc;
      const audio = new Audio();
      audio.autoplay = true;
      audio.muted = this.hooks.silent === true;
      this.audio = audio;
      pc.ontrack = (event) => {
        audio.srcObject = event.streams[0] ?? new MediaStream([event.track]);
        void audio
          .play()
          .catch(() => this.fail(liveVoiceErrorText({ code: "VOICE_AUDIO_BLOCKED" })));
      };
      pc.onconnectionstatechange = () => {
        if (signal.aborted) return;
        if (this.disconnected) clearTimeout(this.disconnected);
        this.disconnected = null;
        if (pc.connectionState === "failed" || pc.connectionState === "closed")
          this.fail(liveVoiceErrorText(undefined));
        else if (pc.connectionState === "disconnected")
          this.disconnected = setTimeout(() => this.fail(liveVoiceErrorText(undefined)), 10_000);
      };
      if (!stream) pc.addTransceiver("audio", { direction: "recvonly" });
      else
        for (const track of stream.getAudioTracks()) {
          track.enabled = !this.muted;
          pc.addTrack(track, stream);
        }
      const channel = pc.createDataChannel("oai-events");
      this.channel = channel;
      channel.onmessage = (event) => this.receive(event.data);
      channel.onclose = () => {
        if (!signal.aborted) this.fail(liveVoiceErrorText(undefined));
      };
      await pc.setLocalDescription(await pc.createOffer());
      if (signal.aborted) return;
      const offer = pc.localDescription?.sdp;
      if (!offer) throw new Error("Could not prepare the microphone connection.");
      const answer = await this.hooks.connect(offer, signal);
      if (!signal.aborted) await pc.setRemoteDescription({ type: "answer", sdp: answer });
    } catch (error) {
      if (!signal.aborted)
        this.fail(
          liveVoiceErrorText(
            error instanceof Error && error.name === "NotAllowedError"
              ? { code: "VOICE_MIC_REQUIRED" }
              : error,
          ),
        );
    }
  }

  mute(muted: boolean) {
    this.muted = muted;
    for (const track of this.stream?.getAudioTracks() ?? []) track.enabled = !muted;
  }

  reply(id: string, text: string) {
    this.append(text.slice(0, 16_000), id);
  }

  speak(text: string) {
    return this.sendText(text, { type: "session.context.append", channel: "speakable" });
  }

  append(text: string, delegationId?: string, speak = true) {
    const event = delegationId
      ? {
          type: "delegation.context.append",
          delegation_item_id: delegationId,
          channel: speak ? "speakable" : "commentary",
        }
      : { type: "session.context.append" };
    return this.sendText(text, event);
  }

  /** What the model is to know and not to talk about. */
  tell(text: string) {
    return this.sendText(text, { type: "session.context.append", channel: "commentary" });
  }

  private sendText(text: string, event: { type: string; channel?: string }) {
    const channel = this.channel;
    if (channel?.readyState !== "open" || this.controller.signal.aborted) return false;
    const encoder = new TextEncoder();
    let chunk = "";
    let bytes = 0;
    const send = () =>
      channel.send(JSON.stringify({ ...event, content: [{ type: "input_text", text: chunk }] }));
    for (const char of text) {
      const size = encoder.encode(char).byteLength;
      if (bytes + size > 500) {
        send();
        chunk = "";
        bytes = 0;
      }
      chunk += char;
      bytes += size;
    }
    if (chunk) send();
    return true;
  }

  close() {
    if (this.controller.signal.aborted) return;
    this.controller.abort();
    if (this.handshake) clearTimeout(this.handshake);
    if (this.disconnected) clearTimeout(this.disconnected);
    if (this.wordlessTimer) clearTimeout(this.wordlessTimer);
    this.channel?.close();
    this.pc?.close();
    for (const track of this.stream?.getTracks() ?? []) track.stop();
    this.audio?.pause();
    if (this.audio) this.audio.srcObject = null;
    this.delegations.clear();
  }

  private fail(message: string) {
    this.close();
    this.hooks.error(message);
  }

  private receive(raw: unknown) {
    if (this.controller.signal.aborted || typeof raw !== "string" || raw.length > 1_000_000) return;
    let value: unknown;
    try {
      value = JSON.parse(raw);
    } catch {
      return;
    }
    if (!value || typeof value !== "object" || !("type" in value)) return;
    if (value.type === "input_transcript.added" && !this.speaking) {
      this.speaking = true;
      this.unasked = "";
      this.heard = "";
      this.handedOver = false;
      this.hooks.speechStarted?.();
    }
    if (
      value.type === "input_transcript.added" &&
      "item" in value &&
      value.item &&
      typeof value.item === "object" &&
      "text" in value.item &&
      typeof value.item.text === "string"
    ) {
      this.unasked += value.item.text;
      this.heard += value.item.text;
    }
    if (value.type === "session.started") {
      if (this.handshake) clearTimeout(this.handshake);
      this.handshake = null;
      this.hooks.ready(Boolean(this.stream));
    }
    if (
      value.type === "turn.done" &&
      "turn" in value &&
      value.turn &&
      typeof value.turn === "object"
    ) {
      const turn = value.turn;
      const role = "role" in turn ? turn.role : undefined;
      let transcript =
        "transcript" in turn && typeof turn.transcript === "string" ? turn.transcript : "";
      if (role === "user") {
        if (!this.speaking) {
          this.handedOver = false;
          this.unasked = "";
          this.hooks.speechStarted?.();
        }
        this.speaking = false;
        // The service can leave the words out here and only send them piece by piece.
        transcript ||= this.heard;
        this.heard = "";
        this.unasked = this.handedOver ? "" : transcript;
      }
      if (transcript && (role === "user" || role === "assistant"))
        this.hooks.transcript(role === "user" ? "user" : "bot", transcript.slice(0, 16_000));
      if (role === "user") this.releaseWordless();
    }
    if (value.type === "error") this.fail(liveVoiceErrorText(undefined));
    if (
      value.type !== "delegation.created" ||
      !("item" in value) ||
      !value.item ||
      typeof value.item !== "object"
    )
      return;
    const item = value.item;
    if (
      !("type" in item) ||
      item.type !== "delegation" ||
      !("target" in item) ||
      item.target !== "client" ||
      !("id" in item) ||
      typeof item.id !== "string"
    )
      return;
    if (this.delegations.has(item.id)) return;
    if (this.delegations.size >= 100) {
      this.fail(liveVoiceErrorText({ code: "VOICE_TASK_LIMIT" }));
      return;
    }
    const content = "content" in item && Array.isArray(item.content) ? item.content : [];
    const words = content
      .flatMap((part: unknown) =>
        part &&
        typeof part === "object" &&
        "type" in part &&
        part.type === "input_text" &&
        "text" in part &&
        typeof part.text === "string"
          ? [part.text]
          : [],
      )
      .join("")
      .slice(0, 16_000);
    this.delegations.add(item.id);
    if (!words.trim() && this.speaking) {
      this.wordless.push(item.id);
      this.wordlessTimer ??= setTimeout(() => this.releaseWordless(), WORDLESS_WAIT_MS);
      return;
    }
    this.handOver(item.id, words);
  }

  private releaseWordless() {
    if (this.wordlessTimer) clearTimeout(this.wordlessTimer);
    this.wordlessTimer = null;
    for (const id of this.wordless.splice(0)) this.handOver(id, "");
  }

  private handOver(id: string, words: string) {
    // The service can hand work over without repeating the words that asked for it.
    const text = words.trim() ? words : this.unasked.trim();
    this.unasked = "";
    this.handedOver = true;
    if (!text) {
      this.append(
        "The user said nothing new to hand over. Carry on from the conversation.",
        id,
        false,
      );
      return;
    }
    void this.hooks
      .delegate(id, text)
      .catch(() =>
        this.reply(
          id,
          "The request could not reach Pi. Report the connection error; do not claim completion or retry automatically.",
        ),
      );
  }
}
