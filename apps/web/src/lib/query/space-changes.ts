import type { OnboardingChecklist, SpaceChangeKind } from "@rakazo/contracts";
import { affectsAvatarGeneration, CAPABILITY_READ_PATHS } from "@rakazo/contracts";
import {
  abortableDelay,
  createRefreshCoalescer,
  refreshQueriesAfterInFlight,
  refreshQueriesAfterSignal,
} from "@rakazo/core";
import type { QueryFilters } from "@tanstack/react-query";
import { pageInUse } from "../chat/auto-read";
import { queryClient } from "./query";
import type { RpcClient } from "./rpc";

type ReadChangeKind = Exclude<SpaceChangeKind, "computerUpdates">;
/** A procedure as its query key ends, typed so a renamed procedure fails to compile here. */
type Procedure = {
  [Router in keyof RpcClient & string]: readonly [Router, keyof RpcClient[Router] & string];
}[keyof RpcClient & string];

const READS: Record<ReadChangeKind, readonly Procedure[]> = {
  cloudOperations: [],
  browserRouting: [
    ["bots", "browserEgress"],
    ["spaceSettings", "browser"],
  ],
  browserSync: [["browserSync", "status"]],
  deploymentModel: [],
  botShares: [["botShares", "list"]],
  botTemplates: [
    ["bots", "templates"],
    ["bots", "templateSharing"],
    ["bots", "templateShares"],
  ],
  capabilities: [],
  integrationInventory: [["organizations", "integrations"]],
  integrations: [
    ["connections", "catalog"],
    ["connections", "list"],
    ["connections", "tools"],
    ["messaging", "zalo"],
    ["messaging", "customers"],
  ],
  memory: [
    ["memory", "providerConfig"],
    ["memory", "list"],
    ["memory", "budget"],
    ["memory", "suggestions"],
  ],
  preferences: [
    ["spendingLimit", "get"],
    ["paymentWallet", "status"],
    ["apiKeys", "list"],
    ["mcpClients", "list"],
    ["approvalRules", "list"],
    ["approvalRules", "effective"],
    ["autoReview", "get"],
    ["spaceSettings", "overrides"],
    ["models", "backups"],
    ["models", "credentials"],
    ["models", "forRole"],
    ["models", "list"],
    ["voice", "catalog"],
    ["voice", "credentials"],
    ["voice", "status"],
    ["voice", "voices"],
    ["voice", "models"],
  ],
  runs: [
    ["bots", "backupInUse"],
    ["runs", "list"],
    ["routines", "history"],
    ["usage", "breakdown"],
    ["mail", "threads"],
    ["messaging", "customers"],
  ],
  routines: [
    ["routines", "list"],
    ["routines", "listForMentions"],
    ["calendar", "range"],
  ],
  nativeCalendar: [],
  deviceWork: [],
  meetingCalendar: [
    ["meetingCalendar", "upcoming"],
    ["calendar", "range"],
  ],
  meetings: [
    ["meetings", "list"],
    ["meetings", "transcript"],
    ["calendar", "range"],
  ],
  artifacts: [["artifacts", "listSpace"]],
  messagePins: [["threads", "pins"]],
  cart: [["threads", "cart"]],
  board: [],
  vault: [["vault", "list"]],
  pages: [
    ["pages", "chatPins"],
    ["pages", "get"],
    ["pages", "list"],
    ["pins", "list"],
    ["pageReviews", "get"],
    ["pageReviews", "list"],
    ["pageReviews", "grants"],
    ["pageReviews", "spaceAccess"],
    ["pageReviews", "comments"],
    ["pageReviews", "draft"],
  ],
  pins: [
    ["pins", "list"],
    ["collections", "list"],
    ["collections", "get"],
  ],
  collections: [
    ["collections", "list"],
    ["collections", "get"],
    ["calendar", "range"],
  ],
  mail: [
    ["bots", "emailAddress"],
    ["mail", "mailboxes"],
    ["mail", "threads"],
    ["mail", "thread"],
  ],
};

