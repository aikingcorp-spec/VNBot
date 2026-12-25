import type { VoiceStatus } from "@rakazo/contracts";
import type { QueryClient } from "@tanstack/react-query";
import { useQuery } from "@tanstack/react-query";
import type { SpaceQueries } from "../query/query";

/** Why live control cannot start with the voice that applies, one cause per fix. */
export type LiveVoiceBlock =
  | "checking"
  | "unreachable"
  | "callsOff"
  | "noProvider"
  | "noVoice"
  | "notLive"
  | "callModel"
  | "accountVoice"
  | "serverSetup"
  | "allowance";

export type LiveVoiceReadiness = {
  block?: LiveVoiceBlock;
  /** The account voice this call runs on; absent when the voice provider takes it. */
  credentialId?: string;
  /** The Space's own voice settings apply, so those are the ones to change. */
  space: boolean;
};

type Read<T> = { data: T | undefined; isFetching: boolean; isError: boolean };

/**
 * The one place that decides whether live control has a voice. Account voice needs a private bot
 * to speak as, so `withBot` is false for Live started on its own.
 */
export function liveVoiceReadiness(input: {
  callsEnabled: boolean | undefined;
  withBot: boolean;
  status: Read<VoiceStatus>;
  account: Read<{ enabled: boolean; credentialId: string | null }>;
}): LiveVoiceReadiness {
  const { callsEnabled, withBot, status, account } = input;
  const voice = status.data;
  const space = voice?.scope === "space";
  if (callsEnabled === undefined) return { block: "checking", space };
  if (!callsEnabled) return { block: "callsOff", space };
  const credentialId = account.data?.enabled ? account.data.credentialId : null;
  if (withBot && credentialId) return { credentialId, space };
  if (voice?.ready && voice.realtime && !voice.realtimeOnly) return { space };
  // A saved answer may predate the change the person just made in Settings.
  if (status.isFetching || account.isFetching) return { block: "checking", space };
  if (status.isError || (withBot && account.isError)) return { block: "unreachable", space };
  if (!voice) return { block: "checking", space };
  return { block: providerBlock(voice, Boolean(credentialId)), space };
}

function providerBlock(voice: VoiceStatus, accountVoice: boolean): LiveVoiceBlock {
  if (voice.realtimeOnly) return "callModel";
  if (voice.configured && voice.realtime) return "noVoice";
  if (accountVoice) return "accountVoice";
  if (voice.realtimeBlock) return voice.realtimeBlock === "setup" ? "serverSetup" : "allowance";
  return voice.configured ? "notLive" : "noProvider";
}

export function useLiveVoiceReadiness(
  voice: SpaceQueries["voice"],
  options: { callsEnabled: boolean | undefined; withBot: boolean; enabled?: boolean },
  client?: QueryClient,
): LiveVoiceReadiness {
  const { callsEnabled, withBot, enabled } = options;
  const gate = enabled === undefined ? {} : { enabled };
  const status = useQuery({ ...voice.status.queryOptions(), ...gate }, client);
  const account = useQuery({ ...voice.realtime.status.queryOptions(), ...gate }, client);
  return liveVoiceReadiness({ callsEnabled, withBot, status, account });
}
