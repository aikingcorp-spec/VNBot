// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import type {
  BillingProvider,
  PhoneVerificationSender,
  RealtimeFanout,
  TransactionalEmailProvider,
} from "@rakazo/adapter-kit";
import {
  emulatedZbsSender,
  LogPhoneVerificationSender,
  ZbsSender,
  zbsTokenSource,
} from "@rakazo/adapters";
import type { PrismaClient } from "@rakazo/db";
import { cloudOperationsChangesScope, publishSpaceChange } from "@rakazo/db";
import { bestEffort } from "@rakazo/logging";
import { adminRecipients } from "../../auth/admins.js";
import type { AppEnv } from "../../env.js";
import type { PhoneTrialDeps } from "./prepaid-billing.js";
import { configuredTrialDeviceCheck } from "./trial-device.js";

export async function configurePhoneTrial(
  env: AppEnv,
  prisma: PrismaClient,
  billingProvider: BillingProvider | undefined,
  {
    override,
    email,
    realtime,
  }: {
    override?: PhoneVerificationSender;
    email?: TransactionalEmailProvider;
    realtime?: RealtimeFanout;
  },
): Promise<PhoneTrialDeps> {
  const phoneVerification = override ?? configuredSender(env, prisma);
  const trialDevice =
    phoneVerification &&
    billingProvider?.describe().capabilities.prepaid &&
    env.identityExchange?.kind !== "local"
      ? await configuredTrialDeviceCheck(env, prisma)
      : undefined;
  return {
    ...env.phoneVerificationLimits,
    phoneVerification,
    trialDevice,
    onCloudOperationsChanged: () =>
      publishSpaceChange(realtime, cloudOperationsChangesScope, "cloudOperations"),
    ...(email && {
      async phoneVerificationBudgetAlert() {
        const recipients = await adminRecipients(prisma, env.adminEmails);
        await Promise.all(
          Array.from(recipients, (to) =>
            bestEffort(
              "send phone verification budget email",
              email.send({
                to,
                subject: "VNBot đã dùng 80% lượt gửi mã hôm nay",
                text:
                  "Lượt gửi mã xác nhận số điện thoại của VNBot đã đạt 80% giới hạn hôm nay. Xem số lượt gửi tại " +
                  new URL("/admin/cloud", env.webOrigin).href,
              }),
            ),
          ),
        );
      },
    }),
  };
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
