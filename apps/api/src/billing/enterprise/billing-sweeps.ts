// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import { prepaidConfig } from "@rakazo/contracts/commerce-config.server";
import type { PrismaClient } from "@rakazo/db";
import {
  expireTrialLimitData,
  hasTrialHashKey,
  reportDailyTrialStarts,
  scrubLegacyTrialGrants,
} from "@rakazo/db";
import { getLogger } from "@rakazo/logging";
import { sendReferralEmails } from "../../email/referral-email.js";
import { startPeriodicSweep } from "../../http/periodic-sweep.js";

/** Starts the recurring billing work this deployment offers. Returns how to stop it. */
export function startBillingSweeps(
  prisma: PrismaClient,
  options: {
    referralEmails?: Omit<Parameters<typeof sendReferralEmails>[0], "prisma">;
    phoneTrials: boolean;
  },
) {
  const { referralEmails, phoneTrials } = options;
  if (phoneTrials && prepaidConfig()?.trial.startLimits && !hasTrialHashKey())
    getLogger().warn("PHONE_TRIAL_HASH_KEY is not set, so trial history keeps readable phones");
  const stops = [
    referralEmails &&
      startPeriodicSweep(sendReferralEmails({ prisma, ...referralEmails }), referralEmails.onError),
    phoneTrials &&
      startPeriodicSweep(
        async () => {
          await expireTrialLimitData(prisma);
          await reportDailyTrialStarts(prisma);
          await scrubLegacyTrialGrants(prisma);
        },
        (error) => getLogger().error("trial limit data maintenance failed", error),
        60_000,
      ),
  ];
  return () => Promise.all(stops.map((stop) => stop && stop()));
}
