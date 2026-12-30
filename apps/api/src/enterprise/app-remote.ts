// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import path from "node:path";
import { createRemoteAccessProvider } from "@rakazo/adapters";
import type { Edition } from "@rakazo/auth";
import { emailEdition } from "@rakazo/auth";
import {
  REMOTE_OFFLINE_AFTER_MS,
  remoteSeatPolicy,
  unavailableRemoteAccessProvider,
} from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import { listRemoteHosts, runAsSystem, setRemoteHost } from "@rakazo/db";
import { bestEffort, getLogger } from "@rakazo/logging";
import type { AppEnv } from "../env.js";
import { soleSignedInAccount, startLocalPresence } from "../local-presence.js";
import { createConnectorTokenHold } from "./connector-tokens.js";
import { startRemoteConnector } from "./remote-connector.js";
import { resolveConnectorExecutable } from "./remote-connector-binary.js";
import { presentLocalComputer, remoteProviderForDeployment } from "./remote-presence.js";
import { createRemoteRegistryClient } from "./remote-registry-client.js";

export function startRemoteAccess(env: AppEnv, prisma: PrismaClient) {
  const localIdentity = env.identityExchange?.kind === "local" ? env.identityExchange : undefined;
  const issuerIdentity = env.identityExchange?.kind === "issuer" ? env.identityExchange : undefined;
  const localDeviceId = localIdentity?.deviceId;
  const connectorTokens = createConnectorTokenHold();
  const configuredRemote =
    issuerIdentity && env.remoteAccess
      ? createRemoteAccessProvider({
          accountId: env.remoteAccess.accountId,
          zoneId: env.remoteAccess.zoneId,
          apiToken: env.remoteAccess.apiToken,
          nameSuffix: env.remoteAccess.nameSuffix,
          onRunToken: ({ objectId, runToken }) => connectorTokens.put(objectId, runToken),
        })
      : undefined;
  const remoteProvider = configuredRemote
    ? {
        provision: configuredRemote.provision.bind(configuredRemote),
        release: async (input: { objectId: string }) => {
          connectorTokens.delete(input.objectId);
          await configuredRemote.release(input);
        },
      }
    : undefined;
  const deployedRemote =
    remoteProviderForDeployment({ localDeviceId, configured: remoteProvider }) ??
    unavailableRemoteAccessProvider();
  const releaseAccountRemote = async (accountId: string) => {
    const now = new Date();
    const portal = await listRemoteHosts(prisma, deployedRemote, { accountId, now });
    for (const device of portal.devices) {
      if (!device.remoteEnabled) continue;
      await setRemoteHost(prisma, deployedRemote, remoteSeatPolicy(), {
        accountId,
        deviceId: device.deviceId,
        enabled: false,
        confirmed: true,
        now,
      });
    }
  };
  // Only the central service can grant an AIKING tunnel to its owner.
  const managesTeamTunnels = Boolean(issuerIdentity || (env.emailAllowlist && !localDeviceId));
  const accountEdition = async (userId: string): Promise<Edition | null> => {
    if (!managesTeamTunnels) return "team";
    const user = await runAsSystem("read an account's edition", () =>
      prisma.user.findUnique({ where: { id: userId }, select: { email: true } }),
    );
    return user ? emailEdition(prisma, user.email, "team-only") : null;
  };
  const remoteRegistry =
    localIdentity?.devicePrivateKey && localDeviceId
      ? createRemoteRegistryClient({
          origin: new URL(localIdentity.centralAuthUrl).origin,
          deviceId: localDeviceId,
          privateKey: localIdentity.devicePrivateKey,
          // The native web host serves the UI and proxies API/WebSocket requests.
          originService: env.webOrigin,
        })
      : undefined;
  const remoteConnector = localDeviceId
    ? startRemoteConnector({
        executable: () =>
          resolveConnectorExecutable({
            toolsDir: path.join(env.dataDir, "tools"),
            override: process.env.RAKAZO_REMOTE_CONNECTOR,
          }),
        onError: (error) => getLogger().error("remote access connector unavailable", error),
        onStop: () => {
          void bestEffort("update remote computer presence", remoteRegistry?.present(true));
        },
      })
    : undefined;
  const adoptConnector = (token: string | undefined) => {
    if (!remoteConnector) return;
    if (token) remoteConnector.adopt(token);
    else remoteConnector.stop();
  };
  const seenRemoteNonces = new Map<string, number>();
  const localPresence = localDeviceId
    ? startLocalPresence({
        intervalMs: Math.floor(REMOTE_OFFLINE_AFTER_MS / 4),
        leading: true,
        signedInAccount: () => soleSignedInAccount(prisma),
        accountStillSignedIn: async (id) => (await soleSignedInAccount(prisma)) === id,
        onSignedOut: () => remoteConnector?.stop(),
        present: async (accountId) => {
          if (remoteRegistry) {
            const result = await remoteRegistry.present(remoteConnector?.failed());
            adoptConnector(result.connectorToken);
            return result.portal;
          }
          return presentLocalComputer(prisma, deployedRemote, localDeviceId, accountId);
        },
        onError: (error) => getLogger().error("local remote presence failed", error),
      })
    : undefined;
  return {
    localDeviceId,
    localPresence,
    remoteProvider,
    remoteRegistry,
    accountEdition,
    adoptConnector,
    issuerIdentity,
    localIdentity,
    seenRemoteNonces,
    deployedRemote,
    connectorTokens,
    remoteConnector,
    releaseAccountRemote,
  };
}
