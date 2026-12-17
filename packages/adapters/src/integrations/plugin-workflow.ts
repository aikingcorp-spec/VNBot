import type { PluginPreview } from "@rakazo/contracts";
import { z } from "zod";
import type { PluginMcpServerEntry, PluginSkillEntry } from "./plugin-connectors.js";

const key = z.string().regex(/^[a-zA-Z][\w-]{0,63}$/);
const fields = z.array(key).max(64);
const step = z.strictObject({
  id: key,
  needs: fields,
  output: key,
  accept: z.string().trim().min(1).max(400),
});
const workflowSchema = z.strictObject({
  skill: z.string().min(1).max(128),
  server: z.string().min(1).max(128).optional(),
  inputs: fields,
  steps: z
    .array(
      z.discriminatedUnion("kind", [
        step.extend({ kind: z.literal("guide") }),
        step.extend({ kind: z.literal("approval") }),
        step.extend({ kind: z.literal("tool"), operation: key }),
      ]),
    )
    .min(1)
    .max(32),
});

export function attachPluginWorkflow(
  value: unknown,
  skills: PluginSkillEntry[],
  servers: PluginMcpServerEntry[],
  maxBytes: number,
): PluginPreview["workflow"] {
  if (value === undefined) return;
  const result = workflowSchema.safeParse(value);
  if (!result.success) throw new Error("Invalid plugin workflow");
  const { skill, server, inputs, steps } = result.data;
  const target = skills.find((entry) => entry.name === skill);
  if (!target || new Set(inputs).size !== inputs.length) throw new Error("Invalid plugin workflow");
  const needsServer = steps.some((step) => step.kind === "tool");
  if (needsServer !== !!server || (server && !servers.some((item) => item.name === server)))
    throw new Error("Invalid plugin workflow server");
  const available = new Set(inputs);
  const ids = new Set<string>();
  for (const { id, needs, output } of steps) {
    if (ids.has(id) || available.has(output) || needs.some((field) => !available.has(field)))
      throw new Error("Invalid plugin workflow");
    ids.add(id);
    available.add(output);
  }
  // Only skill_read loads this plan. Repository data never dispatches an operation or grants approval.
  const content = [
    target.content.trimEnd(),
    "",
    "## VNBot workflow",
    "Use only for this skill. Reuse valid outputs. Check each result against accept. Stop at approval for the user's decision. For tool steps use only the named connected server and its available tools. If unavailable, report the missing connection or action. Never claim an unverified result.",
    JSON.stringify({ inputs, server, steps }),
  ].join("\n");
  if (Buffer.byteLength(content) > maxBytes) throw new Error("Plugin file is too large");
  target.content = content;
  return { skill, steps: steps.length, ...(server ? { server } : {}) };
}
