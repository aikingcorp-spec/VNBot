import { useLingui } from "@lingui/react/macro";
import { useTimeout } from "@rakazo/chat-ui/hooks";
import { applyThreadSendReceipt, transitionSend } from "@rakazo/core";
import { bestEffort } from "@rakazo/logging/best-effort";
import type { Dispatch, RefObject, SetStateAction } from "react";
import { useLayoutEffect, useRef, useState } from "react";
import type { OfflineDraft, OfflineScope } from "../../../lib/composer/offline-drafts";
import {
  hasOfflineDraft,
  readOfflineDrafts,
  removeOfflineDraft,
  storeOfflineDraft,
} from "../../../lib/composer/offline-drafts";
import type { PendingSend } from "../../../lib/composer/pending-send";
import { trackSend } from "../../../lib/platform/reply-timing";
import { getQueryUserId, onQueryUserChange } from "../../../lib/query/query-user";
import type { RpcClient } from "../../../lib/query/rpc";
import { createSpaceRpc } from "../../../lib/query/rpc";
import { errorText } from "../../../lib/query/user-error";
import { useEventListener } from "../../../lib/use-event-listener";
import { spokenAsk } from "../point-ask/spoken-ask";
import type { useComposerActions } from "./use-composer-actions";

export function isBrowserOffline(): boolean {
  return typeof navigator !== "undefined" && navigator.onLine === false;
}

export function isNetworkTransportError(error: unknown): boolean {
  if (isBrowserOffline()) return true;
  return (
    error instanceof TypeError && /failed to fetch|networkerror|load failed/i.test(error.message)
  );
}

type Send = RpcClient["threads"]["send"];
type Receipt = Awaited<ReturnType<Send>>;
type Pending = OfflineDraft & {
  retryAt?: number;
  sending?: boolean;
  error?: string;
  /** The last try never got to the server. */
  unreached?: boolean;
};
const retryDelays = [2000, 5000, 15000];

export function recordSentRun(
  sent: Receipt | undefined,
  nonce: string,
  botId: string | undefined,
  ids: Set<string>,
  started: number,
) {
  if (!sent?.runId) return;
  trackSend(sent.runId, started);
  if (!botId) return;
  ids.add(sent.runId);
  spokenAsk.sent(nonce, sent.runId);
  if (ids.size > 100) {
    const oldest = ids.values().next().value;
    if (oldest !== undefined) ids.delete(oldest);
  }
}

type Session = {
  scope: OfflineScope;
  drafts: Map<string, Pending>;
  busy: boolean;
  signInRequired?: boolean;
};

