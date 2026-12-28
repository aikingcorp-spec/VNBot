import type { Bot, Me, RakazoDesktopPointAskState } from "@rakazo/contracts";
import { parseBotAvatarValue } from "@rakazo/contracts";
import { useEffect, useMemo, useRef, useState } from "react";
import type { LiveVoiceBlock } from "../../../lib/calls/live-voice-readiness";
import { useLiveVoiceReadiness } from "../../../lib/calls/live-voice-readiness";
import { desktopBridge } from "../../../lib/platform/desktop";
import { queryClient, spaceQueries } from "../../../lib/query/query";
import type { PointAskUi } from "./point-ask-lazy";
import { loadPointAskUi } from "./point-ask-lazy";

const initial: RakazoDesktopPointAskState = {
  phase: "picking",
  botId: null,
  session: 0,
  sources: [],
};

export function pointDefaultBot(
  bots: readonly Pick<Bot, "id" | "conversationMode" | "updatedAt">[],
  activeBotId: string | undefined,
): string | null {
  let latest: (typeof bots)[number] | undefined;
  for (const bot of bots) {
    if (bot.conversationMode !== "private") continue;
    if (bot.id === activeBotId) return bot.id;
    if (!latest || bot.updatedAt > latest.updatedAt) latest = bot;
  }
  return latest?.id ?? null;
}

export function usePointAsk({
  bots: roster,
  activeBotId,
  navigate,
  me,
  busy = false,
}: {
  bots: readonly Bot[];
  activeBotId: string | undefined;
  navigate: (path: string) => void;
  /** A call is already in progress. */
  busy?: boolean;
  me: Me | null | undefined;
}) {
  const bridge = desktopBridge()?.pointAsk;
  const [state, setState] = useState(initial);
  const [ui, setUi] = useState<PointAskUi | null>(null);
  const [icons, setIcons] = useState<ReadonlyMap<string, string>>(new Map());
  const [since, setSince] = useState<{ botId: string | null; seq: number } | null>(null);
  const latest = useRef(initial);
  const list = bridge ? roster : null;
  const bots = useMemo(
    () => list?.filter((bot) => !bot.archivedAt && bot.conversationMode === "private") ?? [],
    [list],
  );
  const choices = useMemo(
    () =>
      bots.map(({ id, name, color }) => {
        const look = parseBotAvatarValue(color);
        return {
          id,
          name,
          color: look.kind === "shape" || look.kind === "color" ? look.color : "",
        };
      }),
    [bots],
  );
  const owner = me ? JSON.stringify([me.userId, me.spaceId]) : null;
  const firstOwner = useRef(owner);
  firstOwner.current ??= owner;
  const validOwner = useRef(false);
  validOwner.current = owner !== null && owner === firstOwner.current;
  const current = state.botId ? null : pointDefaultBot(bots, activeBotId);
  useEffect(() => {
    if (!bridge) return;
    if (owner && validOwner.current) void bridge.setBots(choices, current, owner);
    else if (firstOwner.current) void bridge.close();
  }, [bridge, choices, current, owner]);
  useEffect(() => {
    if (bridge) void loadPointAskUi().then(setUi);
  }, [bridge]);
  useEffect(
    () => (bridge && ui ? ui.feed({ bridge, latest, initial }, setState) : undefined),
    [bridge, ui],
  );
  const session = state.phase === "composing" ? state.session : null;
  useEffect(() => {
    if (!bridge || session === null || !me?.phoneCallsEnabled || !validOwner.current) return;
    const voice = spaceQueries(me.userId, me.spaceId).voice;
    void queryClient.invalidateQueries({ queryKey: voice.status.queryKey() });
    void queryClient.invalidateQueries({ queryKey: voice.realtime.status.queryKey() });
  }, [bridge, session, me?.phoneCallsEnabled, me?.userId, me?.spaceId]);
  const voice = spaceQueries(me?.userId ?? null, me?.spaceId ?? null).voice;
  const readiness = useLiveVoiceReadiness(
    voice,
    {
      callsEnabled: me ? me.phoneCallsEnabled === true : undefined,
      enabled: Boolean(bridge && me?.phoneCallsEnabled),
    },
    queryClient,
  );
  if (!bridge) return null;
  const active = bots.find((bot) => bot.id === activeBotId);
  const liveBlock: LiveVoiceBlock | "owner" | "busy" | undefined =
    readiness.block === "callsOff"
      ? readiness.block
      : !state.startLive && active?.ownerId !== me?.userId
        ? "owner"
        : busy
          ? "busy"
          : readiness.block;
  return {
    ...ui,
    liveBlock,
    liveSpaceVoice: readiness.space,
    liveConfirming: readiness.confirming,
    recheckLive: () => {
      void queryClient.invalidateQueries({ queryKey: voice.status.queryKey() });
      void queryClient.invalidateQueries({ queryKey: voice.realtime.status.queryKey() });
    },
    pointCredentialId: liveBlock ? undefined : readiness.credentialId,
    bridge,
    state,
    bots,
    active,
    owner,
    choices,
    navigate,
    icons,
    since: since && since.botId === activeBotId ? since.seq : null,
    send: () =>
      ui
        ? ui.sendStart(state, {
            bridge,
            latest,
            initial,
            validOwner,
            activeBotId,
            ownChat: active?.conversationMode === "private",
            setSince,
            setIcons,
          })
        : false,
  };
}

export type PointAsk = NonNullable<ReturnType<typeof usePointAsk>> & { sending: boolean };
