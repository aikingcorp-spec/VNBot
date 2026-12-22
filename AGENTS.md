# AGENTS.md

VNBot is one product across web, desktop, mobile and self-host, built on an upstream codebase. This public repository is its only source.

## Product

- Vietnamese small businesses are the main users. Vietnamese is the primary language: natural wording, no technical jargon.
- Keep VNBot's own screens, names and working journeys. A capability taken from upstream gets VNBot's style and Vietnamese copy.
- Users see only VNBot branding, including errors, emails, installers and the paths a bot prints. Internal names such as `@rakazo/*`, IPC channels, storage keys and wire formats stay as they are. Keep license and attribution notices.
- The newest explicit owner decision wins over tickets, old specs and docs. Ask the owner when product intent is unclear; settle technical questions yourself from the code.

## Checks

- One test file: `pnpm exec vitest run <path>` from the repository root (a package-level run skips the root config).
- `*.postgres.test.ts` need a disposable PostgreSQL with migrations applied; without one they skip, which is not a pass.
- Before pushing: `pnpm exec biome check <files>`, `pnpm checks`, and typecheck for the packages you changed.
- Leave the full Playwright suites to CI. For a UI change, look at the real screen in light and dark, desktop and phone width.
- Report what you ran and what it printed. Say plainly what you did not verify.

## Conventions

`pnpm checks` enforces most conventions and names the primitive to use. These it cannot fully see:

- Migrations run while the previous release still serves traffic. Add first, backfill, and drop later in a migration whose first line is `-- deferred`.
- Clients read once and re-read on a signal from `notifications.subscribe`; the server starts work directly after commit and keeps a queue job only as the backup.
- Vendor SDKs, names and settings stay inside `packages/adapters/src/providers/<family>/<id>/`. Shared code asks for a capability, never a provider id.
- A refusal the caller can act on extends `ClientError` from `@rakazo/core`.
- Model instructions live in `*.prompt.ts`, tool names and schemas in `*.tool-definition.ts`.
- UI uses the components in `packages/ui-web` and the tokens in `@rakazo/ui-tokens`. New UI strings ship with their Vietnamese translation; other languages follow through the catalog workflow.
- Commit and PR text describes VNBot behavior. A PR says What, Why, Changes, Risk when there is one, and Tested.

If the `engineering-conventions` skill is installed, it has the full rules by area; use it before changing server code, a provider, visible UI, desktop IPC or a check.

## Limits

- Everything tracked is public, and so are commit messages, PRs and test output. Use placeholders and synthetic data: no secrets, customer data, private URLs, personal or machine identifiers, business metrics, or real prices, quotas and campaign dates. Commercial terms live in private deployment configuration.
- Handle a secret by passing it to the program that needs it. Print only names, counts, booleans or status codes. For output of unknown shape, print an allowlist of expected fields; masking what looks secret misses things.
- Tenant isolation, authorization, billing and credit limits decide access on the server. A change there needs a test that fails without it.
- Deploying, publishing, spending money, deleting data and force-pushing need the owner's explicit go for that action. Merging needs green required checks and no open actionable finding.
- Preserve other people's uncommitted work, unmerged branches and backups.
