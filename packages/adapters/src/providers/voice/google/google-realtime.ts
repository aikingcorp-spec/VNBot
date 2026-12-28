import type {
  AdapterContext,
  RealtimeAudioFormat,
  RealtimeVoiceEvent,
  RealtimeVoiceSession,
  RealtimeVoiceSessionRequest,
} from "@rakazo/adapter-kit";
import { getLogger } from "@rakazo/logging";
import { openRealtimeSocket } from "../../../voice/realtime-ws.js";
import { pcm16ToUlaw, resamplePcm16, ulawToPcm16 } from "./google-audio.js";
import { DUPLEX_MODEL, openGoogleDuplex } from "./google-duplex.js";
import { googleLiveMeter } from "./realtime-usage.js";

export const GOOGLE_REALTIME_MODEL = "models/gemini-2.5-flash-native-audio-preview-12-2025";
const REALTIME_URL =
  "wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent";
const DEFAULT_VOICE = "Aoede";
const GEMINI_INPUT_RATE = 16_000;
const GEMINI_OUTPUT_RATE = 24_000;
// Current Live models ignore deprecated mediaChunks and need the dedicated audio field.
const DEDICATED_AUDIO_MODELS = new Set(["models/gemini-4-live", "models/gemini-3.8-live"]);

interface GeminiLiveServerMessage {
  usageMetadata?: unknown;
  setupComplete?: Record<string, unknown>;
  serverContent?: {
    interrupted?: boolean;
    turnComplete?: boolean;
    generationComplete?: boolean;
    inputTranscription?: { text?: string };
    outputTranscription?: { text?: string };
    modelTurn?: {
      parts?: {
        inlineData?: { mimeType?: string; data?: string };
        text?: string;
      }[];
    };
  };
  toolCallCancellation?: { ids?: string[] };
  toolCall?: {
    functionCalls?: {
      id?: string;
      name?: string;
      args?: Record<string, unknown>;
    }[];
  };
  error?: { code?: number; message?: string; status?: string };
}

function encodeInboundForGemini(payload: string, format: RealtimeAudioFormat): string {
  const bytes = Buffer.from(payload, "base64");
  const pcm16k =
    format === "pcm16_24k"
      ? resamplePcm16(bytes, GEMINI_OUTPUT_RATE, GEMINI_INPUT_RATE)
      : resamplePcm16(ulawToPcm16(bytes), 8_000, GEMINI_INPUT_RATE);
  return Buffer.from(pcm16k.buffer, pcm16k.byteOffset, pcm16k.byteLength).toString("base64");
}

function encodeOutboundFromGemini(payload: string, format: RealtimeAudioFormat): string {
  if (format === "pcm16_24k") return payload;
  const bytes = Buffer.from(payload, "base64");
  const ulaw = pcm16ToUlaw(resamplePcm16(bytes, GEMINI_OUTPUT_RATE, 8_000));
  return Buffer.from(ulaw.buffer, ulaw.byteOffset, ulaw.byteLength).toString("base64");
}

function normalizeModelName(model: string): string {
  return model.startsWith("models/") ? model : `models/${model}`;
}

