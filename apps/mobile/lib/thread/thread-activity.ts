import {
  activeThreadRuns,
  isComposingProgress,
  isRunWaitingOnUser,
  isRunWorking,
  workingRoutineName,
} from "@rakazo/core";
import { localizedLiveActivity } from "@rakazo/i18n/tool-activity";
import { workingFallback } from "@rakazo/i18n/working-label";
import { useEffect, useMemo } from "react";
import type { MobileBot, MobileMessage, MobileSnapshot } from "../api/mobile-types";
import { announceToScreenReader } from "../native/announce";

export function useThreadActivity({
  snap,
  visibleMessages,
  titleBot,
  currentBotStatus,
  focused,
  inGroup,
  composingBots,
}: {
  snap: MobileSnapshot | null;
  visibleMessages: readonly MobileMessage[];
  titleBot: Pick<MobileBot, "id" | "name" | "color" | "avatarSet"> | undefined;
  currentBotStatus: string | undefined;
  focused: boolean;
  inGroup: boolean;
  composingBots: string;
}) {
  // Only reply text being written replaces the footer; earlier sentences above a tool call don't.
  const hasLiveProgress = visibleMessages.some(isComposingProgress);
  const { retryLabel, label: activityLine } = localizedLiveActivity(snap?.messages ?? []);
  useEffect(() => {
    if (focused && retryLabel) announceToScreenReader(retryLabel);
  }, [focused, retryLabel]);
  const workingRuns = activeThreadRuns(snap ?? null).filter((run) => isRunWorking(run.status));
  const workingRoutine = workingRoutineName(workingRuns);
  const activeGroupBots = useMemo(() => {
    if (!inGroup) return [];
    const seen = new Set<string>();
    const active = snap?.activeRuns ?? (snap?.run ? [snap.run] : []);
    return active.flatMap((run) => {
      if (
        !run.botId ||
        seen.has(run.botId) ||
        !(isRunWorking(run.status) || isRunWaitingOnUser(run.status))
      )
        return [];
      const member = snap?.members?.find((candidate) => candidate.botId === run.botId);
      if (!member) return [];
      seen.add(run.botId);
      return [{ ...member, status: run.status }];
    });
  }, [inGroup, snap?.activeRuns, snap?.members, snap?.run]);
  // A bot waiting on the user (an ask card, a computer takeover) can still be stopped, but its
  // card is the state: no typing dots under it.
  const workingGroupBots = activeGroupBots.filter((bot) => isRunWorking(bot.status));

  const workingBots =
    !inGroup &&
    titleBot &&
    isRunWorking(currentBotStatus) &&
    (!hasLiveProgress || Boolean(retryLabel))
      ? [
          {
            id: titleBot.id,
            name: titleBot.name,
            color: titleBot.color,
            avatarSet: titleBot.avatarSet,
            status: currentBotStatus,
          },
        ]
      : inGroup
        ? workingGroupBots.map((bot) => ({
            id: bot.botId,
            name: bot.name,
            color: bot.color,
            avatarSet: bot.avatarSet,
            status: bot.status,
          }))
        : [];
  const composing = new Set(composingBots.split(","));
  return {
    hasLiveProgress,
    workingBots: workingBots.map((bot) => ({ ...bot, composing: composing.has(bot.id) })),
    activityLabel: activityLine ?? workingFallback(snap?.messages ?? [], workingRoutine),
  };
}