export const isReadChangeKind = (kind: string): kind is ReadChangeKind =>
  Object.hasOwn(READS, kind);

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
      Array.isArray(path) && path.slice(-3).join(".") === "spaces.members.list",
  };
  return refreshQueriesAfterInFlight(queryClient, filters);
}

/** Reads again what the server says may have changed; only screens showing it refetch. */
export async function spaceChanged(kind: ReadChangeKind, client = queryClient): Promise<void> {
  const procedures = READS[kind].map((procedure) => procedure.join("."));
  const filters: QueryFilters = {
    predicate: ({ queryKey: [path, options, segment] }) => {
      if (!Array.isArray(path)) return false;
      if (kind === "cloudOperations") return path[2] === "cloudOperations" || path[2] === "me";
      // The credential provider reads, kept under their own key in the space's.
      if (kind === "vault" && segment === "credential-providers") return true;
      if (kind === "deploymentModel") return path[2] === "me" || path[2] === "models";
      if (
        kind === "preferences" &&
        (path[2] === "me" ||
          ["models.organizationConnections.available", "voice.realtime.status"].includes(
            path.slice(-3).join("."),
          ))
      )
        return true;
      // A main-model change reaches every Space that inherits it. Only the applied role reads
      // refetch; a role read for an explicit scope belongs to an editor that keeps its own copy.
      if (kind === "preferences" && path.slice(-2).join(".") === "models.role")
        return !hasScopeInput(options);
      if (path.slice(-2).join("/") === "botAvatars/generation")
        return affectsAvatarGeneration(kind);
      if (kind === "capabilities") {
        return CAPABILITY_READ_PATHS.some(
          (procedure) => path.slice(-procedure.split("/").length).join("/") === procedure,
        );
      }
      if (kind === "collections" && (path[2] === "collections" || path[2] === "calendar")) {
        return true;
      }
      if (kind === "mail" && path[2] === "mail") {
        return true;
      }
      if (path[2] === "messaging" && procedures.includes(path.slice(2, 4).join("."))) {
        // Reading a customer's chat marks it read, so it waits until someone is looking.
        if (path[4] === "messages") return pageInUse();
        return kind !== "runs" || ["list", "actions"].includes(path[4]);
      }
      return procedures.includes(path.slice(-2).join("."));
    },
  };
  const checklistRefresh = ONBOARDING_CHECKLIST_CHANGE_KINDS.has(kind)
    ? refreshOnboardingChecklist(client)
    : undefined;
  const guideRefresh =
    kind === "runs" || kind === "preferences" ? refreshGuideStatus(client) : undefined;
  // Every open chat reads the Space's limits, and a busy shop signals faster than it can be read,
  // so these let a read in flight finish.
  if (kind === "capabilities" || kind === "runs" || kind === "integrations")
    await refreshQueriesAfterInFlight(client, filters);
  else await refreshQueriesAfterSignal(client, filters);
  await Promise.all([checklistRefresh, guideRefresh]);
  if (kind === "preferences") preferencesChanges.dispatchEvent(new Event("change"));
}

/** How often a shop whose customers keep writing is read again. */
const BURST_SPACING_MS = 1_000;
const burst = (kind: "runs" | "integrations") =>
  createRefreshCoalescer(async () => {
    await spaceChanged(kind);
    await abortableDelay(BURST_SPACING_MS);
  });
const bursts = { runs: burst("runs"), integrations: burst("integrations") };

/**
 * A change the live stream signalled for the open Space. Every customer message signals: the
 * first is read at once, and all that come while it is read become one more read after it.
 */
export function spaceSignalled(kind: ReadChangeKind): Promise<void> {
  return kind === "runs" || kind === "integrations"
    ? bursts[kind].invalidate()
    : spaceChanged(kind);
}
