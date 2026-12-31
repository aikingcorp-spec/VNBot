// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import { bestEffort } from "@rakazo/logging";
import type { RouterDeps } from "../../router.js";
import { adminRecipients } from "../admins.js";

export async function notifyCloudRoleChanged(deps: RouterDeps, target: string) {
  if (!deps.email) return;
  const email = deps.email;
  const recipients = await adminRecipients(deps.prisma, deps.env.adminEmails ?? []);
  await Promise.all(
    Array.from(recipients, (to) =>
      bestEffort(
        "send Cloud operations role email",
        email.send({
          to,
          subject: "Quyền vận hành VNBot đã thay đổi",
          text: `Quyền vào mục vận hành VNBot của ${target} vừa được cấp hoặc thay đổi. Xem danh sách người được vào tại ${new URL("/admin/cloud/grants", deps.env.webOrigin).href}`,
        }),
      ),
    ),
  );
}

export async function notifyCloudDeviceEnrolled(deps: RouterDeps, to: string) {
  await deps.email?.send({
    to,
    subject: "Thiết bị mới cho mục vận hành VNBot",
    text: "Một thiết bị vừa được đăng ký để vào mục vận hành VNBot. Nếu bạn không đăng ký thiết bị này, hãy liên hệ quản trị viên máy chủ.",
  });
}
