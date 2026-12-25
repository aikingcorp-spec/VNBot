// @vitest-environment jsdom

import type { Bot, Me, RakazoDesktopPointAskState } from "@rakazo/contracts";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { queryClient, spaceQueries } from "../../../lib/query/query";
import { loadPointAskUi } from "./point-ask-lazy";
import { usePointAsk } from "./use-point-ask";

const chunk = await vi.hoisted(async () => (await import("@rakazo/core/test-async")).deferred());
vi.mock("./point-ask-chunk", async (original) => {
  await chunk.promise;
  return original();
});

it("gives the desktop its owner and bots before the panel chunk loads, then catches up with a missed pick", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  let current: RakazoDesktopPointAskState | null = null;
  const listeners = new Set<(state: RakazoDesktopPointAskState) => void>();
  const refresh = vi.spyOn(queryClient, "invalidateQueries").mockResolvedValue();
  const voice = spaceQueries("u", "s").voice;
  queryClient.setDefaultOptions({
    queries: { queryFn: undefined, refetchOnMount: false, staleTime: Infinity },
  });
  queryClient.setQueryData(voice.status.queryKey(), {
    configured: false,
    ready: false,
    transcribe: false,
    realtime: false,
    provider: null,
    voiceId: "",
  });
  queryClient.setQueryData(voice.realtime.status.queryKey(), {
    enabled: true,
    credentialId: "account",
    voiceId: "cove",
    voices: ["cove"],
  });
  const setBots = vi.fn(async () => {});
  vi.stubGlobal("rakazoDesktop", {
    pointAsk: {
      state: async () => current,
      onState: (listener: (state: RakazoDesktopPointAskState) => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      setBots,
      close: vi.fn(async () => {}),
    },
  });
  window.rakazoDesktop = (globalThis as { rakazoDesktop?: Window["rakazoDesktop"] }).rakazoDesktop;
  let bots = [
    {
      id: "a",
      name: "A",
      ownerId: "other",
      canManageAccess: true,
      color: "#123456",
      conversationMode: "private",
      updatedAt: "2026-12-01",
    },
  ] as unknown as Bot[];
  let me = { userId: "u", spaceId: "s", phoneCallsEnabled: false } as Me;
  let seen: ReturnType<typeof usePointAsk> = null;
  let activeBotId: string | undefined;
  const navigate = vi.fn((path: string) => {
    activeBotId = path.split("/").pop();
  });
  function Probe() {
    seen = usePointAsk({
      bots,
      activeBotId,
      navigate,
      me,
    });
    return null;
  }
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const push = (state: RakazoDesktopPointAskState) =>
    act(async () => {
      for (const listener of listeners) listener(state);
    });
  try {
    await act(async () => root.render(<Probe />));
    expect(seen!.Column).toBeUndefined();
    expect(setBots).toHaveBeenCalledWith(
      [{ id: "a", name: "A", color: "#123456" }],
      "a",
      '["u","s"]',
    );
    chunk.resolve();
    await act(async () => void (await loadPointAskUi()));
    expect(seen!.Column).toBeDefined();
    await push({ session: 3, phase: "picking", botId: "a", sources: [] });
    await act(async () => root.render(<Probe />));
    current = {
      session: 3,
      phase: "composing",
      botId: "a",
      sources: [{ key: "k", source: { app: "Maps", role: "text", label: "Maps" } }],
    };
    await act(async () => document.dispatchEvent(new Event("visibilitychange")));
    expect(seen!.state.sources).toHaveLength(1);
    expect(seen!.liveBlock).toBe("callsOff");
    expect(refresh).not.toHaveBeenCalled();
    me = { ...me, phoneCallsEnabled: true };
    await act(async () => root.render(<Probe />));
    expect(refresh).toHaveBeenCalledWith({ queryKey: voice.status.queryKey() });
    expect(refresh).toHaveBeenCalledWith({ queryKey: voice.realtime.status.queryKey() });
    activeBotId = "a";
    await act(async () => root.render(<Probe />));
    expect(seen!.active?.id).toBe("a");
    expect(seen!.liveBlock).toBe("owner");
    expect(seen!.pointCredentialId).toBeUndefined();
    bots = [{ ...bots[0]!, ownerId: me.userId }];
    await act(async () => root.render(<Probe />));
    expect(seen!.liveBlock).toBeUndefined();
    expect(seen!.pointCredentialId).toBe("account");
    expect(refresh).toHaveBeenCalledTimes(2);
    // Live started on its own has no bot for account voice to speak as.
    await push({ session: 4, phase: "composing", startLive: true, botId: null, sources: [] });
    expect(seen!.liveBlock).toBe("accountVoice");
    expect(seen!.pointCredentialId).toBeUndefined();
  } finally {
    await act(async () => root.unmount());
    refresh.mockRestore();
    host.remove();
    vi.unstubAllGlobals();
  }
});
