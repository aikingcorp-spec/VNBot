// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import type { Actor, RemotePortal } from "@rakazo/contracts";
import { remoteSeatPolicy, unavailableRemoteAccessProvider } from "@rakazo/core";
import {
  isOwnerRole,
  listRemoteHosts,
  noteRemoteHeartbeat,
  organizationRole,
  registerRemoteHost,
  revokeRemoteDeviceKey,
  revokeRemoteHostMember,
  runAsSystem,
  setRemoteHost,
} from "@rakazo/db";
import {
  localRemoteActor,
  pinnedRegistrationId,
  presentLocalComputer,
  remoteProviderForDeployment,
} from "../../../enterprise/remote-presence.js";
import { remoteOwnerId } from "../../../local-presence.js";
import type { RouterDeps } from "../../../router.js";
import type { RouterContext } from "../../context.js";

function policyOf(env: RouterDeps["env"] | undefined) {
  return remoteSeatPolicy({
    accountSeats: env?.remoteAccountSeats,
    pilotCap: env?.remotePilotCap,
  });
}

function adopt(deps: RouterDeps, token: string | undefined) {
  if (token) deps.adoptConnector?.(token);
  else deps.adoptConnector?.(undefined);
}

export function remoteHostRoutes(ctx: RouterContext) {
  const { deps, authed } = ctx;
  const provider =
    remoteProviderForDeployment({
      localDeviceId: deps.localDeviceId,
      configured: deps.remoteAccess,
    }) ?? unavailableRemoteAccessProvider();
  const registry = deps.localDeviceId ? deps.remoteRegistry : undefined;
  const actorOnHost = async (accountId: string) =>
    localRemoteActor({
      localDeviceId: deps.localDeviceId,
      owner: deps.localDeviceId ? (await remoteOwnerId(deps.prisma)) === accountId : false,
    });
  const onThisMachine = (portal: RemotePortal): RemotePortal => ({
    ...portal,
    devices: portal.devices.map((device) => ({
      ...device,
      isCurrent: device.deviceId === deps.localDeviceId && !device.invited,
    })),
  });
  const hidden = { kind: "unavailable" as const, devices: [] };
  const denied = { kind: "conflict" as const, changed: false, portal: hidden };
  async function memberStatus(actor: Actor): Promise<RemotePortal> {
    if (!registry || !deps.localDeviceId) return hidden;
    const membership = await deps.prisma.spaceMember.findUnique({
      where: { spaceId_userId: { spaceId: actor.spaceId, userId: actor.userId } },
      select: { role: true, member: { select: { role: true } } },
    });
    if (!membership) return hidden;
    const managesSpace = isOwnerRole(membership.role);
    const managesOrganization = organizationRole(membership.member.role) !== "member";
    if (!managesSpace && !managesOrganization) return hidden;
    const { portal } = await registry.list();
    const inviteHostReady = portal.devices.some(
      (device) =>
        device.deviceId === deps.localDeviceId &&
        !device.invited &&
        device.remoteEnabled &&
        device.state === "ready",
    );
    return {
      ...hidden,
      ...(managesOrganization && { edition: portal.edition }),
      ...(managesSpace && { inviteHostReady }),
    };
  }
  const listed = async (accountId: string, now: Date) => {
    const edition = deps.accountEdition ? await deps.accountEdition(accountId) : undefined;
    const portal = await listRemoteHosts(deps.prisma, provider, {
      accountId,
      now,
      includeOwned: edition === undefined || edition === "team",
    });
    return edition ? { ...portal, edition } : portal;
  };
  return {
    remoteHosts: {
      list: authed.remoteHosts.list.handler(async ({ context }) => {
        const now = new Date();
        const accountId = context.actor.userId;
        if (!deps.localDeviceId) return listed(accountId, now);
        if ((await actorOnHost(accountId)) !== "host") return memberStatus(context.actor);
        if (registry) return onThisMachine((await registry.list()).portal);
        const portal = await presentLocalComputer(
          deps.prisma,
          provider,
          deps.localDeviceId,
          accountId,
        );
        deps.localPresence?.note(accountId);
        return onThisMachine(portal);
      }),
      register: authed.remoteHosts.register.handler(async ({ context, input }) => {
        const accountId = context.actor.userId;
        const now = new Date();
        if ((await actorOnHost(accountId)) === "guest") return denied;
        const deviceId = pinnedRegistrationId(deps.localDeviceId, input.deviceId);
        if (registry) {
          if (!deviceId) {
            const current = await registry.list();
            return { kind: "conflict" as const, changed: false, portal: current.portal };
          }
          const result = await registry.present();
          adopt(deps, result.connectorToken);
          return { kind: "registered" as const, changed: false, portal: result.portal };
        }
        if (!deviceId) {
          const portal = await listRemoteHosts(deps.prisma, provider, { accountId, now });
          return { kind: "conflict" as const, changed: false, portal };
        }
        return registerRemoteHost(deps.prisma, { accountId, deviceId, now });
      }),
      set: authed.remoteHosts.set.handler(async ({ context, input }) => {
        const accountId = context.actor.userId;
        const now = new Date();
        if ((await actorOnHost(accountId)) === "guest") return denied;
        if (deps.localDeviceId && input.deviceId !== deps.localDeviceId) return denied;
        if (registry) {
          const result = await registry.set(input.enabled, input.confirmed === true);
          adopt(deps, result.connectorToken);
          return {
            kind: result.kind ?? (input.enabled ? "enabled" : "disabled"),
            changed: result.changed ?? false,
            ...(result.interruptedDeviceId
              ? { interruptedDeviceId: result.interruptedDeviceId }
              : {}),
            ...(result.holders ? { holders: result.holders } : {}),
            portal: onThisMachine(result.portal),
          };
        }
        if (
          input.enabled &&
          deps.accountEdition &&
          (await deps.accountEdition(accountId)) !== "team"
        ) {
          return {
            kind: "conflict" as const,
            changed: false,
            portal: await listed(accountId, now),
          };
        }
        const result = await setRemoteHost(deps.prisma, provider, policyOf(deps.env), {
          accountId,
          deviceId: input.deviceId,
          enabled: input.enabled,
          confirmed: input.confirmed === true,
          now,
        });
        return deps.localDeviceId ? { ...result, portal: onThisMachine(result.portal) } : result;
      }),
      heartbeat: authed.remoteHosts.heartbeat.handler(async ({ context, input }) => {
        const now = new Date();
        const accountId = context.actor.userId;
        if ((await actorOnHost(accountId)) === "guest") return hidden;
        if (registry) {
          const result = await registry.present();
          adopt(deps, result.connectorToken);
          return result.portal;
        }
        if (!deps.localDeviceId) return listRemoteHosts(deps.prisma, provider, { accountId, now });
        const portal = await noteRemoteHeartbeat(deps.prisma, provider, {
          accountId,
          deviceId: deps.localDeviceId,
          error: input.error === true,
          now,
        });
        deps.localPresence?.note(accountId);
        return portal;
      }),
      revoke: authed.remoteHosts.revoke.handler(async ({ context, input }) => {
        const accountId = context.actor.userId;
        const now = new Date();
        if (deps.localDeviceId) {
          if ((await actorOnHost(accountId)) !== "host") return denied;
          const portal = registry
            ? (await registry.list()).portal
            : await listRemoteHosts(deps.prisma, provider, { accountId, now });
          return { kind: "conflict" as const, changed: false, portal };
        }
        const host = deps.prisma.remoteHost?.findUnique
          ? await runAsSystem("check remote host owner before revoking", () =>
              deps.prisma.remoteHost.findUnique({
                where: { deviceId: input.deviceId },
                select: { accountId: true },
              }),
            )
          : null;
        if (host && host.accountId !== accountId) {
          await revokeRemoteHostMember(deps.prisma, { deviceId: input.deviceId, accountId });
          return { kind: "disabled" as const, changed: true, portal: await listed(accountId, now) };
        }
        await revokeRemoteDeviceKey(deps.prisma, { accountId, deviceId: input.deviceId, now });
        return setRemoteHost(deps.prisma, provider, policyOf(deps.env), {
          accountId,
          deviceId: input.deviceId,
          enabled: false,
          confirmed: true,
          now,
        });
      }),
      enter: authed.remoteHosts.enter.handler(async ({ context, input }) => {
        if (!deps.issueRemoteEnter) return { href: null };
        const href = await deps.issueRemoteEnter({
          accountId: context.actor.userId,
          email: context.actor.email,
          deviceId: input.deviceId,
        });
        return { href };
      }),
    },
  };
}
