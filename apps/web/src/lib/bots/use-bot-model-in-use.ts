import type { Bot } from "@rakazo/contracts";
import { botModelKey } from "@rakazo/core";
import { useQuery } from "@tanstack/react-query";
import { useSpaceQueries } from "../query/query";
import { useSpaceRpc } from "../query/space-rpc";

/** What answers in place of the bot's own model. A newly picked model asks again. */
export function useBotModelInUse(bot: Bot, enabled = true) {
  const rpc = useSpaceRpc();
  const queries = useSpaceQueries();
  const input = { botId: bot.id };
  return useQuery({
    queryKey: [...queries.bots.backupInUse.queryKey({ input }), botModelKey(bot)],
    queryFn: () => rpc.bots.backupInUse(input),
    enabled,
  }).data;
}
