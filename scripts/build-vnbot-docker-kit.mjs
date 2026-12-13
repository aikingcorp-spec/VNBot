import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { checkDockerSourceDependencies } from "./check-docker-source-dependencies.mjs";

const root = path.resolve(import.meta.dirname, "..");
const [revision, destination, mode] = process.argv.slice(2);
const local = mode === "--local-preview";
if (!revision || !destination || (mode && !local)) {
  throw new Error(
    "Usage: node scripts/build-vnbot-docker-kit.mjs COMMIT OUTPUT.zip [--local-preview]",
  );
}
const commit = execFileSync("git", ["rev-parse", "--verify", `${revision}^{commit}`], {
  cwd: root,
  encoding: "utf8",
}).trim();
checkDockerSourceDependencies(commit);
const output = path.resolve(destination);
mkdirSync(path.dirname(output), { recursive: true });
const prefix = local ? "VNBot-070-Alpha/" : "VNBot-Docker/";
const sourceFile = (file) =>
  execFileSync("git", ["show", `${commit}:infra/compose/${file}`], { cwd: root, encoding: "utf8" });
const virtual = (name, content) => `--add-virtual-file=${prefix}${name}:${content}`;
const cmd = (action) =>
  `@echo off\r\npowershell.exe -NoLogo -NoProfile${local ? "" : " -ExecutionPolicy Bypass"} -File "%~dp0VNBot.ps1" -Action ${action}${local ? " -LocalPreview" : ""}\r\nif errorlevel 1 (\r\n  pause\r\n  exit /b 1\r\n)\r\npause\r\n`;
execFileSync(
  "git",
  [
    "archive",
    "--format=zip",
    `--output=${output}`,
    `--prefix=${prefix}source/`,
    virtual("CHAY-VNBOT.cmd", cmd("Start")),
    virtual("DUNG-VNBOT.cmd", cmd("Stop")),
    virtual("KIEM-TRA.cmd", cmd("Status")),
    ...(local
      ? []
      : [
          virtual("CAU-HINH-MAIL.cmd", cmd("Configure")),
          virtual("SUA-SANDBOX.cmd", cmd("RepairSandbox")),
        ]),
    virtual("VNBot.ps1", sourceFile("vnbot-docker.ps1")),
    virtual(
      "DOC-TRUOC.txt",
      sourceFile(local ? "vnbot-docker-alpha.txt" : "vnbot-docker-guide.txt"),
    ),
    virtual("SOURCE-COMMIT.txt", `${commit}\n`),
    commit,
    "apps",
    "packages",
    "infra",
    "scripts",
    "patches",
    "package.json",
    "pnpm-lock.yaml",
    "pnpm-workspace.yaml",
    ".pnpmfile.cjs",
    ".dockerignore",
    ".env.example",
    "tsconfig.base.json",
    "lingui.config.ts",
    "turbo.json",
    "LICENSE",
    "NOTICE",
    "LICENSE-APACHE",
    ...(local
      ? ["pem", "key", "p12", "pfx", "env"].map((ext) => `:(exclude,glob)**/*.${ext}`)
      : []),
  ],
  { cwd: root, stdio: "pipe" },
);
const bytes = readFileSync(output);
const digest = createHash("sha256").update(bytes).digest("hex");
writeFileSync(`${output}.sha256`, `${digest}  ${path.basename(output)}\n`);
console.log(
  JSON.stringify({ output, sourceCommit: commit, sizeBytes: bytes.length, sha256: digest }),
);
