// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import { Trans, useLingui } from "@lingui/react/macro";
import type { CustomerCare, CustomerChannel } from "@rakazo/contracts";
import { Button } from "@rakazo/ui-web";
import { Notice } from "../../../../components/Notice";
import { useSave, useSpaceQueries } from "../../../../lib/query/query";

/** Why a new bot or connection answers nobody yet, and the one way to let it. */
export function BotChanged({ channel, name }: { channel: CustomerChannel; name: string }) {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const turnOn = useSave({
    save: (replies: CustomerCare["repliesWhenOn"], client) =>
      client.messaging.customers.saveCare({ channelId: channel.id, care: { replies } }),
    stale: [queries.messaging.customers.key()],
    failed: t`Could not save`,
  });
  const { botName } = channel;
  return (
    <Notice tone="warning" className="mx-4 mt-4">
      <Trans>
        The bot or its connection for {name} was changed, so {botName} does not answer customers
        there until you turn replies on. Then choose again the customers you answer yourself.
      </Trans>{" "}
      <Button
        variant="link"
        size="xs"
        disabled={turnOn.pending}
        onClick={() => turnOn.run(channel.care.repliesWhenOn)}
      >
        <Trans>Turn replies on</Trans>
      </Button>
    </Notice>
  );
}
