import type { RealtimeVoiceEvent } from "@rakazo/adapter-kit";
import { ModelAccountError } from "@rakazo/adapter-kit";
import type {
  LiveVoiceCallMessage,
  LiveVoiceClientMessage,
  LiveWorkCode,
} from "@rakazo/contracts/voice-live";
import { abortableDelay, ClientError, deadlineSignal } from "@rakazo/core";
import { bestEffort, getLogger } from "@rakazo/logging";
import type { LiveDriveResult, LiveStep } from "../computers/screens/live-drive.js";
import { instantSteps, mediaRequest, namesMore, spokenParts } from "./live-commands.js";
import type { LiveDriveTurn } from "./live-drive.prompt.js";
import { liveDriveLine, streamedLines } from "./live-drive-lines.js";

const REQUEST_TIMEOUT_MS = 180_000;
const MAX_TURNS = 24;
const MAX_LINES = 12;
const MAX_WORDS = 2_000;
/** After this long without a new word the work is prepared: the model already looks and writes. */
const GUESS_MS = 300;
/** After this much longer the first step runs. A new word before it takes the guess back. */
const SURE_MS = 150;
/** And this much longer when the words so far often go on, as "mở Google" does. */
const MORE_MS = 250;
/** A picture taken as the person began to speak still shows what they talk about. */
const PICTURE_FRESH_MS = 6_000;
/** How long steps wait for someone who began to speak during the work: it may be a correction. */
const HOLD_MS = 3_000;
/** The words of a handed-over request come by themselves; past this they were lost. */
const WORDS_LATE_MS = 1_200;
/** A pause-ended request and the finished sentence it belongs to are at most this far apart. */
const SENTENCE_MS = 20_000;
const MAX_STEPS_PER_TURN = 8;

const STOP_WORDS =
  "(?:(?:dừng|ngừng|thôi|khoan|hủy|huỷ)(?: (?:lại|đi|đã|nhé|nha|em)(?![\\p{L}\\p{N}]))*|stop|cancel|wait)";
const STOP = new RegExp(`^${STOP_WORDS}[.!\\s]*$`, "iu");
const STOP_FIRST = new RegExp(`^${STOP_WORDS}[.,!\\s]+`, "iu");
/** Said along while the work goes on, and no request of its own. */
const ASSENT =
  /^(?:(?:ừ|ừm|ờ|à|ok|oke|okay|được|dạ|vâng|rồi|đúng|tốt|hay|cảm ơn|yes|yeah|yep|good|great|thanks|thank you|em|nhé|nha|đó|đấy|bạn)[\s,.!]*)+$/iu;

export type LiveDriveModelTurn = LiveDriveTurn & {
  image?: LiveDriveResult["image"];
  signal: AbortSignal;
};

interface LiveDriverHost {
  platform?: LiveDriveTurn["platform"];
  drive(
    request: { steps?: LiveStep[]; look?: boolean },
    signal: AbortSignal,
  ): Promise<LiveDriveResult>;
  /** Streams command lines for one look at the screen. */
  plan(turn: LiveDriveModelTurn): AsyncIterable<string>;
  send(message: LiveVoiceCallMessage): void;
  language?: string;
  signal: AbortSignal;
}

type SpokenLine = { speaker: "user" | "bot"; text: string };
type Work = {
  ran: string[];
  turns: number;
  firstMs: number;
  startedAt: number;
  /** When the last word before it was heard. */
  spokenAt: number;
  /** Something was sent to the screen, so it can no longer be taken back. */
  began: boolean;
  /** Steps known without a model: the next request follows them instead of replacing them. */
  known: boolean;
  done: Promise<void>;
};
type Outcome = { say?: string; code?: LiveWorkCode };

/**
 * Does what a person says on their whole screen. A request that means one fixed thing runs at
 * once; for the rest a model looks at the screen and its lines run while it is still writing.
 */
