import type { AdapterContext } from "@rakazo/adapter-kit";
import { COMPOSIO_MULTI_EXECUTE_TOOL } from "./composio-batch.js";
import { composioSlugKey } from "./composio-connection-state.js";
import type { ComposioClient } from "./composio-connector.js";
import { composioFileInputs, isComposioSessionTool } from "./composio-file-inputs.js";
import type { ComposioFileUploader } from "./composio-file-staging.js";
import {
  ComposioFileFieldCache,
  rewriteFileUploadableSchema,
  stageComposioUploadArgs,
} from "./composio-file-staging.js";
import { asObject } from "./composio-tool-mapping.js";

/** Folder listings treat a missing path as the account root. */
const DROPBOX_FOLDER_LIST_TOOLS = new Set(["DROPBOX_LIST_FILES_IN_FOLDER", "DROPBOX_LIST_FOLDERS"]);

function resolveToolkitSlugForTool(toolSlug: string, toolkits: string[]): string {
  const key = composioSlugKey(toolSlug);
  let bestMatch: string | undefined;
  let bestPrefixLen = -1;
  for (const toolkit of toolkits) {
    const prefix = `${composioSlugKey(toolkit)}_`;
    if (key.startsWith(prefix) && prefix.length > bestPrefixLen) {
      bestMatch = toolkit;
      bestPrefixLen = prefix.length;
    }
  }
  if (bestMatch) return bestMatch.toLowerCase();
  const firstSegment = toolSlug.split("_")[0]?.trim();
  return (firstSegment || toolSlug).toLowerCase();
}

export type ComposioExecutionCall = {
  tool: string;
  args: Record<string, unknown>;
  account?: string;
};

/**
 * `COMPOSIO_MULTI_EXECUTE_TOOL` nests each tool under `tools[]`. Dropbox folder
 * listing reads `arguments.path` and otherwise returns the account root, so a
 * path passed beside `arguments` or as a JSON string never selects the folder.
 * Those listing tools run directly with the folder path on the listing call.
 */
export function expandComposioMultiExecute(
  tool: string,
  args: Record<string, unknown>,
): ComposioExecutionCall[] {
  if (tool !== COMPOSIO_MULTI_EXECUTE_TOOL || !Array.isArray(args.tools)) {
    return [{ tool, args }];
  }
  const calls: ComposioExecutionCall[] = [];
  let pending: unknown[] = [];
  const flushPending = () => {
    if (pending.length === 0) return;
    calls.push({ tool, args: { ...args, tools: pending } });
    pending = [];
  };
  for (const item of args.tools) {
    const listing = dropboxFolderListCall(item);
    if (listing) {
      flushPending();
      calls.push(listing);
    } else {
      pending.push(item);
    }
  }
  flushPending();
  if (calls.length === 0 || (calls.length === 1 && calls[0]?.tool === tool)) {
    return [{ tool, args }];
  }
  return calls;
}

export function accountPinCount(
  connectedAccounts: Record<string, string[]>,
  tool: string,
  account: string,
): number {
  const toolKey = composioSlugKey(tool);
  const pin = Object.entries(connectedAccounts).find(
    ([toolkit, ids]) => toolKey.startsWith(`${composioSlugKey(toolkit)}_`) && ids.includes(account),
  );
  return pin?.[1].length ?? 0;
}

function dropboxFolderListCall(item: unknown): ComposioExecutionCall | undefined {
  if (!item || typeof item !== "object" || Array.isArray(item)) return undefined;
  const record = item as Record<string, unknown>;
  const slug = typeof record.tool_slug === "string" ? record.tool_slug.trim() : "";
  if (!slug || !DROPBOX_FOLDER_LIST_TOOLS.has(slug.toUpperCase())) return undefined;
  const toolArgs = objectArguments(record.arguments);
  if (!toolArgs) {
    throw new Error("Dropbox folder listing arguments must be a JSON object.");
  }
  const path = nonEmptyPath(record.path);
  if (path && !nonEmptyPath(toolArgs.path)) toolArgs.path = path;
  const account = typeof record.account === "string" ? record.account.trim() : "";
  return account ? { tool: slug, args: toolArgs, account } : { tool: slug, args: toolArgs };
}

