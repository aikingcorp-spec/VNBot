import { randomUUID } from "node:crypto";
import type { AgentRunModel, AgentRunRequest, AgentRuntime } from "@rakazo/adapter-kit";
import type { LiveDriveModelTurn, ScreenWork } from "@rakazo/adapters";
import {
  liveDriveInstructions,
  liveDriveTurnPrompt,
  liveScreenTool,
  liveScreenWorkInstructions,
  liveScreenWorkPrompt,
} from "@rakazo/adapters";
import type { Actor } from "@rakazo/contracts";
import { ClientError } from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import { recordUsage, runAsTenant } from "@rakazo/db";
import type { VoiceDeps } from "./voice.js";
import { loadDefaultVoiceCredential, toVoiceStatus } from "./voice.js";

const WRAP_UP_AFTER_STEPS = 22;

export type ControlScreen = (
  actor: Actor,
  credentialId: string,
  work: ScreenWork & { bot?: { id: string; name: string; instructions: string } },
) => Promise<string>;

/** Does what a caller asked for on their screen, on the account that carries the call. */
export function createScreenControl(deps: {
  prisma: PrismaClient;
  runtime: AgentRuntime;
  resolveModel: (actor: Actor, credentialId: string) => Promise<AgentRunModel>;
}): ControlScreen {
  return (actor, credentialId, work) =>
    runAsTenant(actor, async () => {
      const id = `live-control:${randomUUID()}`;
      const scope = { userId: actor.userId, spaceId: actor.spaceId, botId: work.bot?.id };
      const standalone = !work.bot;
      const { name, description, parameters } = liveScreenTool(standalone);
      const model = await deps.resolveModel(actor, credentialId);
      const onUsage: NonNullable<AgentRunRequest["onUsage"]> = async (event) => {
        await recordUsage(deps.prisma, event, { ...scope, operationId: id });
      };
      let reply = "";
      for await (const event of deps.runtime.run(
        {
          botId: work.bot?.id ?? "live-control",
          threadId: id,
          runId: id,
          instructions: liveScreenWorkInstructions({
            standalone,
            botName: work.bot?.name ?? "VNBot",
            botInstructions: work.bot?.instructions,
          }),
          prompt: liveScreenWorkPrompt(work),
          history: [],
          tools: [{ name, description, inputSchema: parameters }],
          executeTool: (_name, args) => work.tool(args),
          wrapUpAfterToolCalls: WRAP_UP_AFTER_STEPS,
          model,
          onUsage,
          allowSilentEmpty: true,
        },
        { ...scope, operationId: id, traceId: id, signal: work.signal },
      )) {
        if (event.type === "usage" && !event.accounted) await onUsage(event);
        if (event.type === "done") reply = event.text?.trim() ?? "";
      }
      work.signal.throwIfAborted();
      if (!reply) throw new Error("Live control ended without a reply.");
      return reply;
    });
}

/** The person's own voice key. A lent or included voice never pays for a model. */
export async function ownVoiceKey(deps: VoiceDeps, actor: Actor) {
  const loaded = await loadDefaultVoiceCredential(deps, actor);
  if (!loaded || loaded.deployment || "borrowedFrom" in loaded) return;
  if (toVoiceStatus(loaded.cred).realtimeOnly) return;
  const { id, provider } = loaded.cred;
  return { id: JSON.stringify([id, loaded.catalogId]), provider, apiKey: loaded.apiKey };
}

export type PlanScreen = (
  actor: Actor,
  credentialId?: string,
) => Promise<
  { model: string; plan: (turn: LiveDriveModelTurn) => AsyncIterable<string> } | undefined
>;

/** Streams what a quick model would do next on the screen, on the account that carries the voice. */
export function createScreenPlanner(deps: {
  prisma: PrismaClient;
  runtime: AgentRuntime;
  /** `account` says what pays, and stays the same for a whole session. */
  resolveModel: (
    actor: Actor,
    credentialId?: string,
  ) => Promise<{ model: AgentRunModel; account: string } | undefined>;
}): PlanScreen {
  return async (actor, credentialId) => {
    const first = await runAsTenant(actor, () => deps.resolveModel(actor, credentialId));
    if (!first) return;
    const plan = async function* (turn: LiveDriveModelTurn) {
      // Asked again for each look: a sign-in can expire, be taken back or be exchanged meanwhile.
      const now = await runAsTenant(actor, () => deps.resolveModel(actor, credentialId));
      if (now?.account !== first.account)
        throw new ClientError(
          "FORBIDDEN",
          "Your voice settings changed. Start a new call to use them.",
          "VOICE_SETTINGS_CHANGED",
        );
      const { model } = now;
      const id = `live-control:${randomUUID()}`;
      const scope = { userId: actor.userId, spaceId: actor.spaceId };
      const onUsage: NonNullable<AgentRunRequest["onUsage"]> = (event) =>
        runAsTenant(actor, async () => {
          await recordUsage(deps.prisma, event, { ...scope, operationId: id });
        });
      const { image } = turn;
      let streamed = false;
      for await (const event of deps.runtime.run(
        {
          botId: "live-control",
          threadId: id,
          runId: id,
          instructions: liveDriveInstructions(turn.platform),
          prompt: liveDriveTurnPrompt(turn),
          history: [],
          tools: [],
          ...(image
            ? {
                currentTurnImages: [
                  {
                    name: "screen.jpg",
                    mimeType: image.mimeType,
                    data: Buffer.from(image.data, "base64"),
                  },
                ],
              }
            : {}),
          model,
          onUsage,
          allowSilentEmpty: true,
        },
        { ...scope, operationId: id, traceId: id, signal: turn.signal },
      )) {
        if (event.type === "usage" && !event.accounted) await onUsage(event);
        if (event.type === "text") {
          streamed = true;
          yield event.text;
        }
        if (event.type === "done" && !streamed && event.text) yield event.text;
      }
    };
    return { model: first.model.id, plan };
  };
}
