import { describe, expect, it, vi } from "vitest";
import { machineOwnerUserId } from "./machine-owner.js";

describe("machineOwnerUserId", () => {
  it("picks the oldest verified member", async () => {
    const findFirst = vi.fn(async () => ({ id: "first-user", members: [{ role: "owner" }] }));
    expect(await machineOwnerUserId({ user: { findFirst } } as never)).toBe("first-user");
    expect(findFirst).toHaveBeenCalledWith({
      where: { emailVerified: true, members: { some: {} } },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      select: { id: true, members: { select: { role: true } } },
    });
  });

  it("does not transfer ownership to a former guest after their last membership is removed", async () => {
    const formerGuest = { id: "guest", members: [] };
    const owner = { id: "host", members: [{ role: "owner" }] };
    const findFirst = vi.fn(async ({ where, cursor }) => {
      const accounts = [formerGuest, owner];
      const start = cursor ? accounts.findIndex((user) => user.id === cursor.id) + 1 : 0;
      return (
        accounts.slice(start).find((user) => !where.members?.some || user.members.length) ?? null
      );
    });
    expect(await machineOwnerUserId({ user: { findFirst } } as never)).toBe(owner.id);
  });

  it("has no owner before anyone verified an email", async () => {
    const findFirst = vi.fn(async () => null);
    expect(await machineOwnerUserId({ user: { findFirst } } as never)).toBeNull();
  });
});
