# Product rules

What must stay true however the code changes: customers' data, access, approvals, money and a newcomer's first day. `rules.mjs` lists each rule in plain words with the test that proves it and the smallest break of the code that test has to notice.

`verify.mjs` runs every proof, makes each break, and expects the proof to fail. A green test that no longer checks anything is reported as a fault. A pull request checks the rules its files can affect; the weekly run checks them all.

```bash
pnpm test:integration --rules                    # every rule, with PostgreSQL
pnpm test:integration --rules --changed HEAD^1   # those a change can affect
node scripts/invariants/verify.mjs               # without PostgreSQL
```

## Adding a rule

1. Write what a person was promised, not how the code does it.
2. Name the one place that keeps the promise. Several places mean several breaks.
3. Point to a test that fails when that place is broken. Write one when there is none.
4. Add a rule whenever a fault of that kind reaches a person.

Where the database refuses as well, test the app's own check by itself: otherwise one lock hides that the other is open.

## What this does not show

A rule that is not listed is not checked, and a listed one is checked only for the breaks it names. Work that depends on timing between servers is modelled in [`scripts/formal-models`](../formal-models/README.md). Those models check the design, not the code: changing the code does not change their result, so re-read the model when you change a file it describes.
