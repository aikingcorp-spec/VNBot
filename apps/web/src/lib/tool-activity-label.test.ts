import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { i18n } from "@lingui/core";
import { formatter } from "@lingui/format-po";
import { humanizeToolName } from "@rakazo/core";
import { builtinToolNames } from "@rakazo/i18n/builtin-tool-labels";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  askCardDetail,
  askCardText,
  builtinToolOfStepLabel,
  failedRecordedStep,
  finishedRecordedStep,
  isToolActivityLine,
  stoppedRecordedStep,
  toolActivityLine,
  toolStepLabel,
  usingKnownTool,
} from "./tool-activity-label";

/**
 * The catalog keyed by English text, under a locale of its own: another test file in the same
 * worker may have loaded the compiled Vietnamese catalog, and merging into it would translate the
 * labels this file expects in English.
 */
const CATALOG_LOCALE = "vi-x-catalog";

beforeAll(async () => {
  const filename = fileURLToPath(
    new URL("../../../../packages/i18n/locales/vi/messages.po", import.meta.url),
  );
  const catalog = await formatter().parse(readFileSync(filename, "utf8"), {
    locale: "vi",
    sourceLocale: "en",
    filename,
  });
  i18n.load(
    CATALOG_LOCALE,
    Object.fromEntries(
      Object.entries(catalog).map(([id, entry]) => [
        entry.message || id,
        entry.translation || entry.message || id,
      ]),
    ),
  );
  i18n.activate(CATALOG_LOCALE);
});
afterAll(() => i18n.activate("en"));

// Tests run the Lingui macro as plain English, so the Vietnamese forms are read from the catalog.
const vi = (id: string, values: Record<string, string>) => i18n._({ id, values });

