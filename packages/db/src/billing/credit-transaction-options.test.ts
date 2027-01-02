import { describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "../database/client.js";
import { reserveModelCredits, settleModelCredits } from "./model-credits.js";

function transactionSpy(tx: unknown) {
  const $transaction = vi.fn(async (work: (client: unknown) => Promise<unknown>) => work(tx));
  return {
    $transaction,
    prisma: { $transaction } as unknown as PrismaClient,
  };
}

describe("credit-account lock transactions", () => {
  it("gives reserveModelCredits the shared lock-wait transaction timeout", async () => {
    const { prisma, $transaction } = transactionSpy({
      $queryRaw: vi.fn().mockResolvedValue([{ modelCreditCapMicros: null }]),
      modelCreditEntry: {
        findUnique: vi.fn(async () => ({ id: "call-1", organizationId: "org-1" })),
      },
    });

    await reserveModelCredits(prisma, "org-1", 0.05, { callId: "call-1" });

    expect($transaction).toHaveBeenCalledWith(expect.any(Function), { timeout: 20_000 });
  });

  it("gives settleModelCredits the shared lock-wait transaction timeout", async () => {
    const { prisma, $transaction } = transactionSpy({
      modelCreditEntry: {
        findUnique: vi.fn(async () => null),
      },
    });

    await settleModelCredits(prisma, "res-1", 0.01);

    expect($transaction).toHaveBeenCalledWith(expect.any(Function), { timeout: 20_000 });
  });
});