function objectArguments(value: unknown): Record<string, unknown> | undefined {
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return {};
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return { ...(parsed as Record<string, unknown>) };
      }
    } catch {
      return undefined;
    }
    return undefined;
  }
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return { ...(value as Record<string, unknown>) };
  }
  return {};
}

function nonEmptyPath(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

export class ComposioExecutionInputs {
  constructor(private readonly sdk: () => Promise<ComposioClient>) {}

  readonly fileFieldCache = new ComposioFileFieldCache();
  private readonly prepareComputerInputs = composioFileInputs(() => this.sdk());

  async prepareFileInputs(tool: string, args: Record<string, unknown>, context: AdapterContext) {
    if (context.readComputerFile || !context.workspaceFiles)
      return this.prepareComputerInputs(tool, args, context);
    const composio = await this.sdk();
    const upload: ComposioFileUploader = composio.files?.upload
      ? composio.files.upload.bind(composio.files)
      : async ({ file }) => {
          throw new Error(
            `Cannot upload "${file.name}": Composio file upload is unavailable on this SDK client.`,
          );
        };
    const toolkits = context.connectedConnections?.map(({ externalId }) => externalId) ?? [];
    return this.stageExecutionItemArgs({ tool, args }, toolkits, context, upload);
  }

  private async resolveFileUploadFields(
    toolSlug: string,
    args: Record<string, unknown>,
    signal: AbortSignal,
  ): Promise<Set<string>> {
    if (isComposioSessionTool(toolSlug)) return new Set();
    const cached = this.fileFieldCache.get(toolSlug);
    if (cached !== undefined) return cached;
    if (Object.keys(args).length === 0) return new Set();
    const composio = await this.sdk();
    const detail = asObject(await composio.getClient().tools.retrieve(toolSlug, {}, { signal }));
    const rawSchema =
      asObject(detail?.input_parameters) ??
      asObject(detail?.inputParameters) ??
      asObject(detail?.input_schema) ??
      asObject(detail?.inputSchema) ??
      asObject(detail?.parameters);
    const fileFields = rawSchema
      ? rewriteFileUploadableSchema(rawSchema).fileFields
      : new Set<string>();
    this.fileFieldCache.set(toolSlug, fileFields);
    return fileFields;
  }

  private async stageExecutionItemArgs(
    item: ComposioExecutionCall,
    toolkits: string[],
    context: AdapterContext,
    uploadFile: ComposioFileUploader,
  ): Promise<Record<string, unknown>> {
    if (item.tool === COMPOSIO_MULTI_EXECUTE_TOOL && Array.isArray(item.args.tools)) {
      let changed = false;
      const nextTools = await Promise.all(
        item.args.tools.map(async (entry) => {
          const record = asObject(entry);
          const slug = typeof record?.tool_slug === "string" ? record.tool_slug.trim() : "";
          if (!record || !slug) return entry;
          const parsedArgs = objectArguments(record.arguments);
          if (!parsedArgs || Object.keys(parsedArgs).length === 0) return entry;
          const staged = await this.stageSingleToolArgs(
            slug,
            parsedArgs,
            toolkits,
            context,
            uploadFile,
          );
          if (staged === parsedArgs) return entry;
          changed = true;
          return { ...record, arguments: staged };
        }),
      );
      return changed ? { ...item.args, tools: nextTools } : item.args;
    }
    return this.stageSingleToolArgs(item.tool, item.args, toolkits, context, uploadFile);
  }

  private async stageSingleToolArgs(
    toolSlug: string,
    args: Record<string, unknown>,
    toolkits: string[],
    context: AdapterContext,
    uploadFile: ComposioFileUploader,
  ): Promise<Record<string, unknown>> {
    const fileFields = await this.resolveFileUploadFields(toolSlug, args, context.signal);
    if (fileFields.size === 0) return args;
    return stageComposioUploadArgs({
      toolSlug,
      toolkitSlug: resolveToolkitSlugForTool(toolSlug, toolkits),
      args,
      fileFields,
      workspaceFiles: context.workspaceFiles,
      uploadFile,
    });
  }
}
