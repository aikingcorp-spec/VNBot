# AGENTS.md

VNBot is one product across web, desktop, mobile and self-host, built on an upstream codebase. This public repository is its only source.

## Product

- Vietnamese small businesses are the main users. Vietnamese is the primary language: natural wording, no technical jargon.
- Keep VNBot's own screens, names and working journeys. A capability taken from upstream gets VNBot's style and Vietnamese copy.
- Users see only VNBot branding, including errors, emails, installers and the paths a bot prints. Internal names such as `@rakazo/*`, IPC channels, storage keys and wire formats stay as they are. Keep license and attribution notices.
- The newest explicit owner decision wins over tickets, old specs and docs. Ask the owner when product intent is unclear; settle technical questions yourself from the code.

## Checks

CI is where checks run. Several agents share one development machine, and suites running there at once starve each other and the services on it.

- On the machine, run only the test files for the behavior you are changing, once per change that needs it: `pnpm exec vitest run --maxWorkers=1 <file>...` from the repository root (a package-level run skips the root config). Format only the files you touched: `pnpm exec biome check --write <files>`.
- Never run these there, and do not retry one there after it fails: typecheck in any form (`tsc`, `pnpm typecheck`, a single package included), `pnpm check`, `pnpm checks`, `pnpm lint`, `pnpm test`, `pnpm build`, a whole package's or folder's tests, or Playwright suites. They belong to CI.
- Finish the work, push once, open a draft pull request and end your turn. Do not repeat locally what CI is running, and do not poll it. Fix everything a run reports in one push.
- Pull request CI runs only part of the browser suite. For a visible or risky change, run the full one on your branch: `gh workflow run nightly-verification.yml --ref <branch>`.
- Reproduce a CI failure on the machine only when its log is not enough, and then only that test.
- `*.postgres.test.ts` need a disposable PostgreSQL with migrations applied; without one they skip, which is not a pass. Leave them to CI unless you are changing one.
- Green CI is not a finished review. For a UI change, look at the real screen in light and dark, desktop and phone width.
- Say what ran, where, and what it printed. Say plainly what you did not verify.

## Conventions

The repository checks in CI enforce most conventions and name the primitive to use. These it cannot fully see:

- Migrations run while the previous release still serves traffic. Add first, backfill, and drop later in a migration whose first line is `-- deferred`.
- Clients read once and re-read on a signal from `notifications.subscribe`; the server starts work directly after commit and keeps a queue job only as the backup.
- Vendor SDKs, names and settings stay inside `packages/adapters/src/providers/<family>/<id>/`. Shared code asks for a capability, never a provider id.
- A refusal the caller can act on extends `ClientError` from `@rakazo/core`.
- Model instructions live in `*.prompt.ts`, tool names and schemas in `*.tool-definition.ts`.
- UI uses the components in `packages/ui-web` and the tokens in `@rakazo/ui-tokens`. New UI strings ship with their Vietnamese translation; other languages follow through the catalog workflow.
- Commit and PR text describes VNBot behavior. A PR says What, Why, Changes, Risk when there is one, and Tested.
- Keep code simple: reuse existing primitives and one source of truth, no speculative abstractions or unused flexibility. Comment only when the code cannot explain why. Group files into topic folders.
- Add a test only for a behavior no existing test would catch breaking; call functions directly instead of mocking modules. Tests are deterministic and offline. Process-starting tests go in `vitest.processes.json`.
- Do not write tests that: exercise plain Zod, framework, or runtime primitives with no custom logic; mirror static copy or RN styles; echo arguments through mocks on thin wrappers; or duplicate coverage already in shared package or `.postgres.test.ts` suites.
- Leave the desktop and web E2E suites to CI; run the tests that cover your change locally.
- Marketing pages (`apps/www`) may name vendors and need no new tests; check them visually and leave builds to CI.

If the `engineering-conventions` skill is installed, it has the full rules by area; use it before changing server code, a provider, visible UI, desktop IPC or a check.

## Limits

- Everything tracked is public, and so are commit messages, PRs and test output. Use placeholders and synthetic data: no secrets, customer data, private URLs, personal or machine identifiers, business metrics, or real prices, quotas and campaign dates. Commercial terms live in private deployment configuration.
- Handle a secret by passing it to the program that needs it. Print only names, counts, booleans or status codes. For output of unknown shape, print an allowlist of expected fields; masking what looks secret misses things.
- Tenant isolation, authorization, billing and credit limits decide access on the server. A change there needs a test that fails without it.
- Deploying, publishing, spending money, deleting data and force-pushing need the owner's explicit go for that action. Merging needs green required checks and no open actionable finding.
- Preserve other people's uncommitted work, unmerged branches and backups.
