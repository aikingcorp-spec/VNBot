import type { SandboxTypeEnum } from "@boatdev/sdk";
import type { ComputerSize, DevSandboxSize } from "@rakazo/contracts";
import type { ComputerProviderDefinition } from "../../../computers/computer-provider-descriptor.js";
import { linuxComputerBrowsers } from "../../../computers/computer-provider-descriptor.js";

const BOAT_MACHINE_TYPES: Record<ComputerSize, SandboxTypeEnum> = {
  small: "small",
  standard: "default",
  large: "large",
  xlarge: "xlarge",
};

export function boatDevSandboxMachineType(size: DevSandboxSize): SandboxTypeEnum {
  return BOAT_MACHINE_TYPES[size];
}

export function boatDevSandboxSize(type: SandboxTypeEnum | null | undefined): DevSandboxSize {
  return type === "default" ? "standard" : type === "large" || type === "xlarge" ? type : "small";
}

/** Trial organizations run standard computers on Boat's half-price small machine (2 vCPU, 4 GB). */
export function boatMachineType(
  size: ComputerSize | undefined,
  trial?: boolean,
): SandboxTypeEnum | undefined {
  if (!size) return undefined;
  if (size === "standard" && trial) return "small";
  return BOAT_MACHINE_TYPES[size];
}

export function boatComputerSize(
  type: SandboxTypeEnum | null | undefined,
  requested?: ComputerSize,
): ComputerSize | undefined {
  return type === "default" || (type === "small" && requested === "standard")
    ? "standard"
    : type === "small" || type === "large" || type === "xlarge"
      ? type
      : undefined;
}

export const boatComputer: ComputerProviderDefinition = {
  capabilities: {
    browsers: linuxComputerBrowsers,
    terminal: true,
    inPlaceUpdate: true,
    forceRestart: true,
    nativeShell: false,
    runsOnUserMachine: false,
    screen: { width: 1920, height: 1080 },
    serverHomeMount: "never",
    streamedWorkspaceArchive: true,
    systemdOnResume: true,
    serverOwnsStoredTeamHome: true,
    storedHomeIsBackup: false,
    readStoppedFiles: true,
    sizedUsage: true,
    smallComputer: { vcpus: 2, memoryGb: 4, hourlyCostMicros: 18_000 },
    browserVmMemory: true,
    remoteDiskMount: "in-guest",
    devSandboxes: true,
  },
  env: {
    boatApiKey: { name: "BOAT_API_KEY", required: true },
    boatApiUrl: { name: "BOAT_API_URL" },
    boatOAuthClientId: { name: "BOAT_OAUTH_CLIENT_ID" },
    boatOAuthClientSecret: { name: "BOAT_OAUTH_CLIENT_SECRET" },
  },
  settings: {
    displayName: "Boat",
    perAccount: true,
    fields: [
      { key: "apiKey", option: "boatApiKey", label: "API key", kind: "secret" },
      { key: "apiUrl", option: "boatApiUrl", label: "API URL", kind: "url" },
    ],
    async verifyConnection(values, signal) {
      const { verifyBoatConnection } = await import("./boat-client.js");
      await verifyBoatConnection(values, signal);
    },
    signIn: {
      authorizeUrl: "https://boat.dev/api/boat/oauth2/authorize",
      tokenUrl: "https://boat.dev/api/boat/oauth2/token",
      revokeUrl: "https://boat.dev/api/boat/oauth2/revoke",
      // Deleting is limited to sandboxes Rakazo created; nothing else in the account is touched.
      scopes: [
        "sandbox.read",
        "sandbox.create",
        "sandbox.resume",
        "sandbox.update",
        "sandbox.stop",
        "sandbox.delete-own",
        "exec",
        "file.read",
        "file.write",
        "desktop",
        "host",
        "snapshot.read",
        "snapshot.write",
      ],
      clientId: "boatOAuthClientId",
      clientSecret: "boatOAuthClientSecret",
      credential: "boatApiKey",
    },
  },
  async create(opts) {
    const { BoatSandboxProvider } = await import("./boat-sandbox.js");
    return new BoatSandboxProvider({
      apiKey: opts.accessToken ?? opts.boatApiKey!,
      apiUrl: opts.boatApiUrl,
      publicUrlsOnly: opts.publicUrlsOnly,
      unreferencedMachines: opts.unreferencedMachines,
    });
  },
};