export class LiveDriver {
  private running: AbortController | undefined;
  private work: Work | undefined;
  private partial = "";
  private wordAt = 0;
  private request = "";
  private readonly conversation: SpokenLine[] = [];
  private pause: ReturnType<typeof setTimeout> | undefined;
  /** What a pause already set going from a sentence that is still being heard. */
  private early: { words: string; at: number } | undefined;
  private heardAt = Number.NEGATIVE_INFINITY;
  private holdUntil = 0;
  private picture: { result: Promise<LiveDriveResult | undefined>; at: number } | undefined;

  constructor(private readonly host: LiveDriverHost) {
    host.signal.addEventListener("abort", () => clearTimeout(this.pause), { once: true });
  }

  /** Takes what the person's own app sends; true when nothing else has to look at it. */
  takeMessage(message: LiveVoiceClientMessage): boolean {
    switch (message.type) {
      case "speech_started":
        this.speaking();
        return true;
      case "heard":
        if (typeof message.text === "string") this.say(message.text);
        return true;
      case "hearing":
        if (typeof message.text === "string") this.hearing(message.text);
        return true;
      case "text":
        if (typeof message.text !== "string" || !message.text.trim()) return true;
        this.host.send({ type: "text_accepted", text: message.text });
        this.say(message.text);
        return true;
      case "screen_request":
        if (typeof message.id === "string")
          this.host.send({ type: "screen_result", id: message.id, text: "The backend has it." });
        if (typeof message.text === "string") this.handedOver(message.text);
        return true;
      default:
        return message.type !== "audio";
    }
  }

  /** Takes what the voice service reports. It only listens here, so its own words are dropped. */
  takeEvent(event: RealtimeVoiceEvent, answer: (callId: string, text: string) => void): boolean {
    switch (event.type) {
      case "speech_started":
      case "party_speaking":
        this.speaking();
        return true;
      case "transcript":
        if (event.speaker !== "party") return true;
        // The person's app shows it, and ends the session when it says so.
        this.host.send({ type: "transcript", speaker: "user", text: event.text });
        this.say(event.turnText ?? event.text);
        return true;
      case "tool_call":
        answer(event.callId, "The backend is already doing what the user said. Stay silent.");
        return true;
      default:
        return event.type !== "closed";
    }
  }

  /** The person began to speak: steps wait for it, or the first picture is already on its way. */
  speaking(): void {
    if (this.running) {
      this.holdUntil = Date.now() + HOLD_MS;
      return;
    }
    if (this.picture && Date.now() - this.picture.at < 1_500) return;
    this.picture = {
      at: Date.now(),
      result: bestEffort("live-drive.look", this.host.drive({ look: true }, this.host.signal)),
    };
  }

  /** The words so far. Work begins on them while the person is still speaking. */
  hearing(text: string): void {
    const words = clean(text);
    if (!words || words === this.partial) return;
    this.partial = words;
    this.wordAt = Date.now();
    clearTimeout(this.pause);
    if (STOP.test(words)) {
      this.take(words, false);
      return;
    }
    this.takeBack();
    this.speaking();
    // "Mở Chrome rồi vào…": what comes before "rồi" is complete and need not wait for the rest.
    const said = spokenParts(words);
    const ready = said && this.unsaid(said);
    if (said && ready && instantSteps(ready, this.host.platform)) this.take(said, false, true);
    this.pause = setTimeout(() => this.take(words, false), GUESS_MS);
  }

  say(text: string): void {
    if (!this.partial) this.wordAt = Date.now();
    this.partial = "";
    this.take(clean(text), true);
  }

  /** Drops work begun on half a sentence, as long as nothing of it reached the screen. */
  private takeBack(): boolean {
    if (!this.running || !this.early || this.work?.began) return false;
    this.running.abort();
    this.running = undefined;
    this.early = undefined;
    return true;
  }

  /** What a sentence says beyond the words that already set work going. */
  private unsaid(sentence: string): string {
    const { early } = this;
    if (!early || Date.now() - early.at >= SENTENCE_MS || STOP.test(sentence)) return sentence;
    return STOP.test(early.words)
      ? sentence.replace(STOP_FIRST, "")
      : wordsAfter(sentence, early.words);
  }

