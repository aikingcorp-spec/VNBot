import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { i18n } from "@lingui/core";
import { formatter } from "@lingui/format-po";
import { expect, it } from "vitest";
import { serverAdminCopy } from "./server-admin.js";

it("never tells a machine owner to ask a server operator for shared settings", async () => {
  const filename = fileURLToPath(new URL("../../locales/vi/messages.po", import.meta.url));
  const catalog = await formatter().parse(readFileSync(filename, "utf8"), {
    locale: "vi",
    sourceLocale: "en",
    filename,
  });
  i18n.loadAndActivate({
    locale: "vi",
    messages: Object.fromEntries(
      Object.entries(catalog).map(([id, entry]) => [id, entry.translation || entry.message || id]),
    ),
  });
  const setup = { role: "member" as const, needsVerification: false, standalone: false };
  expect(serverAdminCopy(setup, "owner@example.test", true).detail).not.toMatch(
    /server operator|người vận hành máy chủ/i,
  );
  expect(serverAdminCopy(setup, "owner@example.test", true).detail).toContain(
    "Bạn chưa bật quyền quản trị cho máy này",
  );
  i18n.loadAndActivate({ locale: "en", messages: {} });
  expect(serverAdminCopy(setup, "guest@example.test", false).detail).toBe(
    "Ask your server operator for access to shared settings.",
  );
});
