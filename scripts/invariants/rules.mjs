/**
 * What must stay true however the code changes, each with the test that proves it and the smallest
 * break of the code that test has to notice. `verify.mjs` makes each break and expects the proof to
 * fail, so a test that no longer checks anything cannot pass for a proof.
 *
 * `database` proofs need PostgreSQL. Write a rule from what the product promises, then find the one
 * place that keeps it; add one whenever a fault of that kind reaches a person.
 */
export const RULES = [
  {
    id: "customer-contact",
    area: "customers",
    promise: "A bot never gives a customer a phone, bank number or link the owner did not name.",
    proof: "packages/core/src/messaging/enterprise/customer-figures.test.ts",
    breaks: [
      {
        file: "packages/core/src/messaging/enterprise/customer-figures.ts",
        from: "filter((detail) => !listed.has(detail))",
        to: "filter(() => false)",
      },
    ],
  },
  {
    id: "customer-price",
    area: "customers",
    promise: "A bot never states a price, discount or gift the shop did not give.",
    proof: "packages/core/src/messaging/enterprise/customer-figures.test.ts",
    breaks: [
      {
        file: "packages/core/src/messaging/enterprise/customer-figures.ts",
        from: "filter((figure) => !known.has(figure))",
        to: "filter(() => false)",
      },
    ],
  },
  {
    id: "customer-tools",
    area: "customers",
    promise: "A customer's message never reaches the owner's files, memory, apps or computer.",
    proof: "packages/adapters/src/messaging/customers/enterprise/customer-run.postgres.test.ts",
    database: true,
    breaks: [
      {
        file: "packages/adapters/src/runs/tools/run-tool-request.ts",
        from: "? CUSTOMER_TOOLS.has(name)",
        to: "? true",
      },
    ],
  },
  {
    id: "shop-members",
    area: "access",
    promise: "Only people who may use the answering bot see its customers.",
    proof: "apps/api/src/messaging/enterprise/shop-access.postgres.test.ts",
    database: true,
    breaks: [
      {
        file: "packages/db/src/spaces/enterprise/customer-chats.ts",
        from: "      visibleBotWhere(userId, owner),\n",
        to: "",
      },
    ],
  },
  {
    id: "business-computer",
    area: "access",
    promise: "A private customer chat never uses a computer someone else can open.",
    proof: "packages/db/src/bots/business-chats.test.ts",
    breaks: [
      {
        file: "packages/db/src/bots/business-chats.ts",
        from: "  if (others.some((member) => isOwnerRole(member.role))) return true;\n",
        to: "",
      },
      {
        file: "packages/db/src/bots/business-chats.ts",
        from: '  if (bot.access !== "selected" || bot.computer?.scope === "team") return true;\n',
        to: "",
      },
    ],
  },
  {
    id: "other-peoples-servers",
    area: "access",
    promise: "Nobody uses an app connection of another person, Space or organization.",
    proof: "packages/db/src/spaces/organization-items.postgres.test.ts",
    database: true,
    breaks: [
      {
        file: "packages/db/src/spaces/organization-items.ts",
        from: "    OR: [availableInSpace(scope), organizationServerIn(scope)],\n",
        to: "",
      },
    ],
  },
  {
    id: "sign-in-address",
    area: "access",
    promise: "An app's sign-in code goes only to an address the operator trusts.",
    proof: "apps/api/src/integrations/router-mcp-health.test.ts",
    breaks: [
      {
        file: "apps/api/src/routes/mcp.ts",
        from: "if (!callbacks.some(",
        to: "if (!callbacks.length && !callbacks.some(",
      },
    ],
  },
  {
    id: "screen-links-end",
    area: "access",
    promise: "A link to a bot's screen stops when its holder leaves the Space or loses the bot.",
    proof: "apps/api/src/computers/member-computers.postgres.test.ts",
    database: true,
    breaks: [
      {
        file: "apps/api/src/computers/screen-proxy.ts",
        from: "            ...(scope.viewerId ? [stillReaches(scope.viewerId, scope.botId)] : []),\n",
        to: "",
      },
    ],
  },
  {
    id: "deleted-account-ends-everywhere",
    area: "access",
    promise: "A deleted account keeps no remote address and no access to shared computers.",
    proof: "apps/api/src/spaces/organizations.postgres.test.ts",
    database: true,
    breaks: [
      {
        file: "apps/api/src/auth/session-hooks.ts",
        from: '      await logged("remote access release failed", deps.beforeDelete?.(userId));\n',
        to: "",
      },
      {
        file: "apps/api/src/auth/session-hooks.ts",
        from: "remoteRegistry: deps.remoteRegistry?.()",
        to: "remoteRegistry: undefined",
      },
    ],
  },
  {
    id: "ask-every-time",
    area: "approvals",
    promise: "An action that must be asked every time never offers a standing yes.",
    proof: "packages/adapters/src/approvals/approval-ask.test.ts",
    breaks: [
      {
        file: "packages/adapters/src/approvals/approval-ask.ts",
        from: "const onceOnly = !toolAllowsStandingApproval(toolName) || Boolean(options?.onceOnly);",
        to: "const onceOnly = false && toolAllowsStandingApproval(toolName);",
      },
    ],
  },
  {
    id: "money-matches-order",
    area: "money",
    promise: "Money in another currency or to another account never opens a plan.",
    proof: "packages/db/src/billing/enterprise/prepaid.test.ts",
    breaks: [
      {
        file: "packages/db/src/billing/enterprise/prepaid-payment.ts",
        from: "    order.currency.toLowerCase() !== transfer.currency.toLowerCase() ||\n",
        to: "",
      },
      {
        file: "packages/db/src/billing/enterprise/prepaid-payment.ts",
        from: "    (order.accountNumber && !sameAccount(order.accountNumber, transfer.accountNumber))\n",
        to: "    false\n",
      },
    ],
  },
  {
    id: "plan-ends",
    area: "money",
    promise: "A plan that has run out is no longer a paid plan.",
    proof: "packages/db/src/billing/enterprise/prepaid.test.ts",
    breaks: [
      {
        file: "packages/db/src/billing/enterprise/prepaid.ts",
        from: "  if (!account.currentPeriodEndsAt || account.currentPeriodEndsAt <= now) return null;\n",
        to: "",
      },
    ],
  },
  {
    id: "walk-once",
    area: "onboarding",
    promise: "The first walk never begins again on another device or in a chat already in use.",
    proof: "apps/api/src/routes/onboarding.test.ts",
    breaks: [
      {
        file: "apps/api/src/routes/onboarding.ts",
        from: "          Boolean(user.signupSurvey.walkEndedAt) ||\n",
        to: "",
      },
      {
        file: "apps/api/src/routes/onboarding.ts",
        from: "createdAt: { lt: new Date(Date.now() - FIRST_WALK_MS) }",
        to: 'id: "none"',
      },
    ],
  },
];
