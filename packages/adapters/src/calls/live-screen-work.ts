import { ModelAccountError } from "@rakazo/adapter-kit";
import type {
  LiveVoiceCallMessage,
  LiveVoiceClientMessage,
  LiveWorkCode,
} from "@rakazo/contracts/voice-live";
import { ClientError, deadlineSignal, withAbort } from "@rakazo/core";
import { getLogger } from "@rakazo/logging";
import { controlRows } from "../computers/screens/control-rows.js";
import type { liveScreenSession } from "./live-screen.js";
import { appToOpen, requestedControl } from "./live-screen-controls.js";
import {
  LIVE_SCREEN_WORK_REPLIES,
  LIVE_VOICE_DELEGATION_REPLIES,
  SCREEN_REPLIES,
} from "./live-voice.prompt.js";
import { parseJsonObject } from "./live-voice-upgrade.js";

const WORK_TIMEOUT_MS = 180_000;
const MAX_WORDS = 2_000;
const MAX_REQUESTS = 100;
const MAX_LINES = 12;
/** Stops the work under way at once, without waiting for the voice to hand it over. */
const STOP =
  /^(?:(?:dừng|ngừng|thôi|khoan|hủy|huỷ)(?: (?:lại|đi|đã|nhé|nha|em))*|stop|cancel|wait)[.!\s]*$/iu;
/** Said along while the work goes on, and no request of its own. */
const ASSENT =
  /^(?:(?:ừ|ừm|ờ|à|ok|oke|okay|được|dạ|vâng|rồi|đúng|tốt|hay|cảm ơn|yes|yeah|yep|good|great|thanks|thank you|em|nhé|nha|đó|đấy|bạn)[\s,.!]*)+$/iu;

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
  /** Does the request and returns what to show the caller. */
  work(work: ScreenWork): Promise<string>;
  send(message: LiveVoiceCallMessage): void;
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
  /** One turn's words allow the steps of one request, never those of a later one. */
  private used = false;

  constructor(private readonly host: LiveScreenWorkHost) {}

  take(message: LiveVoiceClientMessage): void {
    switch (message.type) {
      case "speech_started":
        // Work goes on while they speak: a "good" or a cough is no new request.
        if (this.running) {
          this.spokeSince = true;
          this.unclaimed = "";
        } else this.begin();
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
      case "screen_request": {
        const { id } = message;
        if (typeof id !== "string" || !id || id.length > 256) return;
        if (this.taken.has(id) || this.taken.size >= MAX_REQUESTS) return;
        this.taken.add(id);
        const text = words(message.text);
        if (!text) {
          this.answer(id, LIVE_VOICE_DELEGATION_REPLIES.nothingToHandOver);
        } else if (STOP.test(text)) {
          // What was stopped answers for itself.
          this.stop(LIVE_SCREEN_WORK_REPLIES.stopped);
          this.answer(id, LIVE_SCREEN_WORK_REPLIES.nothingRunning);
        } else if (this.running && (!this.spokeSince || ASSENT.test(text))) {
          this.answer(id, LIVE_SCREEN_WORK_REPLIES.underWay);
        } else void this.start(text, id);
        return;
      }
    }
  }

  /** A typed request needs no voice to hand it over. */
  typed(text: string): void {
    this.remember("user", text);
    if (STOP.test(text)) {
      this.stop(LIVE_SCREEN_WORK_REPLIES.stopped);
      return;
    }
    this.spokeSince = true;
    this.unclaimed = text;
    void this.start(text);
  }

  private begin(): void {
    this.begun = true;
    this.worded = false;
    this.spokeSince = false;
    this.unclaimed = "";
    this.used = false;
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

  /** The voice only takes this in; the person reads it on screen. */
  private answer(id: string | undefined, text: string, code?: LiveWorkCode): void {
    if (!id && !code) return;
    this.host.send({
      type: "screen_result",
      ...(id ? { id } : {}),
      text,
      ...(code ? { code } : {}),
    });
  }

  private stop(reason: string): void {
    this.running?.abort(reason);
    this.running = undefined;
  }

  private async start(request: string, id?: string): Promise<void> {
    this.stop(LIVE_SCREEN_WORK_REPLIES.replaced);
    if (this.spokeSince || this.used || !this.begun) {
      const said = this.unclaimed;
      this.begin();
      if (said) this.claim(said);
    }
    this.used = true;
    const controller = new AbortController();
    this.running = controller;
    const signal = deadlineSignal(
      WORK_TIMEOUT_MS,
      AbortSignal.any([controller.signal, this.host.signal]),
    );
    const startedAt = performance.now();
    this.host.send({ type: "phase", phase: "thinking" });
    let steps = 0;
    /** The caller said no to a step, or let it wait too long: nothing more is done. */
    let declined = false;
    let code: LiveWorkCode | undefined;
    let quick = false;
    let result: string;
    try {
      const tool = async (args: Record<string, unknown>) => {
        signal.throwIfAborted();
        if (declined) return SCREEN_REPLIES.declined;
        steps += 1;
        const reply = (await this.host.screen.tool(args, true, signal)) ?? SCREEN_REPLIES.stale;
        declined = reply === SCREEN_REPLIES.declined;
        return reply;
      };
      const first = await simpleStep(request, tool);
      if ("done" in first) {
        quick = true;
        result = first.done;
        if (declined) code = "SCREEN_WORK_DECLINED";
      } else {
        const conversation = [...this.conversation];
        const work = this.host.work({ request, conversation, view: first.view, tool, signal });
        result = await withAbort(work, signal);
      }
    } catch (error) {
      if (controller.signal.aborted || this.host.signal.aborted) {
        if (!this.host.signal.aborted) {
          const reason = String(controller.signal.reason);
          const stopped = reason === LIVE_SCREEN_WORK_REPLIES.stopped;
          this.answer(id, reason, stopped ? "SCREEN_WORK_STOPPED" : undefined);
          if (!this.running) this.host.send({ type: "phase", phase: "listening" });
        }
        return;
      }
      if (signal.aborted) {
        code = "SCREEN_WORK_TIMEOUT";
        result = LIVE_SCREEN_WORK_REPLIES.tooLong;
      } else if (error instanceof ClientError || error instanceof ModelAccountError) {
        code = "SCREEN_WORK_MODEL";
        result = LIVE_SCREEN_WORK_REPLIES.modelRefused(error.message);
      } else {
        code = "SCREEN_WORK_FAILED";
        result = LIVE_SCREEN_WORK_REPLIES.failed;
      }
    }
    this.running = undefined;
    getLogger().info("live_screen.work", {
      outcome: code ?? "done",
      quick,
      steps,
      elapsedMs: Math.round(performance.now() - startedAt),
    });
    this.host.send({ type: "phase", phase: "listening" });
    this.remember("bot", result);
    // An opened app or a clicked button shows by itself.
    if (!code && !quick) this.host.send({ type: "transcript", speaker: "bot", text: result });
    this.answer(id, result, code);
  }
}

