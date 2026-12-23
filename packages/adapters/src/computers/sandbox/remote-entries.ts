import { shellQuote } from "../screens/computer-support.js";
import type { CommandResult } from "./remote-desktop-sandbox.js";
import { fileInspectionError } from "./sandbox-errors.js";
import { FIND_ENTRY_FORMAT, parseFindEntries } from "./workspace-shell.js";

export interface EntryInfo {
  name: string;
  type?: string;
  size: number;
  mode: number;
}

/** Lists a folder with `find` for a provider whose API has no file listing. */
export async function listRemoteEntries(
  run: (command: string) => Promise<CommandResult>,
  path: string,
): Promise<EntryInfo[]> {
  const result = await run(
    `find ${shellQuote(path)} -mindepth 1 -maxdepth 1 -printf '${FIND_ENTRY_FORMAT}'`,
  );
  if (result.exitCode !== 0) throw new Error(result.stderr.trim() || `cannot list ${path}`);
  return parseFindEntries(result.stdout).map((entry) => ({
    name: entry.path,
    type: entry.type === "f" ? "file" : entry.type === "d" ? "dir" : "other",
    size: entry.size,
    mode: entry.mode,
  }));
}

/** A file's size and mode from `stat`, for a provider whose API has no file info. */
export async function remoteEntryInfo(
  run: (command: string) => Promise<CommandResult>,
  path: string,
): Promise<EntryInfo> {
  const result = await run(`stat -L -c '%s %a' -- ${shellQuote(path)}`);
  if (result.exitCode !== 0) throw fileInspectionError(result.stderr, `cannot inspect ${path}`);
  const [size, mode] = result.stdout.trim().split(" ");
  return {
    name: path.split("/").at(-1) ?? path,
    type: "file",
    size: Number(size),
    mode: Number.parseInt(mode ?? "0", 8),
  };
}
