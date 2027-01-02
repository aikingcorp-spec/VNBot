import { execFileSync } from "node:child_process";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { hostCredentialSource, resolveDeploymentModel } from "../../../models/deployment-model.js";
import { antigravityAgent } from "./antigravity-agent.js";
import { ANTIGRAVITY_CLI_PROVIDER_ID } from "./provider-id.js";

let operatorHome: string | undefined;

// Some hosts mount the temporary directory with noexec.
function useTestHome(root = tmpdir()): string {
  operatorHome = mkdtempSync(join(root, ".vnbot-antigravity-test-"));
  vi.stubEnv(process.platform === "win32" ? "USERPROFILE" : "HOME", operatorHome);
  return operatorHome;
}

afterEach(() => {
  vi.unstubAllEnvs();
  if (operatorHome) rmSync(operatorHome, { recursive: true, force: true });
  operatorHome = undefined;
});

describe("antigravityAgent", () => {
  it("uses the same private directory in the sign-in command and the CLI after upgrade", async () => {
    const home = useTestHome();
    const old = join(home, ".rakazo-antigravity");
    mkdirSync(old, { mode: 0o700 });
    writeFileSync(join(old, "marker"), "existing profile");
    const profile = join(home, ".vnbot-antigravity");
    for (const attempt of [1, 2]) {
      const launch = await antigravityAgent.launch({
        cwd: home,
        files: home,
        instructions: "",
        toolServer: "",
        env: {},
      });
      expect(launch.args, String(attempt)).toContain(profile);
      expect(readFileSync(join(profile, "marker"), "utf8")).toBe("existing profile");
    }
    expect(antigravityAgent.signIn).toContain("$HOME/.vnbot-antigravity");
    expect([antigravityAgent.notInstalled, antigravityAgent.signIn].join(" ")).not.toMatch(
      /rakazo/i,
    );
  });

  it("does not replace an existing VNBot profile with an older profile", async () => {
    const home = useTestHome();
    for (const name of [".rakazo-antigravity", ".vnbot-antigravity"]) {
      mkdirSync(join(home, name), { mode: 0o700 });
      writeFileSync(join(home, name, "marker"), name);
    }
    await antigravityAgent.launch({
      cwd: home,
      files: home,
      instructions: "",
      toolServer: "",
      env: {},
    });
    for (const name of [".rakazo-antigravity", ".vnbot-antigravity"]) {
      expect(readFileSync(join(home, name, "marker"), "utf8")).toBe(name);
    }
  });

  it("turns off every built-in tool and adds VNBot's instructions to each session", () => {
    expect(
      antigravityAgent.sessionMeta?.({ instructions: "You are Pip.", toolServer: "vnbot" }),
    ).toEqual({
      antigravity: {
        enabledTools: [],
        eagerMcpServers: ["vnbot"],
        systemPrompt: { append: "You are Pip." },
      },
    });
    // A turn without tools has no tool server for the CLI to load.
    expect(antigravityAgent.sessionMeta?.({ instructions: "You are Pip." })).toMatchObject({
      antigravity: { eagerMcpServers: [] },
    });
  });

  it("recognizes a call to VNBot's tools with or without the CLI's mcp_ prefix", () => {
    const reported = (title: string) =>
      antigravityAgent.reportedToolName?.({ sessionUpdate: "tool_call", title });
    const askUser = antigravityAgent.toolCallName("vnbot", "ask_user");

    expect(reported("mcp_vnbot_ask_user")).toBe(askUser);
    expect(reported("vnbot_ask_user")).toBe(askUser);
    // The CLI's own tools keep their names, so the runtime still refuses them.
    expect(reported("run_command")).toBe("run_command");
    expect(antigravityAgent.deniedOwnTools?.has("manage_task")).toBe(true);
    expect(antigravityAgent.deniedOwnTools?.has("run_command")).toBe(false);
  });

  it.skipIf(process.platform === "win32")(
    "finds the per-user agy install outside the GUI PATH and respects an explicit install",
    async () => {
      const home = useTestHome(process.cwd());
      const bin = join(home, ".local", "bin");
      const custom = join(home, "custom");
      mkdirSync(bin, { recursive: true });
      mkdirSync(custom);
      writeFileSync(join(bin, "agy"), "#!/bin/sh\necho local\n", { mode: 0o700 });
      const { env } = await antigravityAgent.launch({
        cwd: home,
        files: home,
        instructions: "",
        toolServer: "",
        env: { HOME: home, PATH: custom },
      });
      const run = () =>
        execFileSync(antigravityAgent.command, ["--version"], { env, encoding: "utf8" }).trim();
      expect(run()).toBe("local");
      writeFileSync(join(custom, "agy"), "#!/bin/sh\necho custom\n", { mode: 0o700 });
      expect(run()).toBe("custom");
    },
  );

  it
    .skipIf(process.platform === "win32")
    .each(["Flags: --process-per-session", "Error: flags provided but not defined: -agent"])(
    "keeps ACP usable when the installed CLI lacks the agent flag (%s)",
    async (message) => {
      const home = useTestHome(process.cwd());
      writeFileSync(join(home, "agy"), `#!/bin/sh\necho "${message}" >&2\n`, {
        mode: 0o700,
      });
      const launch = await antigravityAgent.launch({
        cwd: home,
        files: home,
        instructions: "",
        toolServer: "vnbot",
        env: { PATH: home, HOME: home },
      });
      expect(launch.args).toEqual([
        "acp",
        "--gemini-dir",
        join(home, ".vnbot-antigravity"),
        "--process-per-session",
      ]);
    },
  );

  it("starts the CLI with a separate profile and HTTP MCP support", async () => {
    const operatorHome = useTestHome();
    const env = { PATH: "/usr/bin", HOME: operatorHome };

    const cwd = join(operatorHome, "workspace");
    const launch = await antigravityAgent.launch({
      cwd,
      files: operatorHome,
      instructions: "You are Pip.",
      toolServer: "vnbot",
      env,
    });
    const profile = join(operatorHome, ".vnbot-antigravity");
    const cliBinDir = join(operatorHome, ".antigravity", "antigravity", "bin");
    expect(launch).toEqual({
      args: ["acp", "--gemini-dir", profile, "--process-per-session", "--agent", "vnbot"],
      env: { PATH: `/usr/bin${delimiter}${cliBinDir}`, HOME: operatorHome },
    });
    const agents = join(cwd, ".agents", "agents");
    expect(readdirSync(agents)).toEqual(["vnbot.md"]);
    expect(readFileSync(join(agents, "vnbot.md"), "utf8")).toContain("tools: []");
    expect(readdirSync(profile)).toEqual([]);
  });

  it.skipIf(process.platform === "win32")(
    "refuses a profile accessible to other users",
    async () => {
      const home = useTestHome();
      const profile = join(home, ".vnbot-antigravity");
      mkdirSync(profile);
      chmodSync(profile, 0o755);

      await expect(
        antigravityAgent.launch({
          cwd: home,
          files: home,
          instructions: "",
          toolServer: "",
          env: {},
        }),
      ).rejects.toThrow("private directory before using Antigravity");
    },
  );

  it.each([".vnbot-antigravity", ".rakazo-antigravity"])(
    "refuses a redirected profile at %s",
    async (name) => {
      const home = useTestHome();
      const target = join(home, "another-profile");
      mkdirSync(target, { mode: 0o700 });
      symlinkSync(target, join(home, name), "junction");

      await expect(
        antigravityAgent.launch({
          cwd: home,
          files: home,
          instructions: "",
          toolServer: "",
          env: {},
        }),
      ).rejects.toThrow("private directory before using Antigravity");
    },
  );

  it("is a deployment model the operator configures with the CLI's own sign-in", () => {
    const model = resolveDeploymentModel({
      PI_DEFAULT_PROVIDER: ANTIGRAVITY_CLI_PROVIDER_ID,
      PI_DEFAULT_CREDENTIALS: "host",
      PI_DEFAULT_MODEL: "gemini-model",
    });

    expect(model).toMatchObject({ configured: true, hostCredentials: true, key: undefined });
    expect(hostCredentialSource(ANTIGRAVITY_CLI_PROVIDER_ID)).toBe("CLI");
  });
});
