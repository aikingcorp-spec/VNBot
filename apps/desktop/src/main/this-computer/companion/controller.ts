import { release, userInfo } from "node:os";
import path from "node:path";
import { stagingUserDataDir } from "../../public-distribution.js";
import { nativeStackEligible } from "../mac-runtime.js";
import { NativeStackController, nativeProfileInUse } from "../native-stack.js";
import { localRegistration } from "./auth.js";
import type { Host } from "./protocol.js";

/** No renderer-supplied paths, URLs, download overrides or Docker migrations. */
export async function createHost(resourcesPath: string): Promise<Host | null> {
  if (!nativeStackEligible({ platform: process.platform, arch: process.arch, release: release() }))
    return null;
  const user = userInfo();
  if (user.uid === 0) return null;
  const appData = path.join(user.homedir, "Library", "Application Support");
  const issuerPin = process.env.RAKAZO_IDENTITY_PIN;
  const staging = stagingUserDataDir(
    { RAKAZO_IDENTITY_PIN: issuerPin, RAKAZO_CLOUD_URL: process.env.RAKAZO_CLOUD_URL },
    appData,
    path.join,
  );
  return createProfileHost({
    profile: staging ?? path.join(appData, "VNBot"),
    bundle: path.join(resourcesPath, "..", "native"),
    issuerPin,
    env: { HOME: user.homedir, TMPDIR: process.env.TMPDIR },
    onState() {},
  });
}

export async function createProfileHost(
  input: ConstructorParameters<typeof NativeStackController>[0],
): Promise<Host | null> {
  if (await nativeProfileInUse(input.profile)) return null;
  const controller = new NativeStackController(input);
  return {
    async start() {
      if (controller.state().phase !== "ready" && (await controller.start()).phase !== "ready")
        return null;
      return (await controller.matchesDesiredStack()) ? controller.webUrl() : null;
    },
    async registration(account, signal) {
      if (controller.state().phase !== "ready") return "failed";
      const token = controller.stackToken();
      if (!token || signal.aborted) return "failed";
      return localRegistration(
        controller.webUrl(),
        "native",
        token,
        account,
        AbortSignal.any([signal, AbortSignal.timeout(20_000)]),
      );
    },
    async stop() {
      await controller.stop();
    },
  };
}