  /** Words the voice handed over, in case its own transcript of them never comes. */
  private handedOver(text: string): void {
    const words = clean(text);
    const at = Date.now();
    setTimeout(() => {
      const heard = this.heardAt > at - SENTENCE_MS / 4;
      if (words && !heard && !this.host.signal.aborted) this.say(words);
    }, WORDS_LATE_MS);
  }

  private take(sentence: string, finished: boolean, sure = finished): void {
    clearTimeout(this.pause);
    this.holdUntil = 0;
    if (!sentence) return;
    // The finished words can correct what was heard of them, and nothing was done with those yet.
    if (finished && this.early && plainWord(this.early.words) !== plainWord(sentence))
      this.takeBack();
    // The sentence goes on after what a pause already set going: only the rest is new.
    const words = this.unsaid(sentence);
    this.heardAt = Date.now();
    this.early = finished ? undefined : { words: sentence, at: Date.now() };
    if (!words) return;
    if (STOP.test(words)) {
      this.stop("SCREEN_WORK_STOPPED");
      return;
    }
    if (this.running && ASSENT.test(words)) return;
    if (!sure) this.holdUntil = Date.now() + SURE_MS + (namesMore(words) ? MORE_MS : 0);
    // Steps known without a model are finished first. Anything else said during the work corrects
    // it or comes on top of it.
    const before = this.running && this.work?.known ? this.running : undefined;
    if (this.running && !before) {
      this.remember("user", this.request);
      this.running.abort();
    }
    void this.start(words, before && { stop: before, done: this.work!.done });
  }

  private stop(code: LiveWorkCode): void {
    if (!this.running) return;
    this.running.abort();
    this.running = undefined;
    this.host.send({ type: "phase", phase: "listening" });
    this.host.send({ type: "screen_result", text: "", code });
  }

  private remember(speaker: SpokenLine["speaker"], text: string): void {
    this.conversation.push({ speaker, text });
    if (this.conversation.length > MAX_LINES) this.conversation.shift();
  }

  private async start(
    request: string,
    before?: { stop: AbortController; done: Promise<void> },
  ): Promise<void> {
    const controller = new AbortController();
    if (before)
      controller.signal.addEventListener("abort", () => before.stop.abort(), { once: true });
    this.running = controller;
    this.request = request;
    const signal = deadlineSignal(
      REQUEST_TIMEOUT_MS,
      AbortSignal.any([controller.signal, this.host.signal]),
    );
    const startedAt = performance.now();
    this.host.send({ type: "phase", phase: "thinking" });
    const media = mediaRequest(request);
    const steps = media?.steps ?? instantSteps(request, this.host.platform);
    const work: Work = {
      ran: [],
      turns: 0,
      firstMs: 0,
      startedAt,
      spokenAt: this.wordAt,
      began: false,
      known: !!steps && !media,
      done: Promise.resolve(),
    };
    this.work = work;
    work.done = (async () => {
      await before?.done;
      await this.carryOut(request, work, steps, media, controller, signal);
    })();
    await work.done;
  }

  private async carryOut(
    request: string,
    work: Work,
    steps: LiveStep[] | undefined,
    media: ReturnType<typeof mediaRequest>,
    controller: AbortController,
    signal: AbortSignal,
  ): Promise<void> {
    const { startedAt } = work;
    let outcome: Outcome;
    let instant = false;
    try {
      const ran = !!steps && (await this.instant(steps, work, signal));
      instant = ran && !media;
      outcome = instant
        ? {}
        : await this.plan((ran && media?.next) || request, work, signal, Boolean(media));
    } catch (error) {
      if (controller.signal.aborted || this.host.signal.aborted) return;
      outcome = {
        code: signal.aborted
          ? "SCREEN_WORK_TIMEOUT"
          : error instanceof ClientError || error instanceof ModelAccountError
            ? "SCREEN_WORK_MODEL"
            : "SCREEN_WORK_FAILED",
      };
      getLogger().warn("live_drive.failed", {
        kind: error instanceof Error ? error.name : "unknown",
      });
    }
    if (controller.signal.aborted || this.host.signal.aborted) return;
    const last = this.running === controller;
    if (last) this.running = undefined;
    getLogger().info("live_drive.request", {
      instant,
      outcome: outcome.code ?? "done",
      turns: work.turns,
      steps: work.ran.length,
      firstStepMs: Math.round(work.firstMs),
      elapsedMs: Math.round(performance.now() - startedAt),
    });
    this.remember("user", request);
    if (outcome.say) this.remember("bot", outcome.say);
    if (last) this.host.send({ type: "phase", phase: "listening" });
    if (outcome.say) this.host.send({ type: "transcript", speaker: "bot", text: outcome.say });
    if (outcome.code) this.host.send({ type: "screen_result", text: "", code: outcome.code });
  }

