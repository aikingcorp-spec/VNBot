// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import type { PrismaClient } from "@rakazo/db";
import { expect, it, vi } from "vitest";
import { admitRemoteVisitor } from "./remote-visitor.js";

function database(input: {
  userId?: string;
  member?: boolean;
  inviteOpen?: boolean;
}): PrismaClient {
  return {
    account: {
      findFirst: async () => (input.userId ? { userId: input.userId } : null),
    },
    spaceMember: {
      findFirst: async () => (input.member ? { id: "member" } : null),
    },
    spaceInvite: {
      findUnique: async () =>
        input.inviteOpen
          ? {
              acceptedAt: null,
              expiresAt: new Date(Date.now() + 60_000),
              space: { deletingAt: null },
            }
          : null,
    },
  } as unknown as PrismaClient;
}

it("admits an existing member and does not create another user", async () => {
  let created = 0;
  const userId = await admitRemoteVisitor(database({ userId: "owner", member: true }), {
    accountId: "account",
    email: "owner@example.test",
    createUser: async () => {
      created += 1;
      return "other";
    },
  });
  expect(userId).toBe("owner");
  expect(created).toBe(0);
});

it("does not create a user for a ticket without an open invite", async () => {
  let created = 0;
  const userId = await admitRemoteVisitor(database({}), {
    accountId: "account",
    email: "guest@example.test",
    inviteToken: "invite-token",
    createUser: async () => {
      created += 1;
      return "guest";
    },
  });
  expect(userId).toBeNull();
  expect(created).toBe(0);
});

it("notifies onAdmit for non-owner subjects and skips owner", async () => {
  const notified: string[] = [];
  const db = {
    member: {
      findFirst: async () => ({ userId: "owner", role: "owner" }),
    },
    account: {
      findFirst: async () => ({ id: "acc-1", userId: "guest-1", scope: null }),
      updateMany: async () => ({ count: 1 }),
    },
    spaceMember: {
      findFirst: async () => ({ id: "sm-1" }),
    },
  } as unknown as PrismaClient;

  await expect(
    admitRemoteVisitor(db, {
      accountId: "acc-1",
      subject: "central-guest-1",
      email: "guest@example.test",
      createUser: async () => null,
      onAdmit: async (subject) => {
        notified.push(subject);
      },
    }),
  ).resolves.toBe("guest-1");
  expect(notified).toEqual(["central-guest-1"]);

  const ownerDb = {
    member: {
      findFirst: async () => ({ userId: "owner", role: "owner" }),
    },
    account: {
      findFirst: async () => ({ id: "acc-owner", userId: "owner", scope: "central-owner" }),
    },
    spaceMember: {
      findFirst: async () => ({ id: "sm-owner" }),
    },
  } as unknown as PrismaClient;

  await expect(
    admitRemoteVisitor(ownerDb, {
      accountId: "acc-owner",
      subject: "central-owner",
      email: "owner@example.test",
      createUser: async () => null,
      onAdmit: async (subject) => {
        notified.push(subject);
      },
    }),
  ).resolves.toBe("owner");
  expect(notified).toEqual(["central-guest-1"]);
});

it.each([
  ["the invited address", "Guest@example.test", ["example.test"], 1],
  ["another address", "other@example.test", ["example.test"], 0],
  ["an address the organization does not allow", "guest@example.test", ["shop.test"], 0],
])(
  "creates an account for an organization invitation only for %s",
  async (_, email, domains, n) => {
    const createUser = vi.fn(async () => null);
    const db = {
      account: { findFirst: async () => null },
      invitation: {
        findFirst: async ({ where }: { where: { id: string; email: string } }) =>
          where.id === "invitation" && where.email === "guest@example.test"
            ? { organization: { allowedDomains: domains } }
            : null,
      },
    } as unknown as PrismaClient;
    await expect(
      admitRemoteVisitor(db, {
        accountId: "account",
        email,
        inviteToken: "org.invitation",
        createUser,
      }),
    ).resolves.toBeNull();
    expect(createUser).toHaveBeenCalledTimes(n);
  },
);

it("does not accept an invitation for an address the account no longer has", async () => {
  const accepted = vi.fn();
  const db = {
    account: { findFirst: async () => ({ id: "account", userId: "former", scope: "subject" }) },
    spaceMember: { findFirst: async () => null },
    user: { findUnique: async () => ({ email: "old@example.test", emailVerified: true }) },
    invitation: {
      findFirst: async ({ where }: { where: { email?: string } }) =>
        where.email === undefined || where.email === "old@example.test"
          ? { organization: { allowedDomains: [] } }
          : null,
      updateMany: accepted,
    },
    $transaction: accepted,
  } as unknown as PrismaClient;
  await expect(
    admitRemoteVisitor(db, {
      accountId: "account",
      email: "new@example.test",
      inviteToken: "org.invitation",
      createUser: async () => null,
    }),
  ).resolves.toBeNull();
  expect(accepted).not.toHaveBeenCalled();
});
