// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import type { BotAccessDetails, SetBotAccessInput } from "@rakazo/contracts";
import { flush } from "@rakazo/core/test-async";
import { notifyManager } from "@tanstack/react-query";
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { activateUiLocale } from "../../../lib/locale/i18n";
import { createQueryRoot } from "../../../lib/query/query-root.test-support";
import { BotAccessSection } from "./bot-access-section";

const bots = vi.hoisted(() => ({
  getAccess: vi.fn(),
  setAccess: vi.fn(),
  list: vi.fn(),
  get: vi.fn(),
}));
vi.mock("../../../lib/query/rpc", () => {
  const rpc = { bots };
  return { rpc, rpcForSpace: () => rpc, createSpaceRpc: () => rpc, selectedSpaceId: () => null };
});

const access: BotAccessDetails = {
  botId: "bot",
  access: "space",
  spaceRole: "editor",
  updatedAt: "2026-01-01T00:00:00.000Z",
  canRestrictReason: null,
  owners: [
    { userId: "owner", name: "An", email: "an@example.test", isSpaceOwner: true, isBotOwner: true },
  ],
  members: [],
  spaceMembers: [
    { userId: "lan", name: "Lan", email: "lan@example.test" },
    { userId: "mai", name: "Mai", email: "mai@example.test" },
  ],
};

let root: ReturnType<typeof createQueryRoot>;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  Element.prototype.scrollIntoView = () => undefined;
  i18n.loadAndActivate({ locale: "en", messages: {} });
  notifyManager.setScheduler((callback) => callback());
  bots.getAccess.mockResolvedValue(access);
  bots.setAccess.mockImplementation(async (input: SetBotAccessInput) => ({
    ...access,
    ...input,
    members: input.members?.map((entry) => ({
      ...access.spaceMembers.find((person) => person.userId === entry.userId),
      ...entry,
    })),
  }));
  root = createQueryRoot(document.body.appendChild(document.createElement("div")));
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

async function click(element: HTMLElement | null | undefined) {
  if (!element) throw new Error("Missing control");
  await act(async () => element.click());
  await act(flush);
}

const button = (name: string) =>
  [...document.querySelectorAll("button")].find((el) => el.textContent === name);

async function pick(selector: string, choice: string) {
  await click(document.querySelector<HTMLElement>(selector));
  await click(
    [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(
      (el) => el.textContent === choice,
    ),
  );
}

async function restrict(privateChats = false) {
  await act(async () => root.render(<BotAccessSection botId="bot" privateChats={privateChats} />));
  await act(flush);
  await pick('button[id$="-access"]', "Selected people");
  expect(bots.setAccess).not.toHaveBeenCalled();
}

it("saves the chosen people and roles in one request without interrupting their access", async () => {
  await restrict();
  await pick('[aria-label="Add person"]', "Lan");
  await pick('[aria-label="Role for Lan"]', "Can edit");
  await pick('[aria-label="Add person"]', "Mai");
  expect(bots.setAccess).not.toHaveBeenCalled();
  await click(button("Save access"));
  expect(bots.setAccess).toHaveBeenCalledTimes(1);
  expect(bots.setAccess.mock.calls[0]?.[0]).toEqual({
    botId: "bot",
    access: "selected",
    members: [
      { userId: "lan", role: "editor" },
      { userId: "mai", role: "user" },
    ],
    expectedUpdatedAt: access.updatedAt,
  });
  expect(button("Save access")).toBeUndefined();
});

it("discards an unsaved selection and keeps private chats use-only", async () => {
  await restrict(true);
  await pick('[aria-label="Add person"]', "Lan");
  expect(document.querySelector('[aria-label="Role for Lan"]')).toBeNull();
  await click(button("Cancel"));
  expect(button("Everyone in Space")).toBeDefined();
  expect(bots.setAccess).not.toHaveBeenCalled();
});

it("does not apply a pending selection over newer settings", async () => {
  await restrict();
  await pick('[aria-label="Add person"]', "Lan");
  bots.getAccess.mockResolvedValue({ ...access, updatedAt: "2026-01-02T00:00:00.000Z" });
  await act(async () => root.queryClient.invalidateQueries());
  expect(button("Everyone in Space")).toBeDefined();
  expect(button("Save access")).toBeUndefined();
  expect(bots.setAccess).not.toHaveBeenCalled();
});

it("warns before granting access only to owners", async () => {
  await restrict();
  expect(document.body.textContent).toContain(
    "Only the bot owner and Space owners will have access.",
  );
  await click(button("Restrict to owners"));
  expect(bots.setAccess.mock.calls[0]?.[0]).toEqual({
    botId: "bot",
    access: "selected",
    members: [],
    expectedUpdatedAt: access.updatedAt,
  });
});

it("lets a Vietnamese user revert to everyone before a restriction takes effect", async () => {
  expect(await activateUiLocale("vi")).toBe("vi");
  await act(async () => root.render(<BotAccessSection botId="bot" privateChats={false} />));
  await act(flush);
  await pick('button[id$="-access"]', "Những người được chọn");
  await pick('[aria-label="Thêm người"]', "Lan");
  await pick('button[id$="-access"]', "Mọi người trong Không gian");
  expect(button("Mọi người trong Không gian")).toBeDefined();
  expect(document.querySelector('[aria-label="Thêm người"]')).toBeNull();
  expect(bots.setAccess).not.toHaveBeenCalled();
});
