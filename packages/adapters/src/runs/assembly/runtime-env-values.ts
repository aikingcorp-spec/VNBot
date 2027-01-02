export function mcpRuntimeEnvValues(source: NodeJS.ProcessEnv) {
  return {
    allowPrivateEndpoint: source.MCP_ALLOW_PRIVATE_ENDPOINT,
    stdioEnabled: source.MCP_STDIO_ENABLED,
    stdioAllowedCommands: source.MCP_STDIO_ALLOWED_COMMANDS,
  };
}

export const DEFAULT_SANDBOX_SUPERVISOR_URL = "http://127.0.0.1:7091";

export function sandboxSupervisorUrlFromEnv(source: NodeJS.ProcessEnv): string {
  return source.SANDBOX_SUPERVISOR_URL ?? DEFAULT_SANDBOX_SUPERVISOR_URL;
}
