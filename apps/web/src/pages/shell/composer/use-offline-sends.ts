import { useLingui } from "@lingui/react/macro";
import { applyThreadSendReceipt, transitionSend } from "@rakazo/core";
import { bestEffort } from "@rakazo/logging/best-effort";
import type { Dispatch, SetStateAction } from "react";
import { useCallback, useRef } from "react";
import type { PendingSend } from "../../../lib/composer/pending-send";
import type { RpcClient } from "../../../lib/query/rpc";
import { errorText } from "../../../lib/query/user-error";
import { useEventListener } from "../../../lib/use-event-listener";
import type { useComposerActions } from "./use-composer-actions";

type OfflineQueuedSend = {
  clientNonce: string;
  originThreadKey: string;
  botTarget: string | undefined;
  groupTarget: string | undefined;
  payload: Parameters<RpcClient["threads"]["send"]>[0];
};

export function isBrowserOffline(): boolean {
  return typeof navigator !== "undefined" && navigator.onLine === false;
}

export function isNetworkTransportError(error: unknown): boolean {
  if (isBrowserOffline()) return true;
  return (
    error instanceof TypeError && /failed to fetch|networkerror|load failed/i.test(error.message)
  );
}

export function useOfflineSends({
  activeBotId,
  activeGroupId,
  refreshBots,
  refreshGroupThreadRef,
  refreshThreadRef,
  rpc,
  setSendError,
  terminalRunReceipts,
  updateSnapshot,
  setPendingSends,
}: Pick<
  Parameters<typeof useComposerActions>[0],
  | "activeBotId"
  | "activeGroupId"
  | "refreshBots"
  | "refreshGroupThreadRef"
  | "refreshThreadRef"
  | "rpc"
  | "terminalRunReceipts"
  | "updateSnapshot"
> & {
  setSendError: (message: string | null) => void;
  setPendingSends: Dispatch<SetStateAction<PendingSend[]>>;
}) {
  const { t } = useLingui();
  const offlineQueueRef = useRef(new Map<string, OfflineQueuedSend>());
  const inFlightOfflineRef = useRef(new Set<string>());
  const flushingOfflineRef = useRef(false);
  const flushOfflineQueue = useCallback(async () => {
    if (flushingOfflineRef.current || isBrowserOffline()) return;
    flushingOfflineRef.current = true;
    try {
      for (const [nonce, queued] of Array.from(offlineQueueRef.current.entries())) {
        if (isBrowserOffline()) break;
        if (inFlightOfflineRef.current.has(nonce)) continue;
        inFlightOfflineRef.current.add(nonce);
        try {
          const sent = await rpc.threads.send(queued.payload);
          offlineQueueRef.current.delete(nonce);
          setPendingSends((current) =>
            current.flatMap((pending) => {
              if (pending.clientNonce !== nonce) return [pending];
              const next = transitionSend(
                pending,
                sent?.seq === undefined ? { type: "fail" } : { type: "accept", seq: sent.seq },
              );
              return next.state === "accepted"
                ? [{ ...pending, ...next, waitingForNetwork: false }]
                : [];
            }),
          );
          if (
            sent?.runId &&
            sent.taskId &&
            queued.botTarget &&
            activeBotId.current === queued.botTarget
          ) {
            const receipt = { botId: queued.botTarget, runId: sent.runId, taskId: sent.taskId };
            updateSnapshot((current) =>
              applyThreadSendReceipt(current, receipt, terminalRunReceipts.current),
            );
          }
          void bestEffort("refresh bots", refreshBots());
          if (queued.groupTarget)
            void bestEffort("refresh chat", refreshGroupThreadRef.current(queued.groupTarget));
          else if (queued.botTarget)
            void bestEffort("refresh chat", refreshThreadRef.current(queued.botTarget));
        } catch (error) {
          if (isNetworkTransportError(error)) {
            break;
          }
          offlineQueueRef.current.delete(nonce);
          setPendingSends((current) => current.filter((pending) => pending.clientNonce !== nonce));
          if (
            (queued.groupTarget && activeGroupId.current === queued.groupTarget) ||
            (queued.botTarget && activeBotId.current === queued.botTarget)
          ) {
            setSendError(errorText(error, t`Failed to send message`));
          }
        } finally {
          inFlightOfflineRef.current.delete(nonce);
        }
      }
    } finally {
      flushingOfflineRef.current = false;
    }
  }, [
    activeBotId,
    activeGroupId,
    refreshBots,
    refreshGroupThreadRef,
    refreshThreadRef,
    rpc,
    setSendError,
    t,
    terminalRunReceipts,
    updateSnapshot,
  ]);

  useEventListener(window, "online", () => void flushOfflineQueue());
  return offlineQueueRef;
}
