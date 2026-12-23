import type { BillingProvider, PhoneVerificationSender } from "@rakazo/adapter-kit";
import {
  emulatedZbsSender,
  LogPhoneVerificationSender,
  ZbsSender,
  zbsTokenSource,
} from "@rakazo/adapters";
import type { PrismaClient } from "@rakazo/db";
import type { AppEnv } from "../env.js";
import type { PhoneTrialDeps } from "./prepaid-billing.js";
import { configuredTrialDeviceCheck } from "./trial-device.js";

export async function configurePhoneTrial(
  env: AppEnv,
  prisma: PrismaClient,
  billingProvider: BillingProvider | undefined,
  override: PhoneVerificationSender | undefined,
): Promise<PhoneTrialDeps> {
  const phoneVerification = override ?? configuredSender(env, prisma);
  const trialDevice =
    phoneVerification &&
    billingProvider?.describe().capabilities.prepaid &&
    env.identityExchange?.kind !== "local"
      ? await configuredTrialDeviceCheck(env, prisma)
      : undefined;
  return { ...env.phoneVerificationLimits, phoneVerification, trialDevice };
}

function configuredSender(env: AppEnv, prisma: PrismaClient) {
  const delivery = env.phoneDelivery;
  if (delivery?.provider === "zalo-zbs") {
    return new ZbsSender({
      ...delivery,
      token: zbsTokenSource({ ...delivery, prisma, encryptionKey: env.encryptionKey }),
    });
  }
  if (delivery?.provider === "emulator") return emulatedZbsSender(delivery);
  if (env.phoneVerificationLogEnabled) return new LogPhoneVerificationSender();
}
