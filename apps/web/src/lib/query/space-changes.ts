import type { OnboardingChecklist, SpaceChangeKind } from "@rakazo/contracts";
import { affectsAvatarGeneration, CHANGE_READS } from "@rakazo/contracts";
import {
  abortableDelay,
  createRefreshCoalescer,
  refreshQueriesAfterInFlight,
  refreshQueriesAfterSignal,
} from "@rakazo/core";
import type { QueryFilters } from "@tanstack/react-query";
import { pageInUse } from "../chat/auto-read";
import { queryClient } from "./query";

type ReadChangeKind = Exclude<SpaceChangeKind, "computerUpdates">;

export const isReadChangeKind = (kind: string): kind is ReadChangeKind =>
  kind !== "roster" && kind !== "organizations" && Object.hasOwn(CHANGE_READS, kind);

export const preferencesChanges = new EventTarget();

export function isOnboardingChecklistIncomplete(data: unknown): boolean {
  if (!data || typeof data !== "object" || !("eligible" in data) || !("steps" in data)) {
    return true;
  }
  const checklist = data as Pick<OnboardingChecklist, "eligible" | "steps">;
  return checklist.steps.some((step) => !step.completed);
}

const ONBOARDING_CHECKLIST_CHANGE_KINDS = new Set<ReadChangeKind>([
  "integrations",
  "capabilities",
  "runs",
  "routines",
]);

/** Refreshes the onboarding checklist without aborting an in-flight read. */
export async function refreshOnboardingChecklist(client = queryClient): Promise<void> {
  const filters: QueryFilters = {
    predicate: (query) => {
      const [path] = query.queryKey;
      return (
        Array.isArray(path) &&
        path.slice(-2).join(".") === "onboarding.checklist" &&
        isOnboardingChecklistIncomplete(query.state.data)
      );
    },
  };
  await refreshQueriesAfterInFlight(client, filters);
}

/**
 * Reads again whether to offer the button guide. Null is final, as for an existing account, so most
 * people are asked about once; an earlier read finishes first.
 */
function refreshGuideStatus(client: typeof queryClient): Promise<void> {
  const filters: QueryFilters = {
    predicate: ({ queryKey: [path], state }) =>
      Array.isArray(path) &&
      path.slice(-2).join(".") === "onboarding.guideStatus" &&
      state.data !== null,
  };
  return refreshQueriesAfterInFlight(client, filters);
}

const hasScopeInput = (options: unknown) => {
  const input =
    options && typeof options === "object" && "input" in options ? options.input : undefined;
  return Boolean(input && typeof input === "object" && "scope" in input && input.scope);
};

export function refreshSpaceMembers() {
  const filters: QueryFilters = {
    predicate: ({ queryKey: [path] }) =>
      Array.isArray(path) &&
      CHANGE_READS.roster.web.some((read) => read === path.slice(2).join("/")),
  };
  return refreshQueriesAfterInFlight(queryClient, filters);
}

/** Reads again what the server says may have changed; only screens showing it refetch. */
export async function spaceChanged(kind: ReadChangeKind, client = queryClient): Promise<void> {
  const procedures = CHANGE_READS[kind].web;
  const filters: QueryFilters = {
    predicate: ({ queryKey: [path, options, segment] }) => {
      if (!Array.isArray(path)) return false;
      const read = path.slice(2).join("/");
      if (read === "artifacts/listVersions" && segment !== undefined) return false;
      if (kind === "capabilities" && read === "connections/catalog" && segment === "integrations")
        return true;
      if (kind === "vault" && segment === "credential-providers") return true;
      if (read === "botAvatars/generation") return affectsAvatarGeneration(kind);
      // Scoped editors retain their own drafts.
      if (kind === "preferences" && read === "models/role" && hasScopeInput(options)) return false;
      // Reading a customer's chat marks it read.
      if (read === "messaging/customers/messages" && !pageInUse()) return false;
      return procedures.some((procedure) => procedure === read);
    },
  };
  const checklistRefresh = ONBOARDING_CHECKLIST_CHANGE_KINDS.has(kind)
    ? refreshOnboardingChecklist(client)
    : undefined;
  const guideRefresh =
    kind === "runs" || kind === "preferences" ? refreshGuideStatus(client) : undefined;
  // Every open chat reads the Space's limits, and a busy shop signals faster than it can be read,
  // so these let a read in flight finish.
  // A person's own save in the vault or messaging already started the read its signal asks for.
  if (kind in bursts || kind === "vault" || kind === "messaging")
    await refreshQueriesAfterInFlight(client, filters);
  else await refreshQueriesAfterSignal(client, filters);
  await Promise.all([checklistRefresh, guideRefresh]);
  if (kind === "preferences") preferencesChanges.dispatchEvent(new Event("change"));
}

/** How often a shop whose customers keep writing is read again. */
const BURST_SPACING_MS = 1_000;
const burst = (kind: ReadChangeKind) =>
  createRefreshCoalescer(async () => {
    await spaceChanged(kind);
    await abortableDelay(BURST_SPACING_MS);
  });
const bursts: Partial<Record<ReadChangeKind, ReturnType<typeof createRefreshCoalescer>>> = {
  // An open chat reads one card for each skill a bot has saved.
  capabilities: burst("capabilities"),
  scratchpad: burst("scratchpad"),
  runs: burst("runs"),
  integrations: burst("integrations"),
};

/**
 * A change the live stream signalled for the open Space. Every customer message signals: the
 * first is read at once, and all that come while it is read become one more read after it.
 */
export function spaceSignalled(kind: ReadChangeKind): Promise<void> {
  return bursts[kind]?.invalidate() ?? spaceChanged(kind);
}
