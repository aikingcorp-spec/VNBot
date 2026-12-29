import { expect, it } from "vitest";
import { serverAdminCopy } from "./server-admin.js";

it("never tells a machine owner to ask a server operator for shared settings", () => {
  const setup = { role: "member" as const, needsVerification: false, standalone: false };
  expect(serverAdminCopy(setup, "owner@example.test", true).detail).not.toMatch(
    /server operator|người vận hành máy chủ/i,
  );
  expect(serverAdminCopy(setup, "owner@example.test", true).detail).toContain(
    "Bạn chưa bật quyền quản trị cho máy này",
  );
  expect(serverAdminCopy(setup, "guest@example.test", false).detail).toBe(
    "Ask your server operator for access to shared settings.",
  );
});
