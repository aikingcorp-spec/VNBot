// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import type { CustomerChannel, CustomerChat } from "@rakazo/contracts";

export function whoAnswers(
  chat: Pick<CustomerChat, "paused" | "shopOff" | "isNew">,
  channel: { connected: boolean; care: Pick<CustomerChannel["care"], "replies"> } | undefined,
) {
  if (!channel?.connected) return "disconnected";
  if (chat.shopOff || channel.care.replies === "off") return "off";
  if (chat.isNew) return "new";
  if (chat.paused) return "owner";
  return channel.care.replies;
}
