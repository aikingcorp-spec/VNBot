import { i18n } from "@lingui/core";
import type { ModelCatalogEntry, ModelCredential } from "@rakazo/contracts";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { MobileMe } from "../api/mobile-types";
import { useScreenQuery } from "../query/screen-query";
import { composerModelChip, useComposerModel } from "./composer-model";

vi.mock("../query/query", () => ({ rpcQuery: vi.fn() }));
vi.mock("../query/screen-query", () => ({ useScreenQuery: vi.fn() }));

const me = { defaultProvider: "acme", defaultModel: "fast" } as MobileMe;
const catalog = [
  { provider: "acme", id: "fast", label: "Fast", providerName: "Acme" },
  {
    provider: "acme",
    id: "smart",
    label: "Smart",
    providerName: "Acme",
    thinkingLevels: ["low", "high"],
  },
] as unknown as ModelCatalogEntry[];
const credentials = [{ provider: "acme", label: "Acme" }] as unknown as ModelCredential[];

// The shared level labels read the active catalog.
i18n.load("en", {});
i18n.activate("en");

describe("composerModelChip", () => {
  it("names the Space default's model without its connection", () => {
    expect(composerModelChip({}, me, catalog, credentials)).toEqual({ label: "Fast" });
  });

  it("names the bot's own model and its thinking", () => {
    expect(
      composerModelChip(
        { modelProvider: "acme", modelId: "smart", thinkingLevel: "high" },
        me,
        catalog,
        credentials,
      ),
    ).toEqual({ label: "Smart", thinking: "High" });
  });

  it("names the AI that answers while the bot's own has no connection, and says why", () => {
    expect(
      composerModelChip(
        { modelProvider: "gone", modelId: "own-model", thinkingLevel: "high" },
        {
          ...me,
          defaultModel: "smart",
          unconnectedBotModels: [{ provider: "gone", modelId: "own-model", status: "missing" }],
        },
        catalog,
        credentials,
      ),
    ).toMatchObject({
      label: "Smart",
      note: expect.stringContaining("This bot uses Smart for now"),
    });
  });

  it("asks for a model when the bot's connection is unavailable", () => {
    expect(
      composerModelChip(
        { modelProvider: "acme", modelId: "smart", modelConnectionUnavailable: true },
        me,
        catalog,
        credentials,
      ),
    ).toMatchObject({
      label: "Choose a model",
      note: expect.stringContaining("This bot can’t answer"),
    });
  });

  it("still names the Space default's model with nothing connected", () => {
    expect(composerModelChip({}, me, catalog, [])).toEqual({ label: "Fast" });
  });
});

it("waits for the Space model setting before offering a model change", () => {
  const profile = { ...me, chatPreferences: { composerModelPicker: true } } as MobileMe;
  function Chip() {
    return useComposerModel("bot", profile)?.label ?? null;
  }
  function renderWithPolicy(policy: unknown) {
    for (const data of [{}, catalog, credentials, policy, undefined]) {
      vi.mocked(useScreenQuery).mockReturnValueOnce({ data } as ReturnType<typeof useScreenQuery>);
    }
    return renderToStaticMarkup(createElement(Chip));
  }

  expect(renderWithPolicy(undefined)).toBe("");
  expect(renderWithPolicy({ model: { provider: "acme", modelId: "smart" } })).toBe("");
  expect(renderWithPolicy({ model: null })).toBe("Fast");
});

it("offers a connected backup for an editable bot when the picker is enabled", () => {
  const profile = { ...me, chatPreferences: { composerModelPicker: true } } as MobileMe;
  function Backup() {
    return useComposerModel("bot", profile, true)?.backup?.label ?? null;
  }
  function renderBackup(canEdit: boolean, isFetching = false) {
    for (const data of [
      { canEdit },
      catalog,
      credentials,
      { model: null },
      [
        { provider: "acme", modelId: "fast" },
        { provider: "acme", modelId: "smart" },
      ],
    ]) {
      vi.mocked(useScreenQuery).mockReturnValueOnce({ data, isFetching } as ReturnType<
        typeof useScreenQuery
      >);
    }
    return renderToStaticMarkup(createElement(Backup));
  }

  expect(renderBackup(false)).toBe("");
  expect(renderBackup(true)).toBe("Smart");
  // A list on its way may no longer hold the backup, so there is no button meanwhile.
  expect(renderBackup(true, true)).toBe("");
});
