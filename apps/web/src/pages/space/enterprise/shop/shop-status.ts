// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise

import type { CustomerChannel, CustomerChat } from "@rakazo/contracts";
import { CUSTOMER_WAITING_LIMIT } from "@rakazo/contracts";

export function whoAnswers(
  chat: Pick<CustomerChat, "paused" | "shopOff" | "isNew">,
  channel:
    | (Pick<CustomerChannel, "connected" | "botChanged"> & {
        care: Pick<CustomerChannel["care"], "replies">;
      })
    | undefined,
) {
  if (!channel?.connected) return "disconnected";
  if (chat.shopOff || channel.care.replies === "off") return channel.botChanged ? "changed" : "off";
  if (chat.isNew) return "new";
  if (chat.paused) return "owner";
  return channel.care.replies;
}

export function shopAnswering<
  T extends { canEditCare: boolean; care: Pick<CustomerChannel["care"], "replies"> },
>(channels: readonly T[]) {
  const editable = channels.filter((channel) => channel.canEditCare);
  const silent = editable.filter(({ care }) => care.replies === "off");
  return {
    editable,
    silent,
    answering: silent.length < editable.length,
    allOff: channels.every(({ care }) => care.replies === "off"),
  };
}

/** A lost response may follow a committed change. Re-read the list even for a partial result. */
export async function decideCustomers(
  picked: readonly { id: string }[],
  decide: (id: string) => Promise<unknown>,
) {
  let changed = 0;
  for (const { id } of picked) {
    try {
      await decide(id);
    } catch {
      break;
    }
    changed++;
  }
  return { changed, total: picked.length };
}

export function waitingCount(actions: readonly { status: string }[]) {
  const waiting = actions.filter(({ status }) => status === "pending").length;
  return waiting > CUSTOMER_WAITING_LIMIT ? `${CUSTOMER_WAITING_LIMIT}+` : waiting;
}
