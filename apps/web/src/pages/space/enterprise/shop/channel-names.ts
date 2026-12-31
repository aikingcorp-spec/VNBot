// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import { useLingui } from "@lingui/react/macro";
import type { CustomerChannel } from "@rakazo/contracts";
import { messagingProviderName, shopChannelName } from "@rakazo/core";

/**
 * What the owner calls each account customers write to. Two of a kind are numbered in the order
 * they were connected, so no two read the same; one disconnected since says so.
 */
export function useChannelNames(channels: readonly CustomerChannel[]) {
  const { t } = useLingui();
  const kindOf = (channel: CustomerChannel) =>
    channel.way === "personal" ? t`Personal Zalo` : shopChannelName(channel);
  return ({ id, provider }: Pick<CustomerChannel, "id" | "provider">) => {
    const channel = channels.find((entry) => entry.id === id);
    if (!channel) {
      const app = messagingProviderName(provider.replace(/~.*/, ""));
      return t`${app}, disconnected`;
    }
    const kind = kindOf(channel);
    const alike = channels.filter((entry) => kindOf(entry) === kind);
    return alike.length > 1 ? `${kind} ${alike.indexOf(channel) + 1}` : kind;
  };
}
