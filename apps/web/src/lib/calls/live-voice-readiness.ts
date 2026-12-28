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
  | "serverSetup"
  | "allowance";

type LiveVoiceReadiness = {
  block?: LiveVoiceBlock;
  /** The account voice this call runs on; absent when the voice provider takes it. */
  credentialId?: string;
  /** The Space's own voice settings apply, so those are the ones to change. */
  space: boolean;
};

type Read<T> = { data: T | undefined; isFetching: boolean; isError: boolean };

/**
 * The one place that decides whether live control has a voice. The account voice a person chose
 * comes first, as in calls.
 */
export function liveVoiceReadiness(input: {
  callsEnabled: boolean | undefined;
  status: Read<VoiceStatus>;
  account: Read<{ enabled: boolean; credentialId: string | null }>;
}): LiveVoiceReadiness {
  const { callsEnabled, status, account } = input;
  const voice = status.data;
  const space = voice?.scope === "space";
  if (callsEnabled === undefined) return { block: "checking", space };
  if (!callsEnabled) return { block: "callsOff", space };
  const credentialId = account.data?.enabled ? account.data.credentialId : null;
  if (credentialId) return { credentialId, space };
  // Never start on a provider's key while it is unknown whether the account voice was chosen.
  if (!account.data || account.data.enabled || account.isError)
    return {
      block: account.isFetching || (!account.isError && !account.data) ? "checking" : "unreachable",
      space,
    };
  if (voice?.ready && voice.realtime && !voice.realtimeOnly) return { space };
  // A saved answer may predate the change the person just made in Settings.
  if (status.isFetching || account.isFetching) return { block: "checking", space };
  if (status.isError) return { block: "unreachable", space };
  if (!voice) return { block: "checking", space };
  return { block: providerBlock(voice), space };
}

function providerBlock(voice: VoiceStatus): LiveVoiceBlock {
  if (voice.realtimeOnly) return "callModel";
  if (voice.configured && voice.realtime) return "noVoice";
  if (voice.realtimeBlock) return voice.realtimeBlock === "setup" ? "serverSetup" : "allowance";
  return voice.configured ? "notLive" : "noProvider";
}

export function useLiveVoiceReadiness(
  voice: SpaceQueries["voice"],
  options: { callsEnabled: boolean | undefined; enabled?: boolean },
  client?: QueryClient,
): LiveVoiceReadiness & {
  /** The voice that applies is being read again, so nothing should start by itself on the last answer. */
  confirming: boolean;
} {
  const { callsEnabled, enabled } = options;
  const gate = enabled === undefined ? {} : { enabled };
  const status = useQuery({ ...voice.status.queryOptions(), ...gate }, client);
  const account = useQuery({ ...voice.realtime.status.queryOptions(), ...gate }, client);
  const readiness = liveVoiceReadiness({ callsEnabled, status, account });
  return {
    ...readiness,
    confirming: account.isFetching || (!readiness.credentialId && status.isFetching),
  };
}
