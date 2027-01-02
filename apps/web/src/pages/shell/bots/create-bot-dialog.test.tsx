// @vitest-environment ctrl-dom

import type { BotAvatarSet, Space } from "@rakazo/contracts";
import { BOT_COLORS, DEFAULT_NEW_BOT_AVATAR_SET } from "@rakazo/contracts";
import type { ExistingBotLook } from "@rakazo/core";
import { seededVnbotBodyColor } from "@rakazo/core";
import { deferred } from "@rakazo/core/test-async";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot as createReactRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { spaceQueries } from "../../../lib/query/query";
import type { CreateBotDialogInput } from "./create-bot-dialog";

import { CreateBotDialog } from "./create-bot-dialog";

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  window.matchMedia ??= ((query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

async function render(
  onCreate: (input: CreateBotDialogInput) => Promise<void>,
  avatarSet: BotAvatarSet = "organic",
  spaces: Space[] = [],
  currentSpaceId: string | null = spaces[0]?.id ?? null,
  bots: readonly ExistingBotLook[] = [],
) {
  await act(async () => {
    root.render(
      <CreateBotDialog
        avatarSet={avatarSet}
        bots={bots}
        spaces={spaces}
        currentSpaceId={currentSpaceId}
        onCancel={() => undefined}
        onCreate={onCreate}
      />,
    );
  });
}

const twoSpaces = [
  { id: "space-a", name: "Alpha" },
  { id: "space-b", name: "Beta" },
] as Space[];

function button(name: string) {
  const found = [...document.querySelectorAll("button")].find(
    (element) => element.getAttribute("aria-label") === name || element.textContent === name,
  );
  if (!found) throw new Error(`No button ${name}`);
  return found;
}

async function typeName(value: string) {
  const input = document.querySelector<HTMLInputElement>('input[placeholder="Name your bot"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function click(element: HTMLElement) {
  await act(async () => {
    element.click();
  });
}

describe("CreateBotDialog", () => {
  it("keeps a member from creating a bot in a Space where only its owner can", async () => {
    queryClient.setQueryData(spaceQueries(null, "space-b").spacePolicy.get.queryKey(), {
      model: null,
      membersCreateBots: false,
      allowedTools: null,
      canEdit: false,
    });
    await render(async () => undefined, "organic", twoSpaces, "space-b");
    await typeName("Scout");
    expect(button("Create").disabled).toBe(true);
  });

  it("creates only once the name is not blank", async () => {
    const onCreate = vi.fn(async () => undefined);
    await render(onCreate);
    expect(button("Create").disabled).toBe(true);
    await typeName("   ");
    expect(button("Create").disabled).toBe(true);
    await typeName("  Scout  ");
    expect(button("Create").disabled).toBe(false);
  });

  it("starts with VNBot mascots and sends the selected mascot set", async () => {
    const onCreate = vi.fn(async (_input: CreateBotDialogInput) => undefined);
    await render(onCreate, DEFAULT_NEW_BOT_AVATAR_SET);
    expect(button("Nón").getAttribute("aria-pressed")).toBe("true");
    expect(document.querySelector("[data-vnbot-avatar]")?.getAttribute("data-vnbot-shape")).toBe(
      "non",
    );
    await click(button("Sen"));
    await typeName("Scout");
    await click(button("Create"));
    expect(onCreate.mock.lastCall?.[0]).toMatchObject({
      name: "Scout",
      avatarSet: "vnbot",
      color: expect.stringContaining("::shape_4"),
    });
    expect(onCreate.mock.lastCall?.[0].id).toMatch(/^c[a-z0-9]{24}$/);
    expect(onCreate.mock.lastCall?.[0]).not.toHaveProperty("avatarFamily");
  });

  it.each(["graphic", "matte", "birds", "rakazo", "organic"] as const)(
    "starts a new bot on Nón for a saved %s preference",
    async (set) => {
      const create = vi.fn(async (_input: CreateBotDialogInput) => undefined);
      await render(create, set);
      expect(button("Nón").getAttribute("aria-pressed")).toBe("true");
      await typeName("Scout");
      await click(button("Create"));
      expect(create.mock.lastCall?.[0]).toMatchObject({
        avatarSet: "vnbot",
        color: expect.stringContaining("::shape_0"),
      });
    },
  );

  it("preserves an explicitly chosen VNBot colour through a failed create and retry", async () => {
    const onCreate = vi
      .fn(async (_input: CreateBotDialogInput) => undefined)
      .mockRejectedValueOnce(new Error("Try again"));
    await render(onCreate, "rakazo");
    await click(button("Color #10B981"));
    await typeName("Scout");
    await click(button("Create"));
    expect(onCreate.mock.lastCall?.[0]).toMatchObject({ color: "#10B981::shape_0" });
    await click(button("Create"));
    expect(onCreate.mock.lastCall?.[0]).toMatchObject({ color: "#10B981::shape_0" });
  });

  it("holds the submitted look until creation fails and allows a new look on retry", async () => {
    const request = deferred<undefined>();
    const onCreate = vi
      .fn(async (_input: CreateBotDialogInput) => undefined)
      .mockImplementationOnce(() => request.promise);
    await render(onCreate, "organic", twoSpaces);
    await typeName("Scout");
    await click(button("Sen"));
    await click(button("Color #10B981"));
    await click(button("Create"));

    await click(button("Bánh chưng"));
    await click(button("Color #F97316"));
    expect(button("Sen").getAttribute("aria-pressed")).toBe("true");
    expect(button("Color #10B981").getAttribute("aria-pressed")).toBe("true");
    expect(document.querySelector('input[placeholder="Name your bot"]')?.matches(":disabled")).toBe(
      true,
    );
    await click(document.querySelector<HTMLElement>('[data-testid="create-bot-space"]')!);
    expect(document.querySelector('[role="option"]')).toBeNull();

    await act(async () => request.reject(new Error("Try again")));
    await click(button("Bánh chưng"));
    await click(button("Color #F97316"));
    await click(button("Create"));
    expect(onCreate.mock.lastCall?.[0]).toMatchObject({
      name: "Scout",
      color: "#F97316::shape_1",
      avatarSet: "vnbot",
    });
  });

  it.each(["Nón", "Bánh chưng", "Áo dài", "Khăn rằn", "Sen", "Sương", "Lồng đèn", "Tre"])(
    "sends the %s mascot and selected colour without an organic family",
    async (label) => {
      const onCreate = vi.fn(async (_input: CreateBotDialogInput) => undefined);
      await render(onCreate);
      expect(document.querySelectorAll('[role="tab"]')).toHaveLength(0);
      const choices = [...document.querySelectorAll('[data-testid^="vnbot-shape-"]')];
      expect(choices).toHaveLength(8);
      const index = choices.indexOf(button(label));
      await click(button(label));
      await click(button("Color #10B981"));
      await typeName("Scout");
      await click(button("Create"));
      expect(onCreate.mock.lastCall?.[0]).toEqual({
        name: "Scout",
        id: expect.stringMatching(/^c[a-z0-9]{24}$/),
        avatarSet: "vnbot",
        color: `#10B981::shape_${index}`,
      });
    },
  );

  it("hides the space selector when the account has one space", async () => {
    await render(async () => undefined, "organic", [twoSpaces[0]!]);
    expect(document.querySelector('[data-testid="create-bot-space"]')).toBeNull();
  });

  it("offers a space selector and creates in the current space by default", async () => {
    const onCreate = vi.fn(async (_input: CreateBotDialogInput) => undefined);
    await render(onCreate, "organic", twoSpaces, "space-b");
    expect(document.querySelector('[data-testid="create-bot-space"]')?.textContent).toBe("Beta");
    await typeName("Scout");
    await click(button("Create"));
    expect(onCreate.mock.lastCall?.[0]).not.toHaveProperty("spaceId");
  });

  it("uses the VNBot palette even with an existing Classic roster", async () => {
    const onCreate = vi.fn(async (_input: CreateBotDialogInput) => undefined);
    const existing = BOT_COLORS.slice(0, -1).map((color, index) => ({
      id: `bot-${index}`,
      color,
    }));
    await render(onCreate, "organic", [], null, existing);
    await typeName("Scout");
    await click(button("Create"));
    const created = onCreate.mock.lastCall![0];
    expect(created.color).toBe(`${seededVnbotBodyColor(created.id!)}::shape_0`);
  });

  it("keeps the VNBot preview when switching spaces", async () => {
    const onCreate = vi.fn(async (_input: CreateBotDialogInput) => undefined);
    const unusedInBeta = BOT_COLORS[0]!;
    const spacesWithBots = [
      {
        id: "space-a",
        name: "Alpha",
        bots: [{ id: "a-1", color: unusedInBeta }],
      },
      {
        id: "space-b",
        name: "Beta",
        bots: BOT_COLORS.slice(1).map((color, index) => ({ id: `b-${index}`, color })),
      },
    ] as Space[];
    await render(onCreate, "organic", spacesWithBots, "space-a");
    const preview = document.querySelector("[data-vnbot-avatar]")!.outerHTML;
    await click(document.querySelector<HTMLElement>('[data-testid="create-bot-space"]')!);
    const betaOption = [...document.querySelectorAll('[role="option"]')].find(
      (element) => element.textContent === "Beta",
    ) as HTMLElement;
    await click(betaOption);
    await typeName("Scout");
    await click(button("Create"));
    expect(document.querySelector("[data-vnbot-avatar]")!.outerHTML).toBe(preview);
    expect(onCreate.mock.lastCall?.[0]).toMatchObject({
      spaceId: "space-b",
      avatarSet: "vnbot",
      color: expect.stringMatching(/::shape_0$/),
    });
  });

  it("shows the error and stays open when creating fails", async () => {
    await render(async () => {
      throw new Error("Bot limit reached");
    });
    await typeName("Scout");
    await click(button("Create"));
    expect(document.querySelector('[data-testid="create-bot-error"]')?.textContent).toBe(
      "Bot limit reached",
    );
    expect(document.querySelector('[data-testid="create-bot-dialog"]')).not.toBeNull();
  });
});

it("retains the preview identity and colour through rerenders and a retry", async () => {
  const onCreate = vi
    .fn(async (_input: CreateBotDialogInput) => undefined)
    .mockRejectedValueOnce(new Error("Try again"));
  await render(onCreate, DEFAULT_NEW_BOT_AVATAR_SET);
  const colour = document.querySelector("[data-vnbot-avatar]")!.outerHTML;
  await typeName("First name");
  await render(onCreate, DEFAULT_NEW_BOT_AVATAR_SET);
  expect(document.querySelector("[data-vnbot-avatar]")!.outerHTML).toBe(colour);
  await click(button("Create"));
  const first = onCreate.mock.lastCall![0];
  await typeName("Retry name");
  await click(button("Create"));
  const second = onCreate.mock.lastCall![0];
  expect(first.id).toMatch(/^c[a-z0-9]{24}$/);
  expect(second.id).toBe(first.id);
  expect(second.color).toBe(first.color);
  expect(second.avatarSet).toBe("vnbot");
});

let queryClient: QueryClient;

/** Saves need a query client; each root gets its own. */
function createRoot(container: Element) {
  const root = createReactRoot(container);
  queryClient = new QueryClient();
  return {
    render: (node: ReactNode) =>
      root.render(<QueryClientProvider client={queryClient}>{node}</QueryClientProvider>),
    unmount: () => root.unmount(),
  };
}

it("E01 submits one blank bot when Create is clicked twice", async () => {
  const saving = deferred<void>();
  const onCreate = vi.fn(() => saving.promise);
  await render(onCreate);
  await typeName("Scout");
  const submit = button("Create");
  await act(async () => {
    submit.click();
    submit.click();
  });
  expect(onCreate).toHaveBeenCalledTimes(1);
  await act(async () => saving.resolve());
});
