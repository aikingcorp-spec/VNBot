import { describe, expect, it } from "vitest";
import { traceChatSendDb } from "./chat-send-db-trace.test-support.js";

const databaseUrl = process.env.DATABASE_URL;
const describePostgres =
  process.env.VERIFY_DATABASE === "1" && databaseUrl ? describe : describe.skip;

// Regression ceiling for SQL commands executed between sendAsUser and the first LLM HTTP fetch.
describePostgres("chat send to fetch DB query budget (PostgreSQL)", () => {
  it("stays within the SQL command budget for credit-funded sends", async () => {
    const result = await traceChatSendDb({
      databaseUrl: databaseUrl!,
      mode: "credits",
      messageCount: 10,
    });

    expect(result.totalCommands).toBeGreaterThan(0);
    // A cold history cache reads row versions before it reads the messages themselves.
    // VNBot checks organization membership and pending access grants, then reads the credit
    // account, its free plan tiers, and the live and lapsed lot totals for admission.
    // Before fetch, it checks hosted funding and personal-key priority, reads the payer and
    // wallet balance, and locks the account while reading the member's cap. The reservation
    // looks up the call ID and member budget, reconciles legacy purchases and call holds,
    // reads the live and expired lots, debits the wallet and the selected lots, and inserts
    // the pending ledger entry. The trace counts transaction and tenant setup commands too.
    // One more asks whether the person has a shop channel, so any of their bots can speak of it.
    expect(result.totalCommands).toBeLessThanOrEqual(140);
    // Admission and the reservation each read the account, its lots and the member budget, so a
    // balance spent in between is seen.
    expect(
      result.duplicateExtraCommands,
      result.duplicates.map(({ table, count }) => `${table} x${count}`).join(", "),
    ).toBeLessThanOrEqual(10);
    expect(result.emptyRelationCommands).toBe(0);
  });

  it("stays within the SQL command budget for personal-key sends", async () => {
    const result = await traceChatSendDb({
      databaseUrl: databaseUrl!,
      mode: "personal",
      messageCount: 10,
    });

    expect(result.totalCommands).toBeGreaterThan(0);
    // VNBot reads the Space membership's organization model override and the account's
    // main role, then checks connection ownership and reads the stored personal credential.
    // The shop-channel question is one of them.
    expect(result.totalCommands).toBeLessThanOrEqual(106);
    expect(result.duplicateExtraCommands).toBeLessThanOrEqual(6);
    expect(result.emptyRelationCommands).toBe(0);
  });
});
