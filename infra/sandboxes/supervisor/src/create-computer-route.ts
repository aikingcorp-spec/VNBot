import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { bestEffort, getLogger } from "@rakazo/logging";
import type Docker from "dockerode";
import type { Context } from "hono";
import { z } from "zod";
import { computerGpuMatches, resolveComputerGpu } from "./computer-gpu.js";
import {
  computerLocaleFields,
  computerLocaleMatches,
  resolveComputerLocale,
} from "./computer-locale.js";
import {
  assertComputerMountSources,
  COMPUTER_GID,
  COMPUTER_IMAGE,
  COMPUTER_UID,
  COMPUTER_USER,
  computerBridgeNameFor,
  computerBrowserProxyPacMatches,
  computerComputeGpusMatch,
  computerDnsMatches,
  computerHomeStorage,
  computerMountsMatch,
  computerNetworkNameFor,
  computerNetworkOwnerFor,
  containerCreateOptions,
  containerNameFor,
  containerNetworkName,
  controlPortPublicationMatches,
  homeVolumeMatches,
  hostComputerUser,
  resolveSpaceComputerLimit,
} from "./computer-spec.js";
import {
  computerBrowserProxyPacUrl,
  computerComputeGpus,
  computerDns,
  computerGpu,
  computerImage,
  computerMounts,
  controlViaLoopback,
  dataDir,
  docker,
  inspectSupervisorContainer,
  screenNetworkMode,
} from "./context.js";
import { computerEgressMode, ensureComputerEgress } from "./egress.js";
import { assertComputerHomeWritable } from "./home-ownership.js";
import {
  assertBotHomePath,
  countSpaceContainers,
  findBotContainer,
  isRakazoContainer,
} from "./identity.js";
import { withBotLifecycleLock, withSpaceComputerLock } from "./locks.js";
import {
  computerNetworkName,
  ensureBotNetwork,
  inspectNetworkIfPresent,
  reconnectBotComputer,
  removeUnusedComputerNetwork,
} from "./networks.js";
import { logRequestFailure } from "./request-failures.js";
import { forgetRemovedComputerScreens } from "./screens.js";
import {
  assertRequestIdentity,
  createComputerWithNameRetry,
  removeOwnedComputer,
} from "./supervisor-logic.js";

/** The bot, Space, and screen a request acts for, as the API sends them. */
export function identityHeaders(c: Context) {
  return {
    botId: c.req.header("x-rakazo-bot-id"),
    spaceId: c.req.header("x-rakazo-space-id"),
    screenId: c.req.header("x-rakazo-screen-id"),
    screenLeaseId: c.req.header("x-rakazo-screen-lease-id"),
  };
}

