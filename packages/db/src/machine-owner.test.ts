import { describe, expect, it, vi } from "vitest";
import { machineOwnerUserId } from "./machine-owner.js";

describe("machineOwnerUserId", () => {
  it("uses the first eligible membership, not the age of a returning guest's account", async () => {
    const findFirst = vi.fn(async () => ({ id: "m1", userId: "first-user", role: "owner" }));
    expect(await machineOwnerUserId({ member: { findFirst } } as never)).toBe("first-user");
    expect(findFirst).toHaveBeenCalledWith({
      where: { user: { emailVerified: true }, role: { not: "guest" } },
      orderBy: [
        { user: { machineOwnerAtUpgrade: "desc" } },
        { createdAt: "asc" },
        { user: { createdAt: "asc" } },
        { userId: "asc" },
        { id: "asc" },
      ],
      select: { id: true, userId: true, role: true },
    });
  });

  it("skips guest-only roles even when stored as a list", async () => {
    const findFirst = vi
      .fn()
      .mockResolvedValueOnce({ id: "g", userId: "guest", role: "guest, guest" })
      .mockResolvedValueOnce({ id: "m1", userId: "host", role: "owner" });
    expect(await machineOwnerUserId({ member: { findFirst } } as never)).toBe("host");
    expect(findFirst).toHaveBeenLastCalledWith(
      expect.objectContaining({ cursor: { id: "g" }, skip: 1 }),
    );
  });

  it("has no owner before anyone verified an email", async () => {
    const findFirst = vi.fn(async () => null);
    expect(await machineOwnerUserId({ member: { findFirst } } as never)).toBeNull();
  });
});
