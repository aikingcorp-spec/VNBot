import type { ConnectorTool } from "@rakazo/adapter-kit";
import { connectorToolRequiresApproval, humanizeToolName } from "@rakazo/core";
import { composioOutgoingDraft, composioSessionToolBatch } from "./composio-batch.js";
import { returnsToolSchemas, withComputerFileInputs } from "./composio-file-inputs.js";
import { rewriteFileUploadableSchema } from "./composio-file-staging.js";
import { COMPOSIO_TOOL_PREFIX, composioDeclaresWrite } from "./composio-reads.js";

type RecordFileFields = (tool: string, fields: Set<string>) => void;
export function asConnectorTools(input: unknown, onFileFields?: RecordFileFields): ConnectorTool[] {
  const items = Array.isArray(input)
    ? input
    : input && typeof input === "object" && Array.isArray((input as { items?: unknown }).items)
      ? ((input as { items: unknown[] }).items ?? [])
      : [];
  const tools: ConnectorTool[] = [];
  for (const item of items) {
    const mapped = mapOneTool(item, onFileFields);
    if (mapped) tools.push(mapped);
  }
  return tools;
}

function composioToolReadOnly(name: string, raw: Record<string, unknown>): boolean | undefined {
  if (composioDeclaresWrite(raw)) return false;
  const annotations = asObject(raw.annotations);
  if (typeof annotations?.readOnlyHint === "boolean") return annotations.readOnlyHint;
  if (typeof raw.read_only === "boolean") return raw.read_only;
  if (
    Array.isArray(raw.tags) &&
    raw.tags.some(
      (tag) =>
        typeof tag === "string" &&
        (tag.toLowerCase() === "readonly" || tag.toLowerCase() === "readonlyhint"),
    )
  ) {
    return true;
  }
  if (!name.startsWith(COMPOSIO_TOOL_PREFIX) && !connectorToolRequiresApproval(name)) {
    return true;
  }
  return undefined;
}

function nativeBatch(name: string): ConnectorTool["batch"] {
  const batch = composioSessionToolBatch(name);
  return batch && { ...batch, requiresDeclaredRead: true };
}

function mapOneTool(item: unknown, onFileFields?: RecordFileFields): ConnectorTool | undefined {
  if (!item || typeof item !== "object") return undefined;
  const raw = item as Record<string, unknown>;
  if (raw.type === "function" && raw.function && typeof raw.function === "object") {
    const fn = raw.function as Record<string, unknown>;
    const name = String(fn.name ?? "");
    if (!name) return undefined;
    return {
      name,
      description: String(fn.description ?? name),
      inputSchema: inputSchema(fn.parameters, name, onFileFields),
      readOnly: composioToolReadOnly(name, raw),
      batch: nativeBatch(name),
      outgoingDraft: composioOutgoingDraft(name),
      ...(returnsToolSchemas(name) ? { toolDiscovery: true } : {}),
      ...composioToolLabel(name),
      route: { connectorId: "composio", toolName: name },
    };
  }
  const name = String(raw.slug ?? raw.name ?? "");
  if (!name) return undefined;
  return {
    name,
    description: String(raw.description ?? name),
    inputSchema: inputSchema(
      asObject(raw.inputParameters) ??
        asObject(raw.input_parameters) ??
        asObject(raw.inputSchema) ??
        asObject(raw.input_schema) ??
        asObject(raw.parameters),
      name,
      onFileFields,
    ),
    batch: nativeBatch(name),
    outgoingDraft: composioOutgoingDraft(name),
    ...(returnsToolSchemas(name) ? { toolDiscovery: true } : {}),
    readOnly: composioToolReadOnly(name, raw),
    ...composioToolLabel(name),
    route: { connectorId: "composio", toolName: name },
  };
}

const COMPOSIO_TOOL_LABELS: Record<string, string> = {
  COMPOSIO_SEARCH_TOOLS: "Searching your apps",
  COMPOSIO_GET_TOOL_SCHEMAS: "Checking app details",
  COMPOSIO_MULTI_EXECUTE_TOOL: "Using your apps",
  COMPOSIO_REMOTE_WORKBENCH: "Running code",
  COMPOSIO_REMOTE_BASH_TOOL: "Running code",
  COMPOSIO_MANAGE_CONNECTIONS: "Checking connections",
};

/** Session tools carry the vendor's name, which means nothing to the person watching. */
function composioToolLabel(name: string): { label?: string } {
  if (!name.startsWith(COMPOSIO_TOOL_PREFIX)) return {};
  return {
    label: COMPOSIO_TOOL_LABELS[name] ?? humanizeToolName(name.slice(COMPOSIO_TOOL_PREFIX.length)),
  };
}

function inputSchema(
  value: unknown,
  name: string,
  onFileFields?: RecordFileFields,
): Record<string, unknown> {
  const raw = asObject(value);
  if (raw && onFileFields) {
    const { schema, fileFields } = rewriteFileUploadableSchema(raw);
    onFileFields(name, fileFields);
    value = schema;
  }
  return asObject(withComputerFileInputs(value)) ?? { type: "object", properties: {} };
}

export function asObject(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}