export async function createComputerRoute(c: Context) {
  const headers = identityHeaders(c);
  const body = z
    .object({
      botId: z.string().min(1),
      homePath: z.string().min(1),
      spaceId: z.string().min(1),
      ...computerLocaleFields,
    })
    .parse(await c.req.json());
  const locale = resolveComputerLocale(body);
  try {
    assertRequestIdentity(headers.botId, headers.spaceId, {
      botId: body.botId,
      spaceId: body.spaceId,
    });
    if (c.req.header("x-rakazo-async-image") === "1") {
      const current = computerImage.status();
      if (
        current.phase === "checking" ||
        current.phase === "building" ||
        current.phase === "pulling"
      ) {
        return c.json({ status: "preparing_image", progress: current }, 202);
      }
      if (!(await computerImage.isPresent())) {
        return c.json({ status: "preparing_image", progress: computerImage.startEnsure() }, 202);
      }
    }
    return await withBotLifecycleLock(body.botId, async () => {
      await ensureComputerEgress();
      // Docker resolves the render node anew on every start, so check it again now.
      const gpu = computerGpu && resolveComputerGpu();
      const runtimeInfo = await inspectSupervisorContainer();
      // A containerized supervisor's host paths (data directory, Docker socket) are known only now.
      assertComputerMountSources(
        computerMounts,
        (runtimeInfo?.Mounts ?? []).map((mount) => mount.Source),
      );
      const networkMode = computerNetworkName(body.botId, runtimeInfo);
      const networkOwner = computerNetworkOwnerFor(dataDir, runtimeInfo);
      const serviceHomePath = path.resolve(body.homePath);
      assertBotHomePath(serviceHomePath, body.botId);
      const hostUid = process.getuid?.();
      const hostGid = process.getgid?.();
      // The API normally creates the home. A non-root standalone supervisor may
      // do so as the same user, but a root supervisor must never create or chown
      // user-controlled paths at runtime; Compose data-init handles legacy data.
      if (hostUid !== 0) await mkdir(serviceHomePath, { recursive: true });
      const storage = await computerHomeStorage(
        serviceHomePath,
        dataDir,
        runtimeInfo,
        async () => (await docker.version()).ApiVersion,
      );
      const computerUser = runtimeInfo ? COMPUTER_USER : hostComputerUser(hostUid, hostGid);
      const existing = await findBotContainer(body.botId, body.spaceId);
      if (existing) {
        const info = await existing.inspect();
        const desired = await docker.getImage(COMPUTER_IMAGE).inspect();
        const controlPublishOk = controlPortPublicationMatches(
          info.HostConfig.PortBindings,
          controlViaLoopback,
        );
        const botNetwork =
          networkMode === computerNetworkNameFor(body.botId) ? networkMode : undefined;
        let endpoint = botNetwork ? info.NetworkSettings?.Networks?.[botNetwork] : undefined;
        let botNetworkInfo =
          botNetwork && (computerEgressMode === "restricted" || !info.State.Running)
            ? await inspectNetworkIfPresent(botNetwork)
            : undefined;
        // An IPv4-only network left by the daemon fallback outlives a crash (no
        // /stop to hand it back). Give it back here — the same safe removal the
        // stop path uses — so the reconnect below recreates it IPv6-first. On a
        // host without IPv6 this costs one failed dual-stack create plus the
        // IPv4 create per resume.
        let recreateForIpv6 = false;
        if (
          computerEgressMode !== "restricted" &&
          botNetwork &&
          endpoint &&
          !info.State.Running &&
          botNetworkInfo &&
          botNetworkInfo.EnableIPv6 !== true
        ) {
          await removeUnusedComputerNetwork(botNetwork, existing.id).catch((error) => {
            getLogger().error("computer network reclaim failed", error);
          });
          recreateForIpv6 = !(await inspectNetworkIfPresent(botNetwork));
          // A partial cleanup may have disconnected the computer yet left the
          // network in place; the cached endpoint would then still match the
          // surviving network and the resume would start with no attachment.
          // Re-read both and reconnect whenever the endpoint is absent or stale.
          endpoint = (await existing.inspect()).NetworkSettings?.Networks?.[botNetwork];
          botNetworkInfo = await inspectNetworkIfPresent(botNetwork);
        }
        // A stop gives the network back after disconnecting the computer, and a
        // network removed or recreated under a stopped computer leaves its endpoint
        // on the old network ID. Either way it rejoins the network before starting:
        // Docker would start it with no network, or not at all.
        const reconnect =
          Boolean(botNetwork) &&
          !info.State.Running &&
          (recreateForIpv6 || !endpoint || botNetworkInfo?.Id !== endpoint.NetworkID);
        // A network created while egress was open keeps a generic br-* bridge
        // the host ruleset does not match, so restricted mode must not resume a
        // computer on it — the replace path rekeys the network instead.
        const restrictedBridgeOk =
          !botNetwork ||
          reconnect ||
          computerEgressMode !== "restricted" ||
          botNetworkInfo?.Options?.["com.docker.network.bridge.name"] ===
            computerBridgeNameFor(body.botId);
        if (
          info.Image === desired.Id &&
          // A named-network container must also still be attached: a network
          // deleted mid-recreate leaves HostConfig.NetworkMode set while
          // NetworkSettings is empty, and resuming that yields no connectivity.
          (!networkMode ||
            (containerNetworkName(info) === networkMode &&
              (reconnect || Boolean(info.NetworkSettings?.Networks?.[networkMode])))) &&
          restrictedBridgeOk &&
          info.Config.User === computerUser &&
          // DNS is fixed when a container is created, so a changed setting replaces it.
          computerDnsMatches(info.HostConfig.Dns, computerDns) &&
          // So are host mounts: an added, changed or removed one replaces the computer.
          computerMountsMatch(info, computerMounts) &&
          // So is the render node with its group.
          computerGpuMatches(info, gpu) &&
          // And GPUs: turning them on or off, or changing the count, replaces it too.
          computerComputeGpusMatch(info.HostConfig.DeviceRequests, computerComputeGpus) &&
          // So are the owner's time zone and language.
          computerLocaleMatches(info.Config.Env, locale) &&
          // And the bot browser's proxy auto-config.
          computerBrowserProxyPacMatches(info.Config.Env, computerBrowserProxyPacUrl) &&
          controlPublishOk &&
          (!storage.homeVolume || homeVolumeMatches(info.HostConfig.Mounts, storage.homeVolume)) &&
          // A computer that cannot rejoin its network is replaced below instead.
          (!reconnect ||
            (await reconnectBotComputer(existing, body.botId, networkOwner, Boolean(endpoint))))
        ) {
          const started = !info.State.Running;
          if (started) await existing.start();
          return c.json({
            id: existing.id,
            image: COMPUTER_IMAGE,
            resumed: true,
            started,
          });
        }
      }

      // Under a space cap, serialize count+create and incompatible replace (remove+create)
      // per space inside the bot lock. Replacements skip the admission check but still
      // take the lock so a temporary free slot cannot be stolen by another bot's create.
      // Lock order is always bot → space; never take a bot lock while holding a space lock.
      const spaceComputerLimit = resolveSpaceComputerLimit();
      const createComputer = async () => {
        if (!existing && spaceComputerLimit > 0) {
          const currentCount = await countSpaceContainers(body.spaceId);
          if (currentCount >= spaceComputerLimit) {
            return c.json(
              { error: `Computer limit reached for space (max: ${spaceComputerLimit})` },
              429,
            );
          }
        }

        // Existing containers with the current image already use the selected user.
        // Before replacing or creating a container, validate its home without
        // privileged filesystem mutations that could escape via concurrent renames.
        // Match hostComputerUser(): missing/root host identity falls back to 1000:1000.
        const effectiveUid =
          runtimeInfo || hostUid === undefined || hostGid === undefined || hostUid === 0
            ? COMPUTER_UID
            : hostUid;
        const effectiveGid =
          runtimeInfo || hostUid === undefined || hostGid === undefined || hostUid === 0
            ? COMPUTER_GID
            : hostGid;
        await assertComputerHomeWritable(serviceHomePath, effectiveUid, effectiveGid);
        const name = containerNameFor(body.botId);
        const createdNetwork =
          screenNetworkMode === "internal"
            ? undefined
            : await ensureBotNetwork(body.botId, networkOwner);
        const options = containerCreateOptions({
          name,
          image: COMPUTER_IMAGE,
          botId: body.botId,
          spaceId: body.spaceId,
          ...storage,
          user: computerUser,
          networkMode,
          controlToken: randomUUID(),
          publishControlPort: controlViaLoopback,
          dns: computerDns,
          mounts: computerMounts,
          gpu,
          computeGpus: computerComputeGpus,
          browserProxyPacUrl: computerBrowserProxyPacUrl,
          locale,
        });
        let container: Docker.Container | undefined;
        const removeNamedComputer = () =>
          removeOwnedComputer(
            docker.getContainer(name),
            (id) => docker.getContainer(id).remove({ force: true }),
            (info) => isRakazoContainer(info, body.botId, body.spaceId),
            forgetRemovedComputerScreens,
          );
        try {
          if (existing) {
            try {
              await existing.remove({ force: true });
            } catch (error) {
              if (!(await removeNamedComputer())) {
                throw new Error("Failed to remove existing computer; name fallback failed", {
                  cause: error,
                });
              }
            }
            forgetRemovedComputerScreens(existing.id);
          }
          container = await createComputerWithNameRetry(
            () => docker.createContainer(options),
            removeNamedComputer,
          );
          await container.start();
        } catch (error) {
          // Never force removal: a lost start response may hide a running computer.
          // Docker also refuses network removal while any endpoint is attached.
          await bestEffort("remove computer after startup failure", container?.remove());
          await bestEffort("remove network after startup failure", createdNetwork?.remove());
          throw error;
        }
        return c.json({
          id: container.id,
          image: COMPUTER_IMAGE,
          resumed: false,
        });
      };

      if (spaceComputerLimit > 0) {
        return await withSpaceComputerLock(body.spaceId, createComputer);
      }
      return await createComputer();
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logRequestFailure(error);
    return c.json({ error: message }, 500);
  }
}
