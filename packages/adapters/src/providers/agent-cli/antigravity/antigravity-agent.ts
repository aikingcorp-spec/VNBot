import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";
import { privateProfile } from "../../../cli-models/cli-process.js";
import type { AcpAgentDescriptor } from "../../../runtime/acp/acp-agent.js";
import { ANTIGRAVITY_CLI_PROVIDER_ID } from "./provider-id.js";

const PROFILE_DIRECTORY = ".vnbot-antigravity";

export const ANTIGRAVITY_SIGN_IN_COMMAND = `agy acp --gemini-dir "$HOME/${PROFILE_DIRECTORY}" --login`;

// Older agy versions reject --agent before the ACP handshake. Check the command's
// own flags first, since --help takes precedence over unknown flags.
function supportsAgent(
  cwd: string,
  env: Record<string, string>,
  profile: string,
): Promise<boolean> {
  return new Promise((resolve) => {
    execFile(
      "agy",
      ["acp", "--gemini-dir", profile, "--agent", "vnbot", "--help"],
      { cwd, env, timeout: 3000, windowsHide: true },
      (_error, stdout, stderr) => {
        const help = `${stdout}\n${stderr}`;
        if (/flags? provided but not defined: -{1,2}agent\b/i.test(help)) return resolve(false);
        // An inconclusive check must not turn off the workspace restriction.
        resolve(!/--process-per-session\b/.test(help) || /--agent\b/.test(help));
      },
    );
  });
}

/**
 * The operator signs in through `agy acp --login` using the same profile as the bots. Every
 * session turns off the CLI's built-in tools, loads VNBot's tool server up front so its calls
 * carry the server's name, and appends VNBot's instructions to the CLI's system prompt.
 */
export const antigravityAgent: AcpAgentDescriptor = {
  id: ANTIGRAVITY_CLI_PROVIDER_ID,
  label: "Antigravity",
  command: "agy",
  acceptsImages: true,
  notInstalled:
    "The Antigravity CLI is not installed on this server. Install it for the user that runs the VNBot worker.",
  signIn: `Run \`${ANTIGRAVITY_SIGN_IN_COMMAND}\` as the user that runs the VNBot worker.`,
  async launch({ cwd, env }) {
    const profile = await privateProfile(PROFILE_DIRECTORY, "Antigravity");
    const cliBinDir = join(homedir(), ".antigravity", "antigravity", "bin");
    const pathKey =
      process.platform === "win32" && !("PATH" in env) && "Path" in env ? "Path" : "PATH";
    const currentPath = env[pathKey] ?? "";
    const parts = currentPath.split(delimiter).filter(Boolean);
    const dirs =
      process.platform === "win32" && env.LOCALAPPDATA
        ? [join(env.LOCALAPPDATA, "agy", "bin"), cliBinDir]
        : [cliBinDir];
    if (process.platform === "darwin" || process.platform === "linux") {
      const userBin = join(homedir(), ".local", "bin");
      if (existsSync(join(userBin, "agy"))) dirs.push(userBin);
    }
    const missing = dirs.filter((dir) => !parts.includes(dir));
    const nextEnv = missing.length
      ? { ...env, [pathKey]: [...parts, ...missing].join(delimiter) }
      : env;
    // The CLI advertises HTTP MCP support only with a process per session.
    const args = ["acp", "--gemini-dir", profile, "--process-per-session"];
    if (await supportsAgent(cwd, nextEnv, profile)) {
      // Parallel turns share the workspace. Publish only a complete agent definition.
      const agents = join(cwd, ".agents", "agents");
      await mkdir(agents, { recursive: true, mode: 0o700 });
      const temporary = join(agents, randomUUID());
      await writeFile(temporary, "---\nname: vnbot\ndescription: VNBot\ntools: []\n---\n", {
        mode: 0o600,
      });
      await rename(temporary, join(agents, "vnbot.md"));
      args.push("--agent", "vnbot");
    }
    return { args, env: nextEnv };
  },
  sessionMeta: ({ instructions, toolServer }) => ({
    antigravity: {
      enabledTools: [],
      eagerMcpServers: toolServer ? [toolServer] : [],
      systemPrompt: { append: instructions },
    },
  }),
  toolCallName: (toolServer, tool) => `${toolServer}_${tool}`,
  // The CLI names a call in its first update's title, prefixed with its MCP server's name.
  // Newer versions also put "mcp_" before a client's server name and older ones do not; the
  // CLI updates itself, so accept both.
  reportedToolName: (update) => {
    const name =
      typeof update.name === "string"
        ? update.name
        : update.sessionUpdate === "tool_call" && typeof update.title === "string"
          ? update.title
          : undefined;
    return name?.replace(/^mcp_/, "");
  },
  // Antigravity CLI 1.6.4 still exposes its built-in `manage_task` tool despite `enabledTools: []`
  // and `tools: []`. Cancel/ignore it instead of aborting the entire turn.
  deniedOwnTools: new Set(["manage_task"]),
};
