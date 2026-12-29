import { i18n } from "@lingui/core";
import type { Bot, ComputerStatus, Me, ThreadSnapshot } from "@rakazo/contracts";

import { act } from "react";
import type { Mock } from "vitest";
import { afterEach, beforeEach, vi } from "vitest";
import { uploadArtifactFile } from "../../../lib/pages/artifact-open";
import type { PageSession } from "../../../lib/pages/pages";
import { createPageSession } from "../../../lib/pages/pages";
import { spaceQueries } from "../../../lib/query/query";
import { createQueryRoot } from "../../../lib/query/query-root.test-support";
import type { createSpaceRpc } from "../../../lib/query/rpc";
import { usePointAsk } from "../point-ask/use-point-ask";
import { useComposerActions } from "./use-composer-actions";

vi.mock("../../../lib/query/rpc", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../lib/query/rpc")>()),
  rpcForSpace: () => rpc,
  createSpaceRpc: (spaceId: string, userId: string) => {
    pinned(spaceId, userId);
    return rpc;
  },
}));
vi.mock("../../../lib/composer/prepare-image", () => ({
  canPrepareImage: () => false,
  prepareImage: async (file: File) => file,
}));
vi.mock("../../../lib/pages/artifact-open", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../lib/pages/artifact-open")>()),
  uploadArtifactFile: vi.fn(),
}));

type Rpc = {
  voice: { status: ReturnType<typeof vi.fn>; realtime: { status: ReturnType<typeof vi.fn> } };
  routines: { testRun: ReturnType<typeof vi.fn> };
  artifacts: { create: ReturnType<typeof vi.fn> };
  threads: {
    get: ReturnType<typeof vi.fn>;
    send: ReturnType<typeof vi.fn>;
    sendWithRoutines: ReturnType<typeof vi.fn>;
    retry: ReturnType<typeof vi.fn>;
    stop: ReturnType<typeof vi.fn>;
  };
};

export const pinned: Mock = vi.fn();
let rpc: Rpc;

export const fixture: {
  me: Me | null;
  activeSnapshot: ThreadSnapshot | null;
  refreshThread: (id: string) => Promise<ThreadSnapshot>;
} = { me: null, activeSnapshot: null, refreshThread: async () => ({}) as ThreadSnapshot };
let navigate: ReturnType<typeof vi.fn<(path: string) => void>>;
let root: ReturnType<typeof createQueryRoot>;
export function remount(extras?: Record<string, unknown>) {
  act(() => root.unmount());
  root = createQueryRoot(document.createElement("div"));
  act(() => root.render(<Harness extras={extras} />));
}
let latest: ReturnType<typeof useComposerActions>;
let pageSession: PageSession;
let activeChat: string;

// One stable ref object per value, like the real Shell: a fresh object per
// render would leave stale closures reading the previous chat. The same goes
// for the plain functions; a fresh arrow per render would recreate callbacks.
const activeBotId = ref<string | undefined>(undefined);
const activeGroupId = ref<string | undefined>(undefined);
const botsRef = ref<Bot[]>([]);
const terminalRunReceipts = ref(new Set<string>());
const computerRef = ref<ComputerStatus | null>(null);
const refreshBots = async () => undefined;
const updateSnapshot = () => undefined;
const commitComputer = () => undefined;
const clearReadBoundary = () => undefined;
const flushPendingBrowserNotifications = () => undefined;
const refreshThreadRef = ref((id: string) => fixture.refreshThread(id));

function ref<T>(current: T) {
  return { current };
}

function Harness({ extras }: { extras?: Record<string, unknown> }) {
  latest = useComposerActions({
    ...extras,
    pointAsk: usePointAsk({
      bots: botsRef.current,
      activeBotId: activeChat,
      navigate,
      me: fixture.me,
    }),
    rpc: rpc as unknown as ReturnType<typeof createSpaceRpc>,
    queries: spaceQueries(fixture.me?.userId ?? null, fixture.me?.spaceId ?? null),
    spaceId: fixture.me?.spaceId ?? null,
    pageSession,
    activeId: activeChat,
    inGroup: Boolean(activeGroupId.current),
    groupId: activeGroupId.current,
    activeBotId,
    activeGroupId,
    botsRef,
    bootstrapMe: fixture.me,
    activeSnapshot: fixture.activeSnapshot,
    navigate: navigate as never,
    refreshBots,
    refreshThreadRef,
    refreshGroupThreadRef: ref(async () => ({}) as ThreadSnapshot),
    updateSnapshot,
    terminalRunReceipts,
    computerRef,
    commitComputer,
    clearReadBoundary,
    flushPendingBrowserNotifications,
  } as Parameters<typeof useComposerActions>[0]);
  return null;
}

function switchChat(activeId: string, groupId?: string) {
  activeChat = activeId;
  activeBotId.current = groupId ? undefined : activeId;
  activeGroupId.current = groupId;
  act(() => root.render(<Harness />));
}

beforeEach(() => {
  i18n.loadAndActivate({ locale: "en", messages: {} });
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  pinned.mockClear();
  fixture.me = null;
  navigate = vi.fn();
  activeChat = "bot-1";
  fixture.refreshThread = async () => ({}) as ThreadSnapshot;
  fixture.activeSnapshot = null;
  activeBotId.current = activeChat;
  activeGroupId.current = undefined;
  botsRef.current = [];
  terminalRunReceipts.current = new Set();
  computerRef.current = null;
  pageSession = createPageSession();
  vi.mocked(uploadArtifactFile).mockReset();
  rpc = {
    voice: { status: vi.fn(), realtime: { status: vi.fn() } },
    routines: { testRun: vi.fn() },
    artifacts: { create: vi.fn() },
    threads: {
      get: vi.fn(),
      send: vi.fn(),
      sendWithRoutines: vi.fn(),
      retry: vi.fn(),
      stop: vi.fn(),
    },
  };
  root = createQueryRoot(document.createElement("div"));
  act(() => root.render(<Harness />));
});

afterEach(() => {
  act(() => root.unmount());
  localStorage.clear();
});

export {
  activeChat,
  botsRef,
  Harness,
  latest,
  navigate,
  pageSession,
  root,
  rpc,
  switchChat,
  uploadArtifactFile,
};
