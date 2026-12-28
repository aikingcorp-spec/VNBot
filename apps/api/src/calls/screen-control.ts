import { randomUUID } from "node:crypto";
import type { AgentRunModel, AgentRunRequest, AgentRuntime } from "@rakazo/adapter-kit";
import type { ScreenWork } from "@rakazo/adapters";
import { liveScreenTool, liveScreenWorkInstructions, liveScreenWorkPrompt } from "@rakazo/adapters";
import type { Actor } from "@rakazo/contracts";
import type { PrismaClient } from "@rakazo/db";
import { recordUsage, runAsTenant } from "@rakazo/db";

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
          emptyResponseText:
            "The work ended without a report. Check the window before saying it succeeded.",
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