/** Opens the named app or clicks the named control without asking a model; else reads the window. */
async function simpleStep(
  request: string,
  tool: ScreenWork["tool"],
): Promise<{ done: string } | { view: string }> {
  const app = appToOpen(request);
  if (app) {
    const opened = await tool({ kind: "switch", app, intent: "navigate", revision: 0 });
    if (opened === SCREEN_REPLIES.declined) return { done: opened };
    if (parseView(opened)) return { done: LIVE_SCREEN_WORK_REPLIES.opened(app) };
  }
  const view = await tool({ kind: "observe" });
  const seen = parseView(view);
  if (!seen) return { view };
  const spoken = request
    .trim()
    .replace(/[.!?]+$/, "")
    .toLowerCase();
  const control = requestedControl(spoken, controlRows(seen.tree));
  if (!control?.label) return { view };
  const { element, label } = control;
  const clicked = await tool({
    kind: "click",
    element,
    intent: "navigate",
    revision: seen.revision,
  });
  if (clicked === SCREEN_REPLIES.declined) return { done: clicked };
  const { completed, error } = parseJsonObject(clicked) ?? {};
  // A step that went differently is for the model to look at.
  return completed === 1 && !error
    ? { done: LIVE_SCREEN_WORK_REPLIES.clicked(label) }
    : { view: clicked };
}

function parseView(text: string): { revision: number; tree: string } | undefined {
  const { revision, tree, treeComplete } = parseJsonObject(text) ?? {};
  return typeof revision === "number" && typeof tree === "string" && treeComplete === true
    ? { revision, tree }
    : undefined;
}

function words(text: unknown): string {
  return typeof text === "string" ? text.trim().slice(0, MAX_WORDS) : "";
}
