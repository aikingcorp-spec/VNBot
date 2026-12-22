/** What the first-bot rule reads of a Space listing (`spaces.list`). */
export type FirstBotNavigation = {
  current: { bots: readonly unknown[]; groups: readonly unknown[] };
  spaces: readonly { hasContent: boolean }[];
  /** Absent from a server that predates it. */
  firstBotDue?: boolean;
};

/**
 * A new account's inbox asks the server for its first bot. Only when no Space in sight has ever
 * held a chat and the server says one is still due: a Space whose bots were deleted counts as used,
 * so they are never brought back, and a new organization of someone who has chatted starts empty.
 */
export function needsFirstBot(navigation: FirstBotNavigation): boolean {
  return (
    navigation.current.bots.length === 0 &&
    navigation.current.groups.length === 0 &&
    navigation.spaces.length > 0 &&
    navigation.spaces.every((space) => !space.hasContent) &&
    navigation.firstBotDue !== false
  );
}

/**
 * People on someone else's server do not go through onboarding, which sets up the server's models.
 * The app offers them a new bot instead when they have none.
 */
export function skipsOnboarding(
  me: { spaceId: string; canCreateSpace?: boolean; needsModel?: boolean } | null | undefined,
  spaces: readonly { id: string; canRename?: boolean }[],
): boolean {
  if (!me) return false;
  if (me.canCreateSpace === false) return true;
  const current = spaces.find((space) => space.id === me.spaceId);
  return me.needsModel === false && current?.canRename === false;
}
