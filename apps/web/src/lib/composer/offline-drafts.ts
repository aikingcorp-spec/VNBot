import { threadSendInput } from "@rakazo/contracts";
import { chatThreadKey, composerDraftKey } from "@rakazo/core";
import type { RpcClient } from "../query/rpc";
import {
  COMPOSER_DRAFT_STORAGE_PREFIX,
  chatWasDeleted,
  composerDraftStorageKey,
} from "./composer-draft";

type TextSend = Parameters<RpcClient["threads"]["send"]>[0] & { clientNonce: string; text: string };
export type OfflineScope = { userId: string; spaceId: string; sideThreadId?: string };
export type OfflineDraft = {
  payload: TextSend;
  createdAt: number;
  attempts: number;
  stopped: boolean;
};

function keyFor(scope: OfflineScope, payload: TextSend) {
  const chat = composerDraftKey(
    payload.groupId ? { groupId: payload.groupId } : { botId: payload.botId! },
  );
  const target = chatThreadKey(chat, payload.expectedThreadId);
  return composerDraftStorageKey(
    `${target}:offline:${JSON.stringify([scope.userId, scope.spaceId, payload.clientNonce])}`,
  );
}

export function readOfflineDrafts(scope: OfflineScope) {
  const drafts: OfflineDraft[] = [];
  try {
    for (let index = 0; index < localStorage.length; index++) {
      const key = localStorage.key(index);
      if (!key?.startsWith(COMPOSER_DRAFT_STORAGE_PREFIX) || !key.includes(":offline:")) continue;
      try {
        const saved = JSON.parse(localStorage.getItem(key) ?? "null");
        const payload = threadSendInput.safeParse(saved?.payload).data;
        if (
          !payload?.clientNonce ||
          !payload.text ||
          payload.sideThreadId !== scope.sideThreadId ||
          payload.artifactIds ||
          payload.pointSources ||
          payload.replyQuotes ||
          (!payload.groupId && !payload.expectedThreadId) ||
          !Number.isFinite(saved.createdAt) ||
          !Number.isInteger(saved.attempts) ||
          saved.attempts < 0
        )
          continue;
        const textSend = { ...payload, clientNonce: payload.clientNonce, text: payload.text };
        if (keyFor(scope, textSend) !== key) continue;
        drafts.push({
          payload: textSend,
          createdAt: saved.createdAt,
          attempts: saved.attempts,
          stopped: saved.stopped === true,
        });
      } catch {
        // A damaged entry must not strand other chats.
      }
    }
  } catch {
    // The ordinary composer still owns its draft if storage is blocked.
  }
  return drafts.sort((a, b) => a.createdAt - b.createdAt);
}

export function storeOfflineDraft(scope: OfflineScope, draft: OfflineDraft) {
  const key = keyFor(scope, draft.payload);
  if (chatWasDeleted(key.slice(COMPOSER_DRAFT_STORAGE_PREFIX.length))) return false;
  try {
    const { payload, createdAt, attempts, stopped } = draft;
    localStorage.setItem(key, JSON.stringify({ payload, createdAt, attempts, stopped }));
    return true;
  } catch {
    return false;
  }
}

export function removeOfflineDraft(scope: OfflineScope, draft: OfflineDraft) {
  try {
    localStorage.removeItem(keyFor(scope, draft.payload));
    return true;
  } catch {
    return false;
  }
}

export function hasOfflineDraft(scope: OfflineScope, draft: OfflineDraft) {
  try {
    return localStorage.getItem(keyFor(scope, draft.payload)) !== null;
  } catch {
    return false;
  }
}