/** Opens a Google Gemini Live (`BidiGenerateContent`) bidirectional audio session. */
export function openGoogleRealtimeSession(
  request: RealtimeVoiceSessionRequest,
  context: AdapterContext,
  /** Tests point this at a local server. */
  options: { url?: string } = {},
): Promise<RealtimeVoiceSession> {
  // The screen turn tracker relies on BidiGenerateContent function calls and
  // cancellations. Keep the same connection but use its native audio model.
  const screen = request.tools.some((tool) => tool.name === "screen");
  const model = screen
    ? GOOGLE_REALTIME_MODEL
    : normalizeModelName(request.model || GOOGLE_REALTIME_MODEL);
  if (model === `models/${DUPLEX_MODEL}`) {
    return openGoogleDuplex(
      request,
      context,
      options.url,
      (audio) => encodeInboundForGemini(audio, request.audioFormat ?? "pcmu_8k"),
      (audio) => encodeOutboundFromGemini(audio, request.audioFormat ?? "pcmu_8k"),
    );
  }
  const meter =
    model === GOOGLE_REALTIME_MODEL || DEDICATED_AUDIO_MODELS.has(model)
      ? googleLiveMeter(screen ? model : request.model || model)
      : undefined;
  const url = new URL(options.url ?? REALTIME_URL);
  const format: RealtimeAudioFormat = request.audioFormat ?? "pcmu_8k";
  const log = getLogger();
  const voiceName = request.voiceId?.trim() || DEFAULT_VOICE;
  const calls = new Map<string, { name: string; controller?: AbortController }>();
  let partyTranscript = "";
  let awaitingCorrection = false;
  // Gemini can answer the history turn itself. Microphone frames alone can be silence.
  let awaitingCaller = !!request.initialHistory;
  let agentTranscript = "";
  let turn = 0;

  const emit = (event: RealtimeVoiceEvent) => request.onEvent(event);
  // Input transcription has no order relative to anything else, so a step can arrive before the
  // words that asked for it. A screen turn therefore starts with whichever comes first and lasts
  // until Gemini has finished answering, including the results of its own steps.
  let turnOpen = false;
  let turnWords = "";
  let called = false;
  let awaitingReply = false;
  /** The turn ended without its words, so the next ones are late rather than a new request. */
  let wordsOwed = false;
  /** Screen contents to send with the next typed request; on their own they cut Gemini off. */
  let heldView = "";
  const startTurn = () => {
    if (!screen || turnOpen) return;
    turnOpen = true;
    turnWords = "";
    called = false;
    emit({ type: "speech_started" });
  };
  const flushTranscript = (speaker: "party" | "agent") => {
    const text = (speaker === "party" ? partyTranscript : agentTranscript).trim();
    if (speaker === "party") partyTranscript = "";
    else agentTranscript = "";
    if (text)
      emit({
        type: "transcript",
        speaker,
        text,
        ...(speaker === "agent"
          ? { itemId: String(turn) }
          : turnOpen
            ? { currentFinal: true, turnText: turnWords.trim() }
            : {}),
      });
  };

  return openRealtimeSocket<RealtimeVoiceSession>(
    {
      providerName: "Google Gemini",
      url,
      headers: { "x-goog-api-key": request.apiKey },
      signal: request.signal,
      acceptBinaryJson: true,
      onOpen: (handle) => {
        const setup: Record<string, unknown> = {
          model,
          ...(request.initialHistory
            ? { historyConfig: { initialHistoryInClientContent: true } }
            : {}),
          realtimeInputConfig: { automaticActivityDetection: { silenceDurationMs: 350 } },
          generationConfig: {
            responseModalities: ["AUDIO"],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: { voiceName },
              },
            },
          },
          systemInstruction: {
            parts: [{ text: request.instructions }],
          },
          inputAudioTranscription: {},
          outputAudioTranscription: {},
        };
        if (request.tools.length > 0) {
          setup.tools = [
            {
              functionDeclarations: request.tools.map((tool) => ({
                name: tool.name,
                description: tool.description,
                parameters: tool.parameters,
              })),
            },
          ];
        }
        handle.send({ setup });
      },
      onMessage: (raw, handle) => {
        let msg: GeminiLiveServerMessage;
        try {
          msg = JSON.parse(raw) as GeminiLiveServerMessage;
        } catch {
          log.warn("Google Gemini realtime sent an unreadable event");
          return;
        }

        if (
          msg.serverContent?.modelTurn?.parts?.length ||
          msg.serverContent?.outputTranscription?.text ||
          msg.toolCall?.functionCalls?.length
        )
          meter?.started(turn);
        if (msg.usageMetadata !== undefined) meter?.record(msg.usageMetadata);
        if (msg.setupComplete !== undefined) {
          if (request.initialHistory) {
            handle.send({
              clientContent: {
                turns: [{ role: "user", parts: [{ text: request.initialHistory }] }],
                turnComplete: true,
              },
            });
          }
          handle.markOpened();
          return;
        }

        if (msg.error) {
          log.warn("Google Gemini realtime error", {
            code: msg.error.code,
            status: msg.error.status,
          });
          handle.failBeforeOpen(
            msg.error.message || msg.error.status || "The voice service refused the call.",
            msg.error.code,
          );
          return;
        }

        for (const id of msg.toolCallCancellation?.ids ?? []) {
          calls.get(id)?.controller?.abort();
          calls.delete(id);
        }
        const content = msg.serverContent;
        if (awaitingCaller && !content?.inputTranscription?.text?.trim()) {
          if (content?.turnComplete) turn++;
          return;
        }
        awaitingCaller = false;
        if (!awaitingCorrection && msg.toolCall?.functionCalls) {
          startTurn();
          awaitingReply = false;
          wordsOwed = false;
          called = true;
          flushTranscript("party");
          // Words before a step guess at its outcome, and can refuse what the step then does.
          if (screen) agentTranscript = "";
          for (const call of msg.toolCall.functionCalls) {
            if (!call.id || !call.name) continue;
            const controller = screen && call.name === "screen" ? new AbortController() : undefined;
            calls.set(call.id, { name: call.name, controller });
            emit({
              type: "tool_call",
              ...(screen ? { currentResponse: true } : {}),
              ...(controller ? { signal: controller.signal } : {}),
              callId: call.id,
              name: call.name,
              arguments: JSON.stringify(call.args ?? {}),
            });
          }
        }

        if (!content) return;

        if (content.interrupted) {
          emit({ type: "speech_started" });
          turnOpen = screen;
          turnWords = "";
          called = false;
          awaitingReply = false;
          wordsOwed = false;
          flushTranscript("agent");
          turn++;
        }
        if (content.inputTranscription?.text) {
          if (!wordsOwed) startTurn();
          if (screen) emit({ type: "speech_partial", delta: content.inputTranscription.text });
          if (turnOpen) turnWords += content.inputTranscription.text;
          partyTranscript += content.inputTranscription.text;
          request.onCaption?.("party", partyTranscript);
          // A step is already waiting to know whether the caller asked for it.
          if (called && turnOpen) flushTranscript("party");
        }
        // A typed correction fetches its window before sending the replacement turn.
        // Keep accepting microphone input, but discard playback from the superseded reply.
        if (awaitingCorrection && !content.inputTranscription?.text) return;
        awaitingCorrection = false;
        if (content.outputTranscription?.text || content.modelTurn?.parts?.length) {
          startTurn();
          awaitingReply = false;
          wordsOwed = false;
        }
        if (content.outputTranscription?.text) {
          flushTranscript("party");
          agentTranscript += content.outputTranscription.text;
          request.onCaption?.("agent", agentTranscript);
        }
        for (const part of content.modelTurn?.parts ?? []) {
          if (part.inlineData?.data && part.inlineData.mimeType?.startsWith("audio/")) {
            flushTranscript("party");
            emit({
              type: "audio",
              itemId: String(turn),
              payload: encodeOutboundFromGemini(part.inlineData.data, format),
            });
          }
        }
        if (content.turnComplete || content.generationComplete) {
          flushTranscript("party");
          flushTranscript("agent");
          if (content.turnComplete) {
            turn++;
            // A step may run after its turn; the answer to its result is still the same request.
            if (turnOpen && !calls.size && !awaitingReply) {
              turnOpen = false;
              wordsOwed = !turnWords.trim();
            }
          }
        }
      },
      onClose: (closedOnPurpose, error) => {
        flushTranscript("party");
        flushTranscript("agent");
        emit(closedOnPurpose ? { type: "closed" } : { type: "closed", error });
      },
    },
    context,
    (handle) => ({
      historySeeded: !!request.initialHistory,
      liveUsage: meter?.read,
      appendAudio: (payload, boundedReplay) => {
        const audio = {
          mimeType: `audio/pcm;rate=${GEMINI_INPUT_RATE}`,
          data: encodeInboundForGemini(payload, format),
        };
        return handle.send(
          {
            realtimeInput: DEDICATED_AUDIO_MODELS.has(model) ? { audio } : { mediaChunks: [audio] },
          },
          { dropIfBackedUp: !boundedReplay },
        );
      },
      finishInput: () => handle.finishInput({ realtimeInput: { audioStreamEnd: true } }),
      appendImage: (data) =>
        handle.send(
          { realtimeInput: { video: { data, mimeType: "image/jpeg" } } },
          { dropIfBackedUp: "image" },
        ),
      interrupt: () => {
        awaitingCorrection = true;
        agentTranscript = "";
      },
      appendText: (text, respond) => {
        if (respond) {
          awaitingCaller = false;
          awaitingCorrection = false;
        } else if (screen) {
          heldView = text;
          return true;
        }
        if (screen) {
          text = [heldView, text].filter(Boolean).join("\n\n");
          heldView = "";
        }
        return handle.send({
          clientContent: { turns: [{ role: "user", parts: [{ text }] }], turnComplete: respond },
        });
      },
      instruct: (text) => {
        awaitingCaller = false;
        handle.send({
          clientContent: {
            turns: [{ role: "user", parts: [{ text }] }],
            turnComplete: true,
          },
        });
      },
      toolResult: (callId, output, respond) => {
        const call = calls.get(callId);
        if (!call) return;
        const { name } = call;
        calls.delete(callId);
        awaitingReply = respond;
        handle.send({
          toolResponse: {
            functionResponses: [
              {
                id: callId,
                name,
                response: { output },
                ...(respond ? {} : { scheduling: "SILENT" }),
              },
            ],
          },
        });
      },
      close: () => handle.close(),
    }),
  );
}
