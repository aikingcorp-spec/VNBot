import type { RpcPath } from "../rpc/app-contract.js";
import type { SpaceChangeKind } from "./space.js";

type Paths = readonly RpcPath[];
function reads(shared: Paths, extra: { web?: Paths; mobile?: Paths } = {}) {
  return { web: [...shared, ...(extra.web ?? [])], mobile: [...shared, ...(extra.mobile ?? [])] };
}

/** Only RPC query keys. Each client handles its own composite keys and screen-local state. */
export const CHANGE_READS = {
  cloudOperations: reads([], {
    web: [
      "me",
      "cloudOperations/passkeyStatus",
      "cloudOperations/summary",
      "cloudOperations/signupSources",
      "cloudOperations/customers",
      "cloudOperations/orders",
      "cloudOperations/buyer",
      "cloudOperations/computers",
      "cloudOperations/grants",
      "cloudOperations/audit",
    ],
  }),
  browserRouting: reads(["spaceSettings/browser"], { web: ["bots/browserEgress"] }),
  browserSync: reads([], { web: ["browserSync/status"] }),
  deploymentModel: reads(["me", "models/role", "models/list"], {
    web: [
      "models/organizationConnections/available",
      "models/organizationConnections/list",
      "models/forRole",
      "models/media",
      "models/credentials",
      "models/backups",
      "models/deployment/get",
    ],
  }),
  botShares: reads([], { web: ["botShares/list"] }),
  botTemplates: reads([], {
    web: ["bots/templates", "bots/templateSharing", "bots/templateShares"],
  }),
  capabilities: reads([
    "capabilities/list",
    "availability/items",
    "agentSkills/list",
    "agentSkills/destination",
    "agentSkills/get",
    "mcp/servers/list",
    "mcp/servers/spaceAccess",
    "mcp/assignments/all",
    "mcp/assignments/list",
    "spacePolicy/get",
  ]),
  integrationInventory: reads(["organizations/integrations"]),
  integrations: reads(["connections/catalog", "connections/list", "connections/tools"], {
    web: [
      "messaging/customers/list",
      "messaging/customers/actions",
      "messaging/customers/messages",
      "messaging/customers/channels",
      "messaging/customers/pages",
      "messaging/zalo/list",
    ],
  }),
  messaging: reads(
    [
      "messaging/status",
      "messaging/installations/list",
      "messaging/channels/list",
      "messaging/connections/list",
      "messaging/personal/list",
    ],
    { web: ["messaging/configuration/list", "messaging/deployment/list"] },
  ),
  dashboard: reads(["dashboard/list"]),
  scratchpad: reads(["scratchpad/list"]),
  memory: reads(["memory/list", "memory/budget", "memory/suggestions"], {
    web: ["memory/providerConfig"],
  }),
  preferences: reads(
    [
      "trustedLinkSites/list",
      "approvalRules/list",
      "approvalRules/effective",
      "autoReview/get",
      "spaceSettings/overrides",
      "models/backups",
      "models/credentials",
      "models/list",
      "me",
      "models/organizationConnections/available",
    ],
    {
      web: [
        "spendingLimit/get",
        "paymentWallet/status",
        "apiKeys/list",
        "mcpClients/list",
        "models/forRole",
        "voice/catalog",
        "voice/credentials",
        "voice/status",
        "voice/voices",
        "voice/models",
        "models/role",
        "voice/realtime/status",
      ],
    },
  ),
  runs: reads(["mail/threads", "bots/backupInUse"], {
    web: [
      "runs/list",
      "routines/history",
      "usage/breakdown",
      "messaging/customers/list",
      "messaging/customers/actions",
      "messaging/customers/messages",
    ],
    mobile: ["dashboard/list"],
  }),
  routines: reads(["calendar/range"], { web: ["routines/list", "routines/listForMentions"] }),
  nativeCalendar: reads([]),
  deviceWork: reads([]),
  meetingCalendar: reads(["calendar/range"], { web: ["meetingCalendar/upcoming"] }),
  meetings: reads(["calendar/range"], { web: ["meetings/list", "meetings/transcript"] }),
  artifacts: reads([], { web: ["artifacts/listSpace", "artifacts/listVersions"] }),
  messagePins: reads([], { web: ["threads/pins"] }),
  cart: reads([], { web: ["threads/cart"] }),
  board: reads([]),
  vault: reads(["vault/list"], {
    mobile: ["credentialProviders/status", "credentialProviders/logins"],
  }),
  pages: reads(["pins/list"], {
    web: [
      "pages/chatPins",
      "pages/get",
      "pages/list",
      "pageReviews/get",
      "pageReviews/list",
      "pageReviews/grants",
      "pageReviews/spaceAccess",
      "pageReviews/comments",
      "pageReviews/draft",
    ],
  }),
  pins: reads(["pins/list", "collections/list", "collections/get"]),
  collections: reads(
    ["collections/list", "collections/get", "calendar/range", "collections/records/list"],
    {
      web: ["collections/records/relations", "collections/records/activities"],
      mobile: ["pins/list"],
    },
  ),
  mail: reads([
    "bots/emailAddress",
    "bots/emailAddresses",
    "mail/mailboxes",
    "mail/threads",
    "mail/thread",
    "mail/labels/list",
  ]),
  roster: reads(["spaces/members/list"]),
  organizations: reads(
    ["billing/status", "models/organizationConnections/available", "cloudComputers/size/get"],
    {
      web: ["billing/listInvoices", "billing/storageUsage", "organizations/vault/settings"],
      mobile: [
        "organizations/list",
        "organizations/members/list",
        "billing/benefits",
        "billing/demoQuote",
      ],
    },
  ),
} satisfies Record<
  Exclude<SpaceChangeKind, "computerUpdates"> | "roster" | "organizations",
  ReturnType<typeof reads>
>;
