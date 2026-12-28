import type { LiveVoiceClientMessage, LiveVoiceServerMessage } from "@rakazo/contracts/voice-live";
import { ClientError, deadlineSignal, withAbort } from "@rakazo/core";
import { getLogger } from "@rakazo/logging";
import type { liveScreenSession } from "./live-screen.js";
import {
  LIVE_SCREEN_WORK_REPLIES,
  LIVE_VOICE_DELEGATION_REPLIES,
  SCREEN_REPLIES,
} from "./live-voice.prompt.js";

const WORK_TIMEOUT_MS = 180_000;
const MAX_WORDS = 2_000;
const MAX_REQUESTS = 100;
const MAX_LINES = 12;
/** Stops the work under way at once, without waiting for the voice to hand it over. */
const STOP =
  /^(?:(?:dừng|ngừng|thôi|khoan|hủy|huỷ)(?: (?:lại|đi|đã|nhé|nha|em))*|stop|cancel|wait)[.!\s]*$/iu;

type SpokenLine = { speaker: "user" | "bot"; text: string };

/** One request of the caller, for a model that can use the screen. */
export interface ScreenWork {
  request: string;
  conversation: SpokenLine[];
  /** What the window shows as the work begins. */
  view: string;
  tool(args: Record<string, unknown>): Promise<string>;
  signal: AbortSignal;
}

interface LiveScreenWorkHost {
  screen: Pick<ReturnType<typeof liveScreenSession>, "tool" | "transcript">;
  /** Starts a new turn of the caller on the screen session. */
  begin(): void;
  /** Does the request and returns what to tell the caller. */
  work(work: ScreenWork): Promise<string>;
  send(message: LiveVoiceServerMessage): void;
  signal: AbortSignal;
}

/**
 * Live control on an account voice. That voice takes no tools: it hands over the caller's own
 * words, and a model that can use the screen does what they ask, one request at a time.
 */
export class LiveScreenWork {
  private running: AbortController | undefined;
  private readonly taken = new Set<string>();
  private readonly conversation: SpokenLine[] = [];
  private begun = false;
  /** Whether the words of the current turn arrived. Only they can allow a step by themselves. */
  private worded = false;
  /** The caller spoke while a request was being done, so the next one needs a turn of its own. */
  private spokeSince = false;
  private unclaimed = "";

  constructor(private readonly host: LiveScreenWorkHost) {}

  take(message: LiveVoiceClientMessage): void {
    switch (message.type) {
      case "speech_started":
        // Work goes on while they speak: a "good" or a cough is no new request.
        if (this.running) this.spokeSince = true;
        else this.begin();
        return;
      case "heard": {
        const text = words(message.text);
        if (!text) return;
        this.remember("user", text);
        if (STOP.test(text)) this.stop(LIVE_SCREEN_WORK_REPLIES.stopped);
        if (this.spokeSince || (this.running && this.worded)) this.unclaimed = text;
        else this.claim(text);
        return;
      }
      case "said": {
        const text = words(message.text);
        if (text) this.remember("bot", text);
        return;
      }
      case "screen_request": {
        const { id } = message;
        if (typeof id !== "string" || !id || id.length > 256) return;
        if (this.taken.has(id) || this.taken.size >= MAX_REQUESTS) return;
        this.taken.add(id);
        const text = words(message.text);
        if (!text) {
          this.answer(id, LIVE_VOICE_DELEGATION_REPLIES.nothingToHandOver, false);
        } else if (STOP.test(text)) {
          this.stop(LIVE_SCREEN_WORK_REPLIES.stopped);
          this.answer(id, LIVE_SCREEN_WORK_REPLIES.stopped, true);
        } else if (this.running && !this.spokeSince) {
          this.answer(id, LIVE_VOICE_DELEGATION_REPLIES.alreadyWorking, false);
        } else void this.start(text, id);
        return;
      }
    }
  }

  /** A typed request needs no voice to hand it over. */
  typed(text: string): void {
    this.remember("user", text);
    this.spokeSince = true;
    this.unclaimed = text;
    void this.start(text);
  }

  private begin(): void {
    this.begun = true;
    this.worded = false;
    this.spokeSince = false;
    this.unclaimed = "";
    this.host.begin();
  }

  private claim(text: string): void {
    this.worded = true;
    this.host.screen.transcript(text);
  }

  private remember(speaker: SpokenLine["speaker"], text: string): void {
    this.conversation.push({ speaker, text });
    if (this.conversation.length > MAX_LINES) this.conversation.shift();
  }

  private answer(id: string | undefined, text: string, speak: boolean): void {
    this.host.send({ type: "screen_result", ...(id ? { id } : {}), text, speak });
  }

  private stop(reason: string): void {
    this.running?.abort(reason);
    this.running = undefined;
  }

  private async start(request: string, id?: string): Promise<void> {
    this.stop(LIVE_SCREEN_WORK_REPLIES.replaced);
    if (this.spokeSince || !this.begun) {
      const said = this.unclaimed;
      this.begin();
      if (said) this.claim(said);
    }
    const controller = new AbortController();
    this.running = controller;
    const signal = deadlineSignal(
      WORK_TIMEOUT_MS,
      AbortSignal.any([controller.signal, this.host.signal]),
    );
    const startedAt = performance.now();
    this.host.send({ type: "phase", phase: "thinking" });
    let steps = 0;
    let outcome: "done" | "timeout" | "failed" = "done";
    let result: string;
    try {
      const tool = async (args: Record<string, unknown>) => {
        signal.throwIfAborted();
        steps += 1;
        return (await this.host.screen.tool(args, true, signal)) ?? SCREEN_REPLIES.stale;
      };
      const view = await tool({ kind: "observe" });
      const conversation = [...this.conversation];
      const work = this.host.work({ request, conversation, view, tool, signal });
      result = await withAbort(work, signal);
    } catch (error) {
      if (controller.signal.aborted || this.host.signal.aborted) {
        if (!this.host.signal.aborted) {
          this.answer(id, String(controller.signal.reason), false);
          if (!this.running) this.host.send({ type: "phase", phase: "listening" });
        }
        return;
      }
      outcome = signal.aborted ? "timeout" : "failed";
      result = signal.aborted
        ? LIVE_SCREEN_WORK_REPLIES.tooLong
        : error instanceof ClientError
          ? error.message
          : LIVE_SCREEN_WORK_REPLIES.failed;
    }
    this.running = undefined;
    getLogger().info("live_screen.work", {
      outcome,
      steps,
      elapsedMs: Math.round(performance.now() - startedAt),
    });
    this.host.send({ type: "phase", phase: "listening" });
    // Shown too, in case the voice stays quiet about it.
    if (outcome === "done") this.host.send({ type: "transcript", speaker: "bot", text: result });
    this.answer(id, result, true);
  }
}

function words(text: unknown): string {
  return typeof text === "string" ? text.trim().slice(0, MAX_WORDS) : "";
}
