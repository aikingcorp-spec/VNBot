// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import { runAsSystem } from "@rakazo/db";
import { adminSelect, isVerifiedAdmin } from "../../../auth/admins.js";
import {
  closeCloudOperations,
  replaceOperationsCode,
} from "../../../auth/enterprise/cloud-operations-security.js";
import { notifyCloudOperationsChange } from "../../../auth/enterprise/cloud-operations-signals.js";
import type { AdminCommand } from "../admin-command.js";
import { AdminCommandError } from "../admin-command.js";

export const cloudOperationsEnroll: AdminCommand = {
  path: ["cloud-operations", "enroll-admin"],
  usage: "<email> --confirm",
  flags: ["confirm"],
  parse: ([email, ...rest], flags) =>
    !email || rest.length || !flags.confirm
      ? null
      : async ({ prisma, env, realtime }) => {
          const target = email.trim().toLowerCase();
          const user = await prisma.user.findUnique({
            where: { email: target },
            select: adminSelect,
          });
          if (!isVerifiedAdmin(env.adminEmails ?? [], user))
            throw new AdminCommandError(
              "Không tìm thấy quản trị viên đang hoạt động với email đã xác minh.",
            );
          const code = await runAsSystem(
            "server command issues a Cloud operations code to an active admin",
            () => prisma.$transaction((tx) => replaceOperationsCode(tx, target)),
          );
          await notifyCloudOperationsChange(realtime);
          return { text: code, json: { code } };
        },
};

export const cloudOperationsClose: AdminCommand = {
  path: ["cloud-operations", "close"],
  usage: "--confirm",
  flags: ["confirm"],
  parse: (args, flags) =>
    args.length || !flags.confirm
      ? null
      : async ({ prisma, realtime }) => {
          await closeCloudOperations(prisma);
          await notifyCloudOperationsChange(realtime);
          return {
            text: "Đã đóng mục vận hành VNBot và thu hồi tất cả thiết bị đã đăng ký.",
            json: { closed: true },
          };
        },
};
