// @vitest-environment ctrl-dom

import type { BotAvatarSet } from "@rakazo/contracts";
import { DEFAULT_BOT_AVATAR_COLOR } from "@rakazo/ui-web";
import { act, useState } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AvatarStudioPopover } from "./avatar-studio-popover";

let container: HTMLDivElement;
let root: Root;
const changed = vi.fn<(value: string, avatarSet?: BotAvatarSet) => void>();

function Harness({
  value: initial,
  avatarSet: initialSet,
}: {
  value: string;
  avatarSet?: BotAvatarSet;
}) {
  const [value, setValue] = useState(initial);
  const [avatarSet, setAvatarSet] = useState(initialSet);
  return (
    <AvatarStudioPopover
      value={value}
      identity="sample-bot"
      avatarSet={avatarSet}
      onChange={(next, nextSet) => {
        changed(next, nextSet);
        setValue(next);
        if (nextSet !== undefined) setAvatarSet(nextSet);
      }}
    />
  );
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  window.matchMedia ??= ((query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  })) as typeof window.matchMedia;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  changed.mockClear();
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});
function button(name: string) {
  const found = [...document.querySelectorAll<HTMLButtonElement>("button")].find(
    (node) => node.getAttribute("aria-label") === name || node.textContent === name,
  );
  if (!found) throw new Error(`Missing button ${name}`);
  return found;
}
async function click(name: string) {
  await act(async () => button(name).click());
}
async function render(value: string, avatarSet?: BotAvatarSet, key = "initial") {
  await act(async () => root.render(<Harness key={key} value={value} avatarSet={avatarSet} />));
}

describe("selectable bot icon sets", () => {
  it.each(["organic", "rakazo", "graphic", "matte", "birds"] as const)(
    "shows only the VNBot mascots for %s without saving on open",
    async (set) => {
      await render("#10B981::wear_mail.none.sailor", set);
      const portrait = document.querySelector<HTMLElement>("[data-vnbot-avatar]")!;
      expect(portrait.style.getPropertyValue("--body")).toBe("#10B981");
      await click("Customize bot avatar");
      expect(document.querySelectorAll('[data-testid^="vnbot-shape-"]')).toHaveLength(8);
      expect(
        document.querySelector(".rakazo-logo-avatar,.rakazo-organic-avatar,.rakazo-shape-avatar"),
      ).toBeNull();
      expect(document.body.textContent).not.toMatch(/Classic|Original|Graphic|Matte|Birds|Rakazo/i);
      await click("Upload");
      await click("Bot");
      expect(changed).not.toHaveBeenCalled();
      await click("Sen");
      expect(changed).toHaveBeenCalledExactlyOnceWith("#10B981::shape_4", "vnbot");
      expect(
        document.querySelector('[data-testid="avatar-studio-trigger"] [data-vnbot-shape="sen"]'),
      ).not.toBeNull();
    },
  );
  it.each(["vnbot", "rakazo", "organic", "graphic"] as const)(
    "preserves a %s photo until Reset selects Nón",
    async (set) => {
      const photo = "data:image/png;base64,YQ==";
      await render(photo, set);
      await click("Customize bot avatar");
      expect(document.querySelectorAll(`img[src="${photo}"]`)).toHaveLength(2);
      expect(changed).not.toHaveBeenCalled();
      await click("Reset");
      expect(changed).toHaveBeenCalledExactlyOnceWith(
        `${DEFAULT_BOT_AVATAR_COLOR}::shape_0`,
        "vnbot",
      );
      expect(document.querySelector(`img[src="${photo}"]`)).toBeNull();
      expect(button("Nón").getAttribute("aria-pressed")).toBe("true");
    },
  );
  it.each(["organic", "rakazo", "birds"] as const)(
    "preserves the %s shape index on recolour and saves VNBot on explicit selection",
    async (set) => {
      await render("#10B981::shape_7", set);
      await click("Customize bot avatar");
      expect(button("Áo dài").getAttribute("aria-pressed")).toBe("true");
      expect(changed).not.toHaveBeenCalled();
      await click("Color #8B5CF6");
      expect(changed).toHaveBeenCalledExactlyOnceWith("#8B5CF6::shape_7", undefined);
      await click("Sen");
      expect(changed).toHaveBeenLastCalledWith("#8B5CF6::shape_4", "vnbot");
    },
  );
  it("selects five VNBot shapes, preserves the shape when recolouring and on reload", async () => {
    await render("#10B981", "vnbot");
    await click("Customize bot avatar");
    const tiles = [
      ...document.querySelectorAll<HTMLButtonElement>('[data-testid^="vnbot-shape-"]'),
    ];
    expect(tiles).toHaveLength(8);
    expect(tiles.map((node) => node.dataset.testid)).toEqual([
      "vnbot-shape-non",
      "vnbot-shape-chung",
      "vnbot-shape-aodai",
      "vnbot-shape-ran",
      "vnbot-shape-sen",
      "vnbot-shape-suong",
      "vnbot-shape-longden",
      "vnbot-shape-tre",
    ]);
    expect(tiles[0]!.getAttribute("aria-label")).toBe("Nón");
    expect(tiles.every((node) => node.querySelector("[data-vnbot-avatar]"))).toBe(true);
    expect(
      [...document.querySelectorAll("button")].some(
        (node) => node.getAttribute("aria-label") === "wedge",
      ),
    ).toBe(false);
    await act(async () => tiles[4]!.click());
    expect(changed).toHaveBeenLastCalledWith("#10B981::shape_4", undefined);
    await click("Color #8B5CF6");
    expect(changed).toHaveBeenLastCalledWith("#8B5CF6::shape_4", undefined);
    await render("#8B5CF6::shape_4", "vnbot", "reload");
    await click("Customize bot avatar");
    expect(
      document.querySelector('[data-testid="vnbot-shape-sen"]')?.getAttribute("aria-pressed"),
    ).toBe("true");
    expect(
      document.querySelector('[data-testid="avatar-studio-trigger"] [data-vnbot-shape="sen"]'),
    ).not.toBeNull();
  });
});
