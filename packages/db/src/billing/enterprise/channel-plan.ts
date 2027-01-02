// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import { prepaidConfig } from "@rakazo/contracts/commerce-config.server";
import type { PrismaClient } from "../../database/client.js";
import { runAsSystem } from "../../database/row-security.js";
import {
  activeFreeByokTier,
  deploymentRequiresModelPlan,
  effectiveBillingStatus,
  MODEL_ACCESS_SELECT,
  organizationModelAccess,
} from "../billing.js";
import { prepaidRetentionEndsAt } from "./prepaid.js";

type ChannelPlan = {
  organizationId: string;
  /** The plan or trial is over, so nothing answers customers until it is renewed. */
  ended: boolean;
  /** How many personal Zalo accounts the organization may keep connected; no limit when absent. */
  personalZalo?: number;
  /** Days without a customer after which a trial's personal account is signed out. */
  idleZaloDays?: number;
  /** When an ended plan's data is no longer kept. */
  dataKeptUntil: Date | null;
};

/** What a Space's plan carries of the chat accounts that answer its customers. */
export async function spaceChannelPlan(
  prisma: PrismaClient,
  spaceId: string,
  now = new Date(),
): Promise<ChannelPlan> {
  const { organizationId, organization } = await prisma.space.findUniqueOrThrow({
    where: { id: spaceId },
    select: {
      organizationId: true,
      organization: {
        select: {
          modelCredits: {
            select: {
              ...MODEL_ACCESS_SELECT.modelCredits.select,
              freeByokTiers: { select: { tier: true, expiresAt: true } },
            },
          },
          billing: {
            select: {
              ...MODEL_ACCESS_SELECT.billing.select,
              byokTier: true,
              paidAt: true,
              retentionEndsAt: true,
            },
          },
        },
      },
    },
  });
  if (!(await deploymentRequiresModelPlan(prisma)))
    return { organizationId, ended: false, dataKeptUntil: null };
  const { billing, modelCredits } = organization;
  const dataKeptUntil = prepaidRetentionEndsAt(billing);
  if (!organizationModelAccess(organization, now))
    return { organizationId, ended: true, dataKeptUntil };
  const status = effectiveBillingStatus(billing, now);
  const config = prepaidConfig();
  if (status === "trialing")
    return {
      organizationId,
      ended: false,
      personalZalo: config?.trial.personalZalo,
      idleZaloDays: billing?.paidAt ? undefined : config?.trial.idleZaloDays,
      dataKeptUntil,
    };
  const tier = activeFreeByokTier(modelCredits, status, now)?.tier ?? billing?.byokTier;
  const plan = !tier || tier === "standard" ? config?.standard : config?.pro;
  return { organizationId, ended: false, personalZalo: plan?.personalZalo, dataKeptUntil };
}

export function personalZaloOf(organizationId: string) {
  return { provider: "zalo", channelWay: "personal", space: { organizationId } };
}

/** The worker and the shop must agree on which accounts the plan still carries. */
export async function zaloPlanHolds(
  prisma: PrismaClient,
  spaceId: string,
  rows: readonly { id: string; channelWay: string | null }[],
) {
  const held = new Map<string, "plan_ended" | "plan_limit">();
  if (!rows.length) return held;
  return runAsSystem("check the plan of a channel", async () => {
    const plan = await spaceChannelPlan(prisma, spaceId);
    if (plan.ended) {
      for (const row of rows) held.set(row.id, "plan_ended");
    } else if (
      plan.personalZalo !== undefined &&
      rows.some((row) => row.channelWay === "personal")
    ) {
      const first = await prisma.messagingInstallation.findMany({
        where: personalZaloOf(plan.organizationId),
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        take: plan.personalZalo,
        select: { id: true },
      });
      const allowed = new Set(first.map((row) => row.id));
      for (const row of rows)
        if (row.channelWay === "personal" && !allowed.has(row.id)) held.set(row.id, "plan_limit");
    }
    return held;
  });
}