describe("tool status lines", () => {
  it("has Vietnamese forms that keep the detail", () => {
    expect(vi("Searching the web", {})).toBe("Đang tìm trên web");
    expect(vi("Searching the web: {detail}", { detail: "giá vàng SJC" })).toBe(
      "Đang tìm trên web: giá vàng SJC",
    );
    expect(vi("Using {server}: {tool}", { server: "github", tool: "create_issue" })).toBe(
      "Đang dùng github: create_issue",
    );
    expect(vi("Using the page", {})).toBe("Đang thao tác trên trang");
  });

  it("wraps a connector label once and leaves built-in detail alone", () => {
    expect(toolActivityLine("Search emails", "MAIL_SEARCH")).toBe("Using Search emails");
    expect(toolActivityLine("Using github: create issue", "mcp__github__create_issue")).toBe(
      "Using github: create issue",
    );
    expect(toolActivityLine("Chào bạn", "shell")).toBe("Chào bạn");
  });

  it("shows text it does not know as written", () => {
    expect(isToolActivityLine("Chào bạn")).toBe(false);
    expect(toolActivityLine("Chào bạn")).toBe("Chào bạn");
  });

  // Every line the server can write must have a translated form, so a new line in
  // describeToolActivity cannot ship in English.
  it("covers every line describeToolActivity can return", () => {
    const source = readFileSync(
      fileURLToPath(
        new URL(
          "../../../../packages/adapters/src/runtime/pi/tools/tool-activity.ts",
          import.meta.url,
        ),
      ),
      "utf8",
    );
    const body = source.slice(source.indexOf("const BUILTIN_TOOL_ACTIVITY"));
    const returned = [...body.matchAll(/`([A-Z][^`]*)`|"([A-Z][^"]*)"/gu)]
      .map((match) => match[1] ?? match[2] ?? "")
      // The skill labels are the start of one templated line.
      .map((line) => (/^(?:Creating|Updating) skill$/u.test(line) ? `${line}: x` : line))
      .map((line) => line.replace(/\$\{[^}]*\}/gu, "x"));
    expect(returned.length).toBeGreaterThan(100);
    for (const line of returned) expect(isToolActivityLine(line), line).toBe(true);
    expect(isToolActivityLine("Running tools")).toBe(true);
  });
});

describe("tool step labels", () => {
  it("finds the built-in tool behind every recorded label", () => {
    for (const name of builtinToolNames())
      expect(builtinToolOfStepLabel(humanizeToolName(name)), name).toBe(name);
  });

  it("keeps a connector tool label as recorded", () => {
    expect(toolStepLabel("Create issue")).toBe("Create issue");
  });

  // A call whose detail is still empty is trimmed to "Reading" or "Searching the web:".
  it("recognizes a line whose detail is still empty", () => {
    for (const line of ["Searching the web:", "Reading", "Running:", "Using"])
      expect(isToolActivityLine(line), line).toBe(true);
    expect(toolActivityLine("Searching the web:")).toBe("Searching the web:");
    expect(toolActivityLine("Using")).toBe("Using a tool");
    expect(vi("Using a tool", {})).toBe("Đang dùng một công cụ");
    expect(vi("Using {name}", { name: "x y" })).toBe("Đang dùng x y");
  });

  it("names a known tool without keeping a command or a path", () => {
    expect(usingKnownTool("shell")).toBe("Running a task");
    expect(usingKnownTool("read_file")).toBe("Reading a file");
    expect(finishedRecordedStep("Read file")).toBe("Finished Read file");
    expect(failedRecordedStep("Read file")).toBe("Couldn't finish Read file");
    expect(stoppedRecordedStep("Shell")).toBe("Stopped Task");
    for (const phrase of [
      usingKnownTool("shell"),
      finishedRecordedStep("Read file"),
      failedRecordedStep("Read file"),
    ]) {
      expect(phrase).not.toContain("/home/aiking");
      expect(phrase).not.toContain("rm -rf");
    }
  });

  it("translates the approval card question and names the built-in tool", () => {
    expect(askCardText("Review before web_fetch → sjc.com.vn")).toBe(
      "Review before Web fetch → sjc.com.vn",
    );
    expect(askCardText("Review before GMAIL_SEND_EMAIL")).toBe("Review before GMAIL_SEND_EMAIL");
    expect(vi("Review before {action}", { action: "Tải trang web → sjc.com.vn" })).toBe(
      "Xem lại trước khi Tải trang web → sjc.com.vn",
    );
    expect(askCardText("Allow Web fetch → sjc.com.vn?")).toBe("Allow Web fetch → sjc.com.vn?");
    expect(vi("Allow {action}?", { action: "Tải trang web → sjc.com.vn" })).toBe(
      "Cho phép Tải trang web → sjc.com.vn?",
    );
    expect(vi("Run on your computer?", {})).toBe("Chạy trên máy của bạn?");
    expect(vi("Create space “{name}”?", { name: "Kinh doanh" })).toBe(
      "Tạo không gian “Kinh doanh”?",
    );
    expect(vi("Update “{name}”?", { name: "Báo cáo sáng" })).toBe("Cập nhật “Báo cáo sáng”?");
    expect(askCardText("Pick one")).toBe("Pick one");
  });

  it("reads a schedule card's fields as words, without cron or zone ids", () => {
    const detail = [
      "Name: Tin mỹ phẩm",
      "Cron: 0 8 * * *",
      "Timezone: Asia/Ho_Chi_Minh",
      "In chat: No",
      "Prompt: Tìm 5 tin mới",
    ].join("\n");
    expect(askCardDetail(detail, { fields: true }).split("\n")).toEqual([
      "Name: Tin mỹ phẩm",
      "Repeats: Every day at 8:00",
      "Time zone: Vietnam time",
      "Runs in this chat: No",
      "Prompt: Tìm 5 tin mới",
    ]);
    expect(vi("Name", {})).toBe("Tên");
    expect(vi("Time zone", {})).toBe("Múi giờ");
    expect(vi("Vietnam time", {})).toBe("Giờ Việt Nam");
    expect(vi("{place} time", { place: "Tokyo" })).toBe("Giờ Tokyo");
    expect(vi("No", {})).toBe("Không");
    expect(vi("Every day", {})).toBe("Mỗi ngày");
  });

  it("keeps a command or instruction text as written, and an app's own fields", () => {
    expect(askCardDetail("Name: keep\nIn chat: No")).toBe("Name: keep\nIn chat: No");
    expect(askCardDetail("Max results: 5", { fields: true })).toBe("Max results: 5");
  });
});

it("keeps arbitrary tool ids and recorded labels off the default status", () => {
  const raw = "shell /home/aiking/private-file";
  expect(usingKnownTool(raw)).toBe("Working…");
  expect(finishedRecordedStep(raw)).toBe("Done");
  expect(failedRecordedStep(raw)).toBe("Couldn't finish");
  expect(stoppedRecordedStep(raw)).toBe("Stopped");
});

it("gives every built-in tool a plain status line without raw names, commands or paths", () => {
  for (const name of builtinToolNames()) {
    const label = usingKnownTool(name);
    expect(label.length, name).toBeGreaterThan(0);
    expect(label, name).not.toContain("_");
    expect(label, name).not.toContain("/home/example");
    expect(label, name).not.toContain("rm -rf");
    expect(label, name).not.toBe("Working…");
  }
});

it("names the site being read, never the rest of its address", () => {
  expect(
    usingKnownTool("web_fetch", "Reading page: https://www.example.com/gia-dinh?token=x"),
  ).toBe("Reading example.com");
  expect(usingKnownTool("browser_navigate", "Opening page: https://shop.example.com/a")).toBe(
    "Reading shop.example.com",
  );
  for (const odd of ["Reading page: not a url", "Reading page: http://localhost:3000/x", undefined])
    expect(usingKnownTool("web_fetch", odd)).toBe("Reading the page");
});

it("does not describe reading as doing, or doing as reading", () => {
  expect(usingKnownTool("schedule_list")).not.toBe(usingKnownTool("schedule_create"));
  expect(usingKnownTool("read_email")).not.toBe(usingKnownTool("send_email"));
  expect(usingKnownTool("list_fleet")).not.toBe(usingKnownTool("spawn_bot"));
  expect(usingKnownTool("list_reminders")).not.toBe(usingKnownTool("create_reminder"));
});

it("shows only a short plain topic from a web search", () => {
  expect(usingKnownTool("web_search", "Searching the web: món chay dễ làm")).toBe(
    "Searching the web: món chay dễ làm",
  );
  for (const query of [
    "https://example.test/x?token=fake",
    "/home/private",
    "<tag>text</tag>",
    "password example",
    "Bearer fake",
    "api key sample",
    "otp 123456",
    "a".repeat(64),
  ]) {
    expect(usingKnownTool("web_search", `Searching the web: ${query}`)).toBe(
      "Looking for information online",
    );
  }
  expect(usingKnownTool("read_email", "Running: unrelated")).toBe("Checking messages");
});

it.each([
  ["read_mac_mail", "Checking messages"],
  ["send_email", "Sending a message"],
  ["delete_email", "Deleting a message"],
  ["draft_mac_mail", "Writing a message"],
  ["ticket_get", "Checking your task list"],
  ["schedule_cancel", "Cancelling a schedule"],
  ["skill_update", "Updating instructions"],
  ["forget_memory", "Removing a memory"],
  ["spawn_bot", "Creating a bot"],
])("names the action for %s", (tool, label) => {
  expect(usingKnownTool(tool)).toBe(label);
});