export function useOfflineSends({
  activeBotId,
  refreshBots,
  refreshGroupThreadRef,
  refreshThreadRef,
  terminalRunReceipts,
  updateSnapshot,
  setPendingSends,
  sentRunIds,
  userId,
  spaceId,
  sideThreadId,
}: Pick<
  Parameters<typeof useComposerActions>[0],
  | "activeBotId"
  | "refreshBots"
  | "refreshGroupThreadRef"
  | "refreshThreadRef"
  | "terminalRunReceipts"
  | "updateSnapshot"
  | "spaceId"
  | "sideThreadId"
> & {
  setPendingSends: Dispatch<SetStateAction<PendingSend[]>>;
  sentRunIds: RefObject<Set<string>>;
  userId: string | undefined;
}) {
  const { t } = useLingui();
  const current = useRef<Session | null>(null);
  const [wakeAt, setWakeAt] = useState<number | null>(null);
  function live(session: Session) {
    const user = getQueryUserId();
    return current.current === session && (user === undefined || user === session.scope.userId);
  }
  function schedule(session: Session) {
    if (!live(session) || session.signInRequired) return;
    const due = [...session.drafts.values()]
      .filter((d) => !d.stopped && !d.sending)
      .map((d) => d.retryAt ?? 0);
    setWakeAt(due.length && !isBrowserOffline() ? Math.min(...due) : null);
  }
  function discard(session: Session, draft: Pending) {
    if (!live(session) || draft.sending || !removeOfflineDraft(session.scope, draft)) return;
    const nonce = draft.payload.clientNonce;
    session.drafts.delete(nonce);
    setPendingSends((rows) => rows.filter((row) => row.clientNonce !== nonce));
  }
  function show(session: Session, draft: Pending) {
    const { payload, sending, stopped, error } = draft;
    const { clientNonce, groupId, botId, expectedThreadId, text, replyToMessageId } = payload;
    const offline = {
      sending: !!sending,
      signInRequired: session.signInRequired,
      error: stopped ? (error ?? t`Message not sent`) : undefined,
      discard: () => discard(session, draft),
      retry: () => {
        if (!live(session) || draft.sending) return;
        if (!session.busy) return void flush(session, draft);
        // Another message is on its way; this one goes right after it.
        Object.assign(draft, { stopped: false, attempts: 0, retryAt: 0 });
        show(session, draft);
      },
    };
    setPendingSends((rows) => {
      const previous = rows.find((r) => r.clientNonce === clientNonce);
      const row: PendingSend = {
        threadKey: groupId ?? botId!,
        threadId: expectedThreadId,
        clientNonce,
        text,
        replyToMessageId,
        afterSeq: previous?.afterSeq ?? -1,
        waitingForNetwork: true,
        offline,
        ...transitionSend({ state: "queued" }, { type: sending ? "dispatch" : "queue" }),
      };
      return previous ? rows.map((r) => (r === previous ? row : r)) : [...rows, row];
    });
  }
  async function flush(session: Session, manual?: Pending) {
    if (!live(session) || session.busy || session.signInRequired || (!manual && isBrowserOffline()))
      return;
    session.busy = true;
    setWakeAt(null);
    const { scope, drafts } = session;
    const rpc = createSpaceRpc(scope.spaceId, scope.userId);
    try {
      for (const draft of manual ? [manual] : drafts.values()) {
        if (!live(session) || (!manual && isBrowserOffline())) break;
        const { payload } = draft;
        const { clientNonce, botId, groupId } = payload;
        if (!manual && (draft.stopped || (draft.retryAt ?? 0) > Date.now())) continue;
        if (!hasOfflineDraft(scope, draft)) {
          discard(session, draft);
          continue;
        }
        draft.sending = true;
        draft.stopped = false;
        if (manual) draft.attempts = 0;
        show(session, draft);
        const started = performance.now();
        let sent: Receipt;
        try {
          sent = await rpc.threads.send(payload);
        } catch (reason) {
          if (!live(session)) return;
          // A changed session can reject a pinned request before the auth cache updates.
          if (
            reason &&
            typeof reason === "object" &&
            (("status" in reason && reason.status === 401) ||
              ("code" in reason && reason.code === "UNAUTHORIZED"))
          ) {
            session.signInRequired = true;
            draft.sending = false;
            for (const pending of drafts.values()) show(session, pending);
            return;
          }
          draft.sending = false;
          const delay = retryDelays[draft.attempts++];
          draft.unreached = isNetworkTransportError(reason);
          draft.stopped = delay === undefined || !draft.unreached;
          draft.retryAt = Date.now() + (delay ?? 0);
          draft.error = errorText(reason, t`Message not sent`);
          storeOfflineDraft(scope, draft);
          show(session, draft);
          if (!draft.stopped) break;
          continue;
        }
        if (!live(session)) return;
        drafts.delete(clientNonce);
        removeOfflineDraft(scope, draft);
        setPendingSends((rows) =>
          rows.flatMap((row) => {
            if (row.clientNonce !== clientNonce) return [row];
            const next = transitionSend(row, { type: "accept", seq: sent.seq });
            return next.state === "accepted"
              ? [{ ...row, ...next, waitingForNetwork: false, offline: undefined }]
              : [];
          }),
        );
        recordSentRun(sent, clientNonce, botId, sentRunIds.current, started);
        if (sent.runId && sent.taskId && botId && activeBotId.current === botId) {
          const receipt = { botId, runId: sent.runId, taskId: sent.taskId };
          updateSnapshot((snapshot) =>
            applyThreadSendReceipt(snapshot, receipt, terminalRunReceipts.current),
          );
        }
        void bestEffort("refresh bots", refreshBots());
        if (groupId) void bestEffort("refresh chat", refreshGroupThreadRef.current(groupId));
        else if (botId) void bestEffort("refresh chat", refreshThreadRef.current(botId));
      }
    } finally {
      session.busy = false;
      schedule(session);
    }
  }
  useLayoutEffect(() => {
    setPendingSends((rows) => rows.filter((row) => !row.offline));
    setWakeAt(null);
    if (!userId || !spaceId) return;
    const scope = { userId, spaceId, sideThreadId };
    const session: Session = { scope, drafts: new Map(), busy: false };
    current.current = session;
    const unsubscribe = onQueryUserChange((user) => {
      if (current.current !== session) return;
      if (user === userId && session.signInRequired) {
        session.signInRequired = false;
        for (const draft of session.drafts.values()) show(session, draft);
        schedule(session);
      } else if (user !== userId) {
        if (user !== null || !session.signInRequired) current.current = null;
        setPendingSends((rows) => rows.filter((row) => !row.offline));
      }
    });
    if (live(session)) {
      for (const draft of readOfflineDrafts(scope)) {
        session.drafts.set(draft.payload.clientNonce, draft);
        show(session, draft);
      }
      schedule(session);
    }
    return () => {
      current.current = null;
      unsubscribe();
    };
  }, [userId, spaceId, sideThreadId]);
  useTimeout(
    () => {
      if (current.current) void flush(current.current);
    },
    wakeAt === null ? null : Math.max(0, wakeAt - Date.now()),
    wakeAt,
  );
  useEventListener(window, "online", () => {
    const session = current.current;
    if (!session) return;
    for (const draft of session.drafts.values()) {
      draft.retryAt = 0;
      // Given up on only because there was no network; what the server refused stays stopped.
      if (draft.unreached) Object.assign(draft, { stopped: false, attempts: 0 });
    }
    void flush(session);
  });
  return (payload: Parameters<Send>[0]) => {
    const session = current.current;
    if (
      !session ||
      !live(session) ||
      session.scope.userId !== userId ||
      session.scope.spaceId !== spaceId ||
      session.scope.sideThreadId !== payload.sideThreadId ||
      !payload.text ||
      !payload.clientNonce ||
      (!payload.groupId && !payload.expectedThreadId)
    )
      return false;
    const draft: Pending = {
      payload: { ...payload, clientNonce: payload.clientNonce, text: payload.text },
      createdAt: Date.now(),
      attempts: 0,
      stopped: false,
      retryAt: Date.now() + retryDelays[0]!,
    };
    if (!storeOfflineDraft(session.scope, draft)) return false;
    session.drafts.set(payload.clientNonce, draft);
    show(session, draft);
    schedule(session);
    return true;
  };
}
