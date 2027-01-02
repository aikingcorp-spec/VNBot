import type { ModelCatalogEntry, ModelCredential } from "@rakazo/contracts";
import { describe, expect, it } from "vitest";
import { connectedModelChoices } from "../models/model-providers.js";
import {
  botModelKey,
  botModelPick,
  botModelSelection,
  botModelState,
  fallbackModelOffer,
  hasWarmPromptCache,
  lastAssistantReplyAt,
} from "./bot-model.js";

const credentials = [{ provider: "acme", label: "Acme" }] as unknown as ModelCredential[];
const catalog = [
  { provider: "acme", id: "fast", label: "Fast", thinkingLevels: ["off", "low", "high"] },
  { provider: "acme", id: "plain", label: "Plain" },
] as unknown as ModelCatalogEntry[];
const me = { defaultProvider: "acme", defaultModel: "fast" };

describe("botModelState", () => {
  it("offers deployment-only models to bots but not routines", () => {
    const input = {
      credentials: [],
      catalog: [{ ...catalog[0]!, managed: true }],
      me: null,
      modelKey: "",
    };
    expect(botModelState(input).choices.map((row) => row.key)).toContain("acme::fast");
    expect(
      botModelState({ ...input, byConnection: false }).choices.map((row) => row.key),
    ).not.toContain("acme::fast");
  });

  it("uses the preferred connection's thinking default for another catalog model", () => {
    const state = botModelState({
      credentials: ["a", "b"].map((id, preferenceRank) => ({
        id,
        provider: "acme",
        label: id,
        modelId: id,
        preferenceRank,
        hasKey: true,
        isDefault: false,
        modelSettings: {
          fast: { reasoning: true, thinkingLevel: preferenceRank ? "high" : "low" },
        },
      })),
      catalog,
      me: null,
      modelKey: "acme::fast",
      byConnection: false,
    });
    expect(state.defaultThinkingLevel).toBe("low");
  });

  it("shows the Space default's model and thinking levels while the bot follows it", () => {
    const state = botModelState({
      credentials,
      catalog,
      me,
      modelKey: "",
    });
    expect(state.selectedModelKey).toBe("");
    expect(state.defaultEntry?.label).toBe("Fast");
    expect(state.shownKey).toBe("acme::fast");
    expect(state.choices.map((choice) => choice.key)).toEqual(["acme::fast", "acme::plain"]);
    expect(state.thinkingLevels).toEqual(["low", "high"]);
    expect(state.defaultThinkingLevel).toBe("high");
  });

  it("names the level the model's own settings chose as its default", () => {
    const state = botModelState({
      credentials: [
        {
          provider: "acme",
          label: "Acme",
          modelId: "fast",
          modelSettings: { fast: { reasoning: true, thinkingLevel: "high" } },
        },
      ] as unknown as ModelCredential[],
      catalog,
      me,
      modelKey: "",
    });
    expect(state.defaultThinkingLevel).toBe("high");
  });

  it("lists off among the levels when it is the model's default", () => {
    const state = botModelState({
      credentials: [
        {
          provider: "acme",
          label: "Acme",
          modelId: "fast",
          modelSettings: { fast: { reasoning: true, thinkingLevel: "off" } },
        },
      ] as unknown as ModelCredential[],
      catalog,
      me,
      modelKey: "",
    });
    expect(state.defaultThinkingLevel).toBe("off");
    expect(state.thinkingLevels).toEqual(["off", "low", "high"]);
  });

  it("lists the Space default's model for a pinned bot even when no connection offers it", () => {
    const state = botModelState({
      credentials,
      catalog: [
        ...catalog,
        { provider: "gone", id: "old", label: "Vendor: Old" },
      ] as ModelCatalogEntry[],
      me: { defaultProvider: "gone", defaultModel: "old" },
      modelKey: "acme::plain",
    });
    expect(state.choices.map((choice) => choice.key)).toEqual([
      "gone::old",
      "acme::fast",
      "acme::plain",
    ]);
    expect(state.choices[0]?.label).toBe("Old");
    expect(state.savedModelKey("gone::old")).toBe("");
  });

  it("follows the bot's own model", () => {
    const state = botModelState({
      credentials,
      catalog,
      me,
      modelKey: "acme::plain",
    });
    expect(state.selectedModelKey).toBe("acme::plain");
    expect(state.thinkingLevels).toEqual([]);
  });

  it("names the model without its catalog vendor prefix", () => {
    const state = botModelState({
      credentials,
      catalog: [
        { provider: "acme", id: "fast", label: "Vendor: Fast" },
        { provider: "acme", id: "plain", label: "Plain" },
      ] as unknown as ModelCatalogEntry[],
      me,
      modelKey: "",
    });
    expect(state.selectedName).toBe("Fast");
  });

  it("saves a pick of the Space default's model or its default level as following it", () => {
    const state = botModelState({ credentials, catalog, me, modelKey: "acme::plain" });
    expect(state.savedModelKey("acme::fast")).toBe("");
    expect(state.savedModelKey("acme::plain")).toBe("acme::plain");
    const following = botModelState({ credentials, catalog, me, modelKey: "" });
    expect(following.savedThinkingLevel("high")).toBeNull();
    expect(following.savedThinkingLevel("low")).toBe("low");
  });

  it("turns a pick into the bot update, starting the new model on its default thinking", () => {
    expect(botModelPick("acme::fast")).toEqual({
      modelProvider: "acme",
      modelId: "fast",
      modelCredentialId: null,
      thinkingLevel: null,
    });
    expect(botModelPick("acme@sub::fast")).toMatchObject({ modelCredentialId: "sub" });
    expect(botModelPick("acme::lab@@foo")).toMatchObject({
      modelId: "lab@@foo",
      modelCredentialId: null,
    });
    expect(botModelPick("")).toEqual({
      modelProvider: null,
      modelId: null,
      modelCredentialId: null,
      thinkingLevel: null,
    });
  });

  it("lists a provider's models once per connection and shows a model saved without one on the connection that runs it", () => {
    const state = botModelState({
      credentials: [
        { id: "key", provider: "acme", label: "Work", preferenceRank: 0 },
        { id: "sub", provider: "acme", label: "Home", preferenceRank: 1 },
      ] as unknown as ModelCredential[],
      catalog,
      me,
      modelKey: "acme::plain",
    });
    expect(state.choices.map((choice) => choice.key)).toEqual([
      "acme@key::fast",
      "acme@key::plain",
      "acme@sub::fast",
      "acme@sub::plain",
    ]);
    expect(new Set(state.choices.map((choice) => choice.providerLabel)).size).toBe(2);
    expect(state.shownKey).toBe("acme@key::plain");
    expect(state.selectedModelKey).toBe("acme::plain");
    expect(state.savedModelKey("acme@key::fast")).toBe("");
    expect(state.savedModelKey("acme@sub::fast")).toBe("acme@sub::fast");
  });

  it("tags the Space default on the connection it runs on", () => {
    const state = botModelState({
      credentials: [
        { id: "key", provider: "acme", label: "Work", preferenceRank: 0 },
        { id: "sub", provider: "acme", label: "Home", preferenceRank: 1 },
      ] as unknown as ModelCredential[],
      catalog,
      me: { ...me, defaultCredentialId: "sub" },
      modelKey: "",
    });
    expect(state.shownKey).toBe("acme@sub::fast");
    expect(state.savedModelKey("acme@sub::fast")).toBe("");
    expect(state.savedModelKey("acme@key::fast")).toBe("acme@key::fast");
  });

  it("pins a fallback row when the automatic connection does not offer the model", () => {
    const state = botModelState({
      credentials: ["a", "b"].map((id, preferenceRank) => ({
        id,
        provider: "acme",
        label: id,
        preferenceRank,
        hasKey: true,
        isDefault: false,
      })),
      catalog: [{ ...catalog[0]!, credentialIds: ["b"] }],
      me: null,
      modelKey: "acme::fast",
    });
    expect(state.shownKey).toBe("acme@b::fast");
    expect(state.pickedModelKey(state.shownKey)).toBe("acme@b::fast");
  });

  it("can switch an automatic model to a legacy server listing it", () => {
    const base = { provider: "openai-compatible", hasKey: true, isDefault: false };
    const credentials = [
      { ...base, id: "a", label: "A", preferenceRank: 0, enabledModelIds: ["main"] },
      {
        ...base,
        id: "b",
        label: "B",
        preferenceRank: 1,
        modelId: "chat",
        preferenceModelId: "other",
      },
    ];
    const model = { provider: base.provider, modelId: "chat" };
    expect(
      botModelSelection(
        connectedModelChoices(credentials, [], { byConnection: true }),
        credentials,
        model,
      ),
    ).toEqual(model);
    const state = botModelState({
      credentials,
      catalog: [],
      me: null,
      modelKey: "openai-compatible::chat",
    });
    expect(state.shownKey).toBe("openai-compatible@b::chat");
    expect(state.pickedModelKey(state.shownKey)).toBe("openai-compatible@b::chat");
  });

  it("keeps a checked named pin when it is also the Space default row", () => {
    const options = {
      credentials: [
        { id: "a", provider: "acme", label: "A" },
        { id: "b", provider: "acme", label: "B" },
      ] as unknown as ModelCredential[],
      catalog,
      me: { ...me, defaultCredentialId: "a" },
    };
    const a = "acme@a::fast";
    const b = "acme@b::fast";
    const pinned = botModelState({ ...options, modelKey: a });
    expect(pinned.shownKey).toBe(a);
    expect(pinned.savedModelKey(a)).toBe("");
    expect(pinned.pickedModelKey(a)).toBeUndefined();
    expect(pinned.pickedModelKey(b)).toBe(b);
    expect(botModelState({ ...options, modelKey: b }).pickedModelKey(a)).toBe("");
    expect(botModelState({ ...options, modelKey: "" }).pickedModelKey(a)).toBeUndefined();
  });

  it.each([
    ["acme@a::fast", undefined],
    ["acme@removed::fast", ""],
    ["acme::fast", ""],
  ])(
    "handles reselecting the Space default's sole catalog row with saved key %s",
    (modelKey, expected) => {
      const state = botModelState({
        credentials: [{ id: "a", provider: "acme", label: "A" }] as ModelCredential[],
        catalog,
        me: { ...me, defaultCredentialId: "a" },
        modelKey,
      });
      // A removed account's pin is not in use on the remaining one, and picking that row saves.
      expect(state.shownKey).toBe(modelKey.includes("removed") ? modelKey : "acme::fast");
      expect(state.pickedModelKey("acme::fast")).toBe(expected);
    },
  );

  it("uses the automatic server for routine thinking even when the Space displays another default", () => {
    const provider = "openai-compatible";
    const credentials = ["first", "second"].map((id, preferenceRank) => ({
      id,
      provider,
      preferenceRank,
      label: id,
      isDefault: false,
      hasKey: true,
      modelId: preferenceRank ? "shared" : "other",
      preferenceModelId: "other",
      enabledModelIds: ["other", "shared"],
      modelLabels: { shared: id },
      modelSettings: {
        shared: {
          reasoning: !preferenceRank,
          thinkingLevel: preferenceRank ? ("off" as const) : ("high" as const),
        },
      },
    }));
    const routine = botModelState({
      credentials,
      catalog: [],
      me: null,
      modelKey: "openai-compatible::shared",
      byConnection: false,
    });
    expect(routine.selectedName).toBe("first");
    expect(routine.thinkingLevels).toContain("high");
    expect(routine.defaultThinkingLevel).toBe("high");
    const pinned = botModelState({
      credentials,
      catalog: [],
      me: null,
      modelKey: "openai-compatible@second::shared",
    });
    expect(pinned.thinkingLevels).toEqual([]);
  });

  it("can switch from a display-only Space pin to the server offering the same model", () => {
    const provider = "openai-compatible";
    const base = { provider, hasKey: true, modelId: "shared", enabledModelIds: ["shared"] };
    const input = {
      credentials: [
        {
          ...base,
          id: "old",
          label: "Old",
          isDefault: true,
          displayOnlyModelId: "shared",
          preferenceModelId: null,
          modelSettings: { shared: { reasoning: true, thinkingLevel: "high" as const } },
        },
        { ...base, id: "new", label: "New", isDefault: false, modelLabels: { shared: "Chat" } },
      ],
      catalog: [],
      me: { defaultProvider: provider, defaultModel: "shared", defaultCredentialId: "old" },
    };
    const state = botModelState({ ...input, modelKey: "" });
    const serving = state.choices.find((row) => row.modelLabel === "Chat")!;
    expect(state.defaultThinkingLevel).toBe("high");
    expect(state.pickedModelKey(serving.key)).toBe("openai-compatible::shared");
    expect(botModelState({ ...input, modelKey: "", byConnection: false }).shownKey).toBe(
      serving.key,
    );
    const pinned = botModelState({ ...input, modelKey: serving.key });
    expect(pinned.pickedModelKey(state.shownKey)).toBe("");
  });

  it("separates a shared Space default from a personal server with the same ID", () => {
    const provider = "openai-compatible";
    const credentials = [
      {
        id: "mine",
        provider,
        label: "Mine",
        hasKey: true,
        isDefault: false,
        enabledModelIds: ["shared"],
        modelLabels: { shared: "Personal" },
      },
    ];
    const me = { defaultProvider: provider, defaultModel: "shared", defaultCredentialId: null };
    const state = botModelState({ credentials, catalog: [], me, modelKey: "" });
    expect(state.selectedName).toBe("shared");
    const personal = state.choices.find((row) => row.modelLabel === "Personal")!;
    expect(state.pickedModelKey(personal.key)).toBe("openai-compatible@mine::shared");
    const pinned = botModelState({ credentials, catalog: [], me, modelKey: personal.key });
    expect(pinned.selectedName).toBe("Personal");
    expect(pinned.pickedModelKey(state.shownKey)).toBe("");
  });

  it("displays the compatible connection pinned by the bot or Space default", () => {
    const provider = "openai-compatible";
    const credentials = ["first", "second"].map((id, preferenceRank) => ({
      id,
      provider,
      preferenceRank,
      modelId: "shared",
      enabledModelIds: ["shared"],
      modelLabels: { shared: `${id} name` },
      label: id,
      isDefault: false,
      hasKey: true,
    }));
    const me = { defaultProvider: provider, defaultModel: "shared", defaultCredentialId: "second" };
    const state = (modelKey: string) => botModelState({ credentials, catalog: [], me, modelKey });
    for (const key of ["", "openai-compatible@second::shared"]) {
      const current = state(key);
      expect(current.selectedName).toBe("second name");
      expect(current.choices.find((row) => row.key === current.shownKey)?.modelLabel).toBe(
        "second name",
      );
    }
    const routine = botModelState({
      credentials,
      catalog: [],
      me: null,
      modelKey: "openai-compatible::shared",
      byConnection: false,
    });
    expect(routine.choices).toMatchObject([
      { key: "openai-compatible::shared", modelLabel: "first name", providerLabel: "first" },
    ]);
    const unpinned = state("openai-compatible::shared");
    expect(unpinned.selectedName).toBe("first name");
    expect(unpinned.pickedModelKey(unpinned.shownKey)).toBeUndefined();
    const pinned = state("openai-compatible@first::shared");
    expect(pinned.selectedName).toBe("first name");
    expect(pinned.pickedModelKey(pinned.shownKey)).toBeUndefined();
    const other = pinned.choices.find((row) => row.modelLabel === "second name");
    expect(other).toBeDefined();
    expect(pinned.pickedModelKey(other!.key)).toBe("");
    credentials[0]!.enabledModelIds = ["other"];
    credentials[0]!.modelId = "other";
    const restored = state("openai-compatible@first::shared");
    expect(restored.selectedName).toBe("second name");
    expect(restored.pickedModelKey(restored.shownKey)).toBe("");
  });

  it("keeps a legacy pin without an enabled list when another server lists the same ID", () => {
    const provider = "openai-compatible";
    const base = { provider, isDefault: false, hasKey: true };
    const state = botModelState({
      credentials: [
        { ...base, id: "old", label: "Old", modelId: "other" },
        { ...base, id: "new", label: "New", enabledModelIds: ["chat"] },
      ],
      catalog: [],
      me: { defaultProvider: provider, defaultModel: "chat", defaultCredentialId: "new" },
      modelKey: "openai-compatible@old::chat",
    });
    expect(state.shownKey).toBe("openai-compatible@old::chat");
    expect(state.pickedModelKey(state.shownKey)).toBeUndefined();
    expect(state.pickedModelKey("openai-compatible@new::chat")).toBe("");
  });

  it("keeps a legacy pin when the automatic route excludes its model", () => {
    const provider = "openai-compatible";
    const base = { provider, isDefault: false, hasKey: true };
    const state = botModelState({
      credentials: [
        { ...base, id: "old", label: "Old", modelId: "other", preferenceRank: 2 },
        { ...base, id: "new", label: "New", enabledModelIds: ["main"], preferenceRank: 1 },
      ],
      catalog: [],
      me: { defaultProvider: provider, defaultModel: "main", defaultCredentialId: "new" },
      modelKey: "openai-compatible@old::chat",
    });
    expect(state.shownKey).toBe("openai-compatible@old::chat");
    expect(state.pickedModelKey(state.shownKey)).toBeUndefined();
  });

  it("keeps separate pins for the checked model and the Space default", () => {
    const provider = "openai-compatible";
    const credentials = ["first", "second"].map((id, preferenceRank) => ({
      id,
      provider,
      preferenceRank,
      label: id,
      isDefault: false,
      hasKey: true,
      enabledModelIds: ["chat", "fast"],
      modelLabels: { chat: id, fast: id },
    }));
    const state = botModelState({
      credentials,
      catalog: [],
      me: { defaultProvider: provider, defaultModel: "fast", defaultCredentialId: "second" },
      modelKey: "openai-compatible@second::chat",
    });
    expect(state.pickedModelKey(state.shownKey)).toBeUndefined();
    const defaultRow = state.choices.find((row) => row.key === "openai-compatible@second::fast");
    expect(defaultRow?.modelLabel).toBe("second");
    expect(state.pickedModelKey(defaultRow!.key)).toBe("");
  });

  it("keeps a checked compatible pin when only that lower-ranked connection enables the model", () => {
    const credentials = [
      {
        id: "primary",
        provider: "openai-compatible",
        label: "Primary",
        preferenceRank: 0,
        modelId: "primary-default",
        enabledModelIds: ["primary-default"],
      },
      {
        id: "secondary",
        provider: "openai-compatible",
        label: "Secondary",
        preferenceRank: 1,
        modelId: "secondary-default",
        enabledModelIds: ["secondary-default", "shared-enabled"],
        modelLabels: { "shared-enabled": "Fast Chat: Preview" },
      },
    ] as unknown as ModelCredential[];
    const fresh = botModelState({ credentials, catalog, me: null, modelKey: "" });
    const option = fresh.choices.find((row) => row.modelId === "shared-enabled")!;
    expect(fresh.pickedModelKey(option.key)).toBe("openai-compatible::shared-enabled");
    const compatibleMe = {
      defaultProvider: "openai-compatible",
      defaultModel: "shared-enabled",
    };
    const pinned = botModelState({
      credentials,
      catalog,
      me: compatibleMe,
      modelKey: "openai-compatible@secondary::shared-enabled",
    });
    expect(pinned.shownKey).toBe("openai-compatible@secondary::shared-enabled");
    expect(pinned.selectedModelKey).toBe("openai-compatible@secondary::shared-enabled");
    expect(pinned.selectedName).toBe("Fast Chat: Preview");
    expect(pinned.pickedModelKey(pinned.shownKey)).toBeUndefined();
    const removed = botModelState({
      credentials,
      catalog,
      me: compatibleMe,
      modelKey: "openai-compatible@removed::shared-enabled",
    });
    const remaining = removed.choices.find((row) => row.modelId === "shared-enabled")!;
    expect(removed.pickedModelKey(remaining.key)).toBe("");
  });

  it("keeps compatible endpoints distinct while unpinned models follow provider preference", () => {
    const credentials = ["a", "b"].map((id, index) => ({
      id,
      provider: "openai-compatible",
      label: id,
      hasKey: true,
      isDefault: id === "a",
      preferenceRank: 1 - index,
      enabledModelIds: ["shared"],
    }));
    const options = { credentials, catalog, me };
    const a = "openai-compatible@a::shared";
    const b = "openai-compatible@b::shared";
    const unpinned = botModelState({ ...options, modelKey: "openai-compatible::shared" });
    expect(unpinned.shownKey).toBe(b);
    expect(unpinned.pickedModelKey(a)).toBe(a);
    const pinned = botModelState({ ...options, modelKey: a });
    expect(pinned.shownKey).toBe(a);
    expect(pinned.pickedModelKey(a)).toBeUndefined();
    expect(pinned.pickedModelKey(b)).toBe(b);
  });

  it("shows a saved model on a connection that lists it when the usual one does not", () => {
    const state = botModelState({
      credentials: [
        { id: "key", provider: "acme", label: "Work", preferenceRank: 0, modelId: "plain" },
        { id: "sub", provider: "acme", label: "Home", preferenceRank: 1 },
      ] as unknown as ModelCredential[],
      catalog: catalog.map((entry) =>
        entry.id === "plain" ? { ...entry, credentialIds: ["sub"] } : entry,
      ),
      me,
      modelKey: "acme::plain",
    });
    expect(state.choices.map((choice) => choice.key)).toEqual([
      "acme@key::fast",
      "acme@sub::fast",
      "acme@sub::plain",
    ]);
    expect(state.shownKey).toBe("acme@sub::plain");
  });

  it("marks the model with its maker's mark, through a router too", () => {
    const routed = botModelState({
      credentials: [{ provider: "router", label: "Router" }] as unknown as ModelCredential[],
      catalog: [
        { provider: "router", id: "anthropic/claude-x", label: "Anthropic: Claude X" },
        { provider: "router", id: "unknown/model", label: "Model" },
      ] as unknown as ModelCatalogEntry[],
      me: { defaultProvider: "router", defaultModel: "anthropic/claude-x" },
      modelKey: "",
    });
    expect(routed.selectedMark).toBeDefined();
    // The mark stands for "Claude", so the name leaves it off.
    expect(routed.selectedName).toBe("X");
    const unknown = botModelState({
      credentials: [{ provider: "router", label: "Router" }] as unknown as ModelCredential[],
      catalog: [
        { provider: "router", id: "unknown/model", label: "Model" },
      ] as unknown as ModelCatalogEntry[],
      me,
      modelKey: "router::unknown/model",
    });
    expect(unknown.selectedMark).toBeUndefined();
  });

  it("knows nothing is connected even while a disconnected model is still saved", () => {
    const state = botModelState({
      credentials: [],
      catalog,
      me,
      modelKey: "gone::old-model",
    });
    expect(state.choices.map((choice) => choice.key)).toEqual(["gone::old-model", "acme::fast"]);
    expect(state.nothingConnected).toBe(true);
  });

  it("lists unconnected local CLI providers from the catalog and hides them once connected", () => {
    const cliCatalog = [
      ...catalog,
      {
        provider: "antigravity-cli",
        providerName: "Gemini (Antigravity CLI)",
        id: "antigravity-cli",
        label: "Gemini (Antigravity CLI)",
        auth: "cli",
        placeholder: true,
        cliSetup: { signInCommand: 'agy acp --gemini-dir "$HOME/.rakazo-antigravity" --login' },
      },
    ] as unknown as ModelCatalogEntry[];

    const cloud = botModelState({ credentials, catalog, me, modelKey: "" });
    expect(cloud.connectableCliProviders).toEqual([]);

    const unconnected = botModelState({ credentials, catalog: cliCatalog, me, modelKey: "" });
    expect(unconnected.connectableCliProviders).toEqual([
      {
        provider: "antigravity-cli",
        label: "Gemini (Antigravity CLI)",
        signInCommand: 'agy acp --gemini-dir "$HOME/.rakazo-antigravity" --login',
      },
    ]);

    const connected = botModelState({
      credentials: [
        ...credentials,
        {
          id: "cred-agy",
          provider: "antigravity-cli",
          label: "Gemini (Antigravity CLI)",
          authKind: "cli",
          enabledModelIds: ["gemini-3-pro"],
        },
      ] as unknown as ModelCredential[],
      catalog: cliCatalog,
      me,
      modelKey: "",
    });
    expect(connected.connectableCliProviders).toEqual([]);
  });

  it("marks no model in use for a pin this person cannot use, and saves whichever row they pick", () => {
    const modelKey = botModelKey({
      modelProvider: "acme",
      modelId: "plain",
      modelCredentialId: null,
      modelConnectionUnavailable: true,
    });
    for (const ids of [["a"], ["a", "b"]]) {
      const state = botModelState({
        credentials: ids.map((id) => ({
          id,
          provider: "acme",
          label: id,
        })) as unknown as ModelCredential[],
        catalog,
        me,
        modelKey,
      });
      expect(state.unavailable).toBe(true);
      expect(state.selectedName).toBeUndefined();
      expect(state.choices.map((choice) => choice.key)).not.toContain(state.shownKey);
      const row = state.choices.find((choice) => choice.modelId === "plain")!;
      expect(state.pickedModelKey(row.key)).toBe(row.key);
      expect(botModelPick(row.key)).toMatchObject({
        modelId: "plain",
        modelCredentialId: ids.length > 1 ? "a" : null,
      });
    }
  });

  it("offers the first usable backup that differs from the active model", () => {
    const offer = fallbackModelOffer({
      backups: [
        { provider: "acme", modelId: "fast" },
        { provider: "beta", modelId: "smart" },
      ],
      credentials: [
        ...credentials,
        { id: "cred-beta", provider: "beta", label: "Beta", authKind: "api_key" },
      ] as unknown as ModelCredential[],
      catalog: [
        ...catalog,
        { provider: "beta", providerName: "Beta", id: "smart", label: "Beta: Smart" },
      ] as unknown as ModelCatalogEntry[],
      me,
      modelKey: "",
    });
    expect(offer).toEqual({ label: "Smart", key: "beta::smart" });
    expect(
      fallbackModelOffer({
        backups: [{ provider: "acme", modelId: "fast" }],
        credentials,
        catalog,
        me,
        modelKey: "",
      }),
    ).toBeNull();
  });

  it("never answers a pin on a missing account with the same model on another one", () => {
    const input = {
      credentials: [{ id: "other", provider: "acme", label: "Other" }] as ModelCredential[],
      catalog,
      me: { defaultProvider: "beta", defaultModel: "main" },
      modelKey: "",
    };
    const gone = { provider: "acme", modelId: "plain", credentialId: "gone" };
    expect(fallbackModelOffer({ ...input, backups: [gone] })).toBeNull();
    expect(
      fallbackModelOffer({ ...input, backups: [gone, { ...gone, credentialId: "other" }] }),
    ).toEqual({ label: "Plain", key: "acme@other::plain" });

    // A chat open since before the account was removed still holds its id.
    const state = botModelState({ ...input, modelKey: "acme@gone::plain" });
    expect(state.unavailable).toBe(true);
    expect(state.choices.map((choice) => choice.key)).not.toContain(state.shownKey);
    expect(state.pickedModelKey("acme::plain")).toBe("acme::plain");
    expect(
      botModelState({ ...input, credentials: [], modelKey: "acme@gone::plain", loaded: false })
        .unavailable,
    ).toBe(false);
  });

  it("says when the bot's own account has to be signed in to again", () => {
    const input = {
      credentials: [
        { id: "a", provider: "acme", label: "A", reconnectRequired: true },
        { id: "b", provider: "acme", label: "B" },
      ] as unknown as ModelCredential[],
      catalog,
      me,
    };
    const state = botModelState({ ...input, modelKey: "acme@a::fast" });
    expect(state).toMatchObject({ issue: { kind: "signIn" }, shownKey: "acme@a::fast" });
    expect(botModelState({ ...input, modelKey: "acme@b::fast" }).issue).toBeUndefined();
  });

  it("says what answers for a model with no connection, only while that model is the saved one", () => {
    const missing = { provider: "gone", modelId: "own", status: "missing" as const };
    const account = { ...me, defaultCredentialId: "a", unconnectedBotModels: [missing] };
    const input = {
      credentials: [{ id: "a", provider: "acme", label: "A" }] as ModelCredential[],
      catalog,
      me: account,
      modelKey: "gone::own",
    };
    expect(botModelState(input).issue).toEqual({
      kind: "main",
      provider: "acme",
      modelId: "fast",
    });
    expect(botModelState({ ...input, modelKey: "acme::plain" }).issue).toBeUndefined();
    expect(botModelState({ ...input, modelKey: "" }).issue).toBeUndefined();
    expect(botModelState({ ...input, me: { ...account, needsModel: true } }).issue).toEqual({
      kind: "nothing",
    });
    // The main model waits for a new sign-in too, so it is not promised.
    expect(
      botModelState({
        ...input,
        credentials: [{ ...input.credentials[0]!, reconnectRequired: true }],
      }).issue,
    ).toEqual({ kind: "nothing" });
    expect(
      botModelState({
        ...input,
        me: { ...account, unconnectedBotModels: [{ ...missing, status: "sign_in" as const }] },
      }).issue,
    ).toEqual({ kind: "signIn" });
  });

  it("skips a backup whose sign-in expired instead of moving the bot to it", () => {
    const expired = { provider: "beta", modelId: "smart", credentialId: "expired" };
    const input = {
      credentials: [
        ...credentials,
        { id: "expired", provider: "beta", label: "Old", reconnectRequired: true },
        { id: "working", provider: "beta", label: "New" },
      ] as unknown as ModelCredential[],
      catalog: [
        ...catalog,
        { provider: "beta", id: "smart", label: "Smart" },
      ] as unknown as ModelCatalogEntry[],
      me,
      modelKey: "",
    };
    // The working account of the same provider was not chosen, so it is not offered in its place.
    expect(fallbackModelOffer({ ...input, backups: [expired] })).toBeNull();
    expect(
      fallbackModelOffer({
        ...input,
        backups: [expired, { provider: "acme", modelId: "plain" }],
      }),
    ).toEqual({ label: "Plain", key: "acme::plain" });
  });

  it("preserves a creditOfferingId backup even when a personal connection offers the same model", () => {
    const offer = fallbackModelOffer({
      backups: [{ provider: "acme", modelId: "fast", creditOfferingId: "offer-fast" }],
      credentials: [
        { id: "cred-acme", provider: "acme", label: "Acme", authKind: "api_key" },
      ] as unknown as ModelCredential[],
      catalog: [
        {
          provider: "acme",
          providerName: "Acme",
          id: "fast",
          label: "Acme: Fast",
          creditOfferingId: "offer-fast",
          offeringLabel: "Fast (Credits)",
        },
      ] as unknown as ModelCatalogEntry[],
      me: { defaultProvider: "acme", defaultModel: "fast", defaultCredentialId: "cred-acme" },
      modelKey: "",
    });
    expect(offer).toEqual({
      label: "Fast (Credits)",
      key: "acme@credits:offer-fast::fast",
    });
  });

  it("detects warm prompt caches from the latest non-progress assistant reply", () => {
    const now = Date.parse("2027-01-01T12:00:00.000Z");
    const recent = "2027-01-01T11:57:00.000Z";
    const twelveMinAgo = "2027-01-01T11:48:00.000Z";

    expect(
      lastAssistantReplyAt({
        messages: [
          { id: "m1", role: "user", createdAt: "2027-01-01T11:55:00.000Z" },
          { id: "m2", role: "assistant", createdAt: recent },
          { id: "progress:1", role: "assistant", createdAt: "2027-01-01T11:59:50.000Z" },
        ],
      }),
    ).toBe(recent);
    expect(hasWarmPromptCache(recent, "anthropic", now)).toBe(true);
    expect(hasWarmPromptCache(twelveMinAgo, "anthropic", now)).toBe(false);
    expect(hasWarmPromptCache(twelveMinAgo, "openai-codex", now)).toBe(true);
    expect(hasWarmPromptCache(null, "openai", now)).toBe(false);
  });
});
