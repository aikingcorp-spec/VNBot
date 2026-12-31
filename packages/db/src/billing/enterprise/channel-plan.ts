// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import { prepaidConfig } from "@rakazo/contracts/commerce-config.server";
import type { PrismaClient } from "../../database/client.js";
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