  /** True when every step ran; otherwise the model takes over from what did. */
  private async instant(steps: LiveStep[], work: Work, signal: AbortSignal): Promise<boolean> {
    await this.clear(signal);
    this.picture = undefined;
    work.began = true;
    const { completed, error } = await this.host.drive({ steps }, signal);
    if (completed) this.acted(work);
    for (const step of steps.slice(0, completed)) work.ran.push(describe(step));
    const missed = error && steps[completed];
    if (missed) work.ran.push(`${describe(missed)} did not work: ${REASONS[error]}`);
    return !error;
  }

  private async plan(
    request: string,
    work: Work,
    signal: AbortSignal,
    needsPlayback: boolean,
  ): Promise<Outcome> {
    const { ran } = work;
    const said: string[] = [];
    let idle = 0;
    let excused = false;
    /** Whether the last thing tried on the screen worked. */
    let acted = ran.length > 0 && !ran.at(-1)?.includes(" did not work: ");
    let view = await this.look(ran.length > 0, signal);
    let activated = false;
    while (work.turns < MAX_TURNS) {
      work.turns += 1;
      const turn = new AbortController();
      const turnSignal = AbortSignal.any([turn.signal, signal]);
      const before = ran.length;
      let ended: "done" | "ask" | undefined;
      let looks = false;
      try {
        const lines = streamedLines(
          this.host.plan({
            request,
            conversation: [...this.conversation],
            ran: ran.slice(-30),
            app: view.app,
            title: view.title,
            image: view.image,
            language: this.host.language,
            platform: this.host.platform,
            signal: turnSignal,
          }),
        );
        /** How many lines of this turn ran; the pieces of one long text count as one. */
        let count = 0;
        let typing = "";
        for await (const { text: written, more } of lines) {
          signal.throwIfAborted();
          const line = liveDriveLine(written, this.host.platform);
          if (!line) continue;
          // What follows a line that cannot run was meant for what it would have done.
          if ("invalid" in line) {
            ran.push(`${line.invalid} did not work: that is no valid line`);
            break;
          }
          if ("step" in line) {
            await this.clear(signal);
            work.began = true;
            const { completed, error } = await this.host.drive({ steps: [line.step] }, signal);
            let { step } = line;
            if (
              needsPlayback &&
              completed === 1 &&
              !error &&
              ((step.kind === "click" && step.button !== "right") ||
                step.kind === "clickName" ||
                (step.kind === "press" && step.keys === "enter"))
            )
              activated = true;
            if (error) acted = false;
            else if (line.step.kind !== "wait") {
              acted = true;
              this.acted(work);
            }
            if (typing && step.kind === "type") {
              ran.pop();
              step = { ...step, text: typing + step.text };
            } else count += 1;
            typing = more && step.kind === "type" ? step.text : "";
            ran.push(error ? `${describe(step)} did not work: ${REASONS[error]}` : describe(step));
            // The lines after it were written for a screen that did not come about.
            if (error || (count >= MAX_STEPS_PER_TURN && !more)) break;
            continue;
          }
          if (line.kind === "look") {
            looks = true;
            break;
          }
          if (line.kind === "done") {
            ended = "done";
            break;
          }
          said.push(line.text);
          if (line.kind === "ask") {
            ended = "ask";
            break;
          }
          if (!needsPlayback)
            this.host.send({ type: "transcript", speaker: "bot", text: said.join("\n") });
        }
      } finally {
        turn.abort();
      }
      if (needsPlayback && (ended === "done" || (said.length && ran.length === before && !looks))) {
        if (activated) return said.length ? { say: said.join("\n") } : {};
        view = await this.look(true, signal);
        if (excused) return { code: "SCREEN_WORK_FAILED" };
        excused = true;
        said.length = 0;
        ran.push("the playback result has not opened");
        continue;
      }
      // Giving up before the first try is no answer to a request.
      if (ended === "done" && !acted && !said.length) {
        if (excused) return { code: "SCREEN_WORK_FAILED" };
        excused = true;
        ran.push("the request is still to be done; if it cannot be, say why");
        view = await this.look(true, signal);
        continue;
      }
      if (ended) return said.length ? { say: said.join("\n") } : {};
      // An answer without anything left to do is the end, whether or not it says so.
      if (said.length && ran.length === before && !looks) return { say: said.join("\n") };
      idle = ran.length === before ? idle + 1 : 0;
      const last = ran.slice(-3);
      if (idle >= 2 || (last.length === 3 && new Set(last).size === 1))
        return {
          ...(!needsPlayback && said.length ? { say: said.join("\n") } : {}),
          code: "SCREEN_WORK_FAILED",
        };
      view = await this.look(true, signal);
    }
    return { code: "SCREEN_WORK_TIMEOUT" };
  }

