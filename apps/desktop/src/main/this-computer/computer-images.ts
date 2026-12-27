import { bestEffort } from "@rakazo/logging";
import { dockerSpawnEnv } from "./docker-cli.js";
import type { LocalStackDeps } from "./local-stack.js";

const REPOSITORY = "ghcr.io/aikingcorp-spec/vnbot/computer";
const RELEASE = /^v\d+\.\d+\.\d+$/;

/** A registry override never gives the desktop app authority to remove images there. */
export function olderComputerImage(name: string, current: string) {
  const prefix = `${REPOSITORY}:`;
  return (
    name.startsWith(prefix) &&
    current.startsWith(prefix) &&
    RELEASE.test(name.slice(prefix.length)) &&
    RELEASE.test(current.slice(prefix.length)) &&
    name.localeCompare(current, "en", { numeric: true }) < 0
  );
}

export async function pruneDockerComputerImages(
  deps: LocalStackDeps,
  binary: string,
  images: string[],
  signal: AbortSignal,
) {
  const current = `${REPOSITORY}:${deps.imageTag}`;
  if (!images.includes(current)) return;
  const options = {
    cwd: deps.stackDir,
    env: dockerSpawnEnv(deps.platform, deps.env, binary),
    signal: AbortSignal.any([signal, AbortSignal.timeout(120_000)]),
    timeoutMs: 20_000,
  };
  const run = async (args: string[]) => {
    const result = await deps.run(binary, args, options);
    if (result.code !== 0) throw new Error("Docker image cleanup failed");
    return result.stdout.trim();
  };
  const prune = async () => {
    // The CLI's saved context can point to another machine even without DOCKER_HOST.
    const host = await run(["context", "inspect", "--format", "{{.Endpoints.docker.Host}}"]);
    if (!host.startsWith("unix:///") && !host.startsWith("npipe:////./pipe/")) return;
    const docker = (...args: string[]) => run(["--host", host, ...args]);
    const names = await docker("image", "ls", "--format", "{{.Repository}}:{{.Tag}}", REPOSITORY);
    for (const name of names.split(/\r?\n/)) {
      if (!olderComputerImage(name, current) || images.includes(name)) continue;
      // Includes stopped containers and containers created from a different tag of the same image.
      if (await docker("ps", "--all", "--quiet", "--filter", `ancestor=${name}`)) continue;
      await docker("image", "rm", "--no-prune", name);
    }
  };
  await bestEffort("delete old computer images", prune(), options.signal);
}