  private async look(changed: boolean, signal: AbortSignal): Promise<LiveDriveResult> {
    const { picture } = this;
    this.picture = undefined;
    const early =
      !changed && picture && Date.now() - picture.at < PICTURE_FRESH_MS
        ? await picture.result
        : undefined;
    signal.throwIfAborted();
    if (early?.image) return early;
    // Nobody can aim without a picture, so a failed one is taken once more.
    const first = await this.host.drive({ look: true }, signal);
    const view = first.image ? first : await this.host.drive({ look: true }, signal);
    if (!view.image) throw new Error("No picture of the screen.");
    return view;
  }

  /** Tells the person how long the first step took after their last word. */
  private acted(work: Work): void {
    if (work.firstMs) return;
    work.firstMs = performance.now() - work.startedAt;
    this.host.send({ type: "screen_timing", ms: Math.max(0, Date.now() - work.spokenAt) });
  }

  /** Waits while the person says something that may change what is to be done. */
  private async clear(signal: AbortSignal): Promise<void> {
    while (Date.now() < this.holdUntil && !signal.aborted) await abortableDelay(25, signal);
    signal.throwIfAborted();
  }
}

const REASONS = {
  not_found: "nothing with that name was found",
  password: "the keyboard is in a password field, which only the person may fill",
  blocked: "the system blocks input to that window",
  failed: "it could not be done",
} as const;

function describe(step: LiveStep): string {
  const { kind, ...values } = step;
  return [kind, ...Object.values(values).map((value) => JSON.stringify(value))].join(" ");
}

function clean(text: string): string {
  return text.trim().slice(0, MAX_WORDS);
}

function plainWord(word: string): string {
  return word.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
}

/** What a sentence says after its beginning, or all of it when it begins otherwise. */
function wordsAfter(sentence: string, beginning: string): string {
  const words = sentence.split(/\s+/);
  const first = beginning.split(/\s+/);
  const equal = first.filter((word, at) => plainWord(word) === plainWord(words[at] ?? "")).length;
  // A finished transcript can correct a word or two of what was heard before it.
  if (words.length < first.length || equal < Math.ceil(first.length * 0.7)) return sentence;
  return words
    .slice(first.length)
    .join(" ")
    .replace(/^(?:(?:rồi|và|xong|sau đó|and|then)\s+)+/iu, "")
    .trim();
}
