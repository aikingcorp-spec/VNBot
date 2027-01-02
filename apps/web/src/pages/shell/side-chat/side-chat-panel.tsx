import { Trans, useLingui } from "@lingui/react/macro";
import type { Bot } from "@rakazo/contracts";
import {
  isRunTerminalEvent,
  isThreadSnapshotEvent,
  needsThreadSnapshotAfterEvent,
  reconcileRefreshedThread,
  reduceThreadSnapshot,
  runThreadSubscription,
} from "@rakazo/core";
import { Button, Spinner, toast } from "@rakazo/ui-web";
import { ArrowLeft, X } from "lucide-react";
import type { ComponentProps } from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { endReply } from "../../../lib/platform/reply-timing";
import { prependThreadMessagePage } from "../../../lib/query/thread-events";
import { errorText } from "../../../lib/query/user-error";
import { Transcript } from "../chat/transcript";
import { useThreadState } from "../chat/use-thread-state";
import { useTranscriptView } from "../chat/use-transcript-view";
import { ChatComposerArea } from "../composer/chat-composer-area";
import { useComposerActions } from "../composer/use-composer-actions";
import { PanelHeader } from "../panel-header";

export type SideChatProps = {
  sideThreadId: string;
  onSaved: () => void;
  composerOptions: Parameters<typeof useComposerActions>[0];
  composerProps: ComponentProps<typeof ChatComposerArea>;
  transcriptProps: ComponentProps<typeof Transcript>;
};

const EMPTY_ARCHIVED_BOTS: Bot[] = [];
const NOOP = () => {};

export function SideChatPanel({
  bot,
  sideThreadId,
  onSaved,
  composerOptions,
  composerProps,
  transcriptProps,
  onClose,
}: SideChatProps & { bot: Bot; onClose: () => void }) {
  const { t } = useLingui();
  const { rpc } = composerOptions;
  const thread = useThreadState(true);
  const { snapshot, snapshotRef, commitSnapshot } = thread;
  const target = useMemo(() => ({ botId: bot.id, sideThreadId }), [bot.id, sideThreadId]);
  const [unavailable, setUnavailable] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [jump, setJump] = useState<{ messageId: string; nonce: number } | null>(null);
  const refresh = async () => {
    const next = await rpc.threads.get(target);
    commitSnapshot(reconcileRefreshedThread(snapshotRef.current, next, null, true).snapshot);
    return next;
  };
  const refreshThreadRef = useRef(refresh);
  refreshThreadRef.current = refresh;
  useEffect(() => {
    const abort = new AbortController();
    void runThreadSubscription({
      signal: abort.signal,
      loadInitial: refresh,
      onRefused: () => setUnavailable(true),
      loadHead: () => rpc.threads.head(target, { signal: abort.signal }),
      refresh,
      currentSnapshot: () => snapshotRef.current,
      subscribe: (cursor, signal) => rpc.threads.subscribe({ ...target, cursor }, { signal }),
      applyEvent: (event) => {
        if (isThreadSnapshotEvent(event))
          commitSnapshot(
            reduceThreadSnapshot(snapshotRef.current, event),
            event.type === "thread.progress",
          );
      },
      onEvent: (event) => {
        if (event.runId && isRunTerminalEvent(event)) {
          endReply(event.runId, event.type === "run.completed");
        }
        if (needsThreadSnapshotAfterEvent(event))
          void refresh().catch((error) =>
            toast.error(errorText(error, t`Couldn’t load the side chat.`)),
          );
      },
    }).catch(() => {
      if (!abort.signal.aborted) setUnavailable(true);
    });
    return () => abort.abort();
  }, [sideThreadId, rpc]);
  const view = useTranscriptView({
    queries: composerOptions.queries,
    sideThreadId,
    snapshot,
    inGroup: false,
    groupId: undefined,
    active: bot,
    activeGroup: undefined,
    bots: composerOptions.botsRef.current,
    archivedBots: EMPTY_ARCHIVED_BOTS,
    meId: transcriptProps.meId,
  });
  const composer = useComposerActions({
    ...composerOptions,
    ...view.chainComposer,
    sideThreadId,
    pointAsk: null,
    activeSnapshot: snapshot,
    refreshThreadRef,
    updateSnapshot: thread.updateSnapshot,
    clearReadBoundary: NOOP,
  });

  const older = useCallback(
    async (until?: string) => {
      const current = snapshotRef.current;
      if (loadingOlder || current?.olderCursor == null) return;
      setLoadingOlder(true);
      try {
        let before: number | null | undefined = current.olderCursor;
        do {
          const page = await rpc.threads.messages({ ...target, before });
          thread.updateSnapshot((prev) => prependThreadMessagePage(prev, page));
          if (!until || page.messages.some((message) => message.id === until)) break;
          if (page.olderCursor == null || page.olderCursor >= before) return;
          before = page.olderCursor;
        } while (before != null);
      } catch (error) {
        toast.error(errorText(error, t`Couldn’t load older messages.`));
      } finally {
        setLoadingOlder(false);
      }
    },
    [loadingOlder, rpc, snapshotRef, t, target, thread],
  );
  const handleScrollRequestHandled = useCallback(() => setJump(null), []);
  const handleLoadOlder = useCallback(() => older(), [older]);
  const viewBackRef = useRef(view.back);
  viewBackRef.current = view.back;
  const handleJumpToMessage = useCallback(
    async (messageId: string) => {
      viewBackRef.current?.();
      if (!snapshotRef.current?.messages.some((message) => message.id === messageId))
        await older(messageId);
      setJump({ messageId, nonce: Date.now() });
    },
    [older, snapshotRef],
  );
  const handleRefresh = useCallback(async () => {
    await refreshThreadRef.current();
  }, []);
  return (
    <div className="flex h-full min-h-0 flex-col">
      <PanelHeader>
        <span className="text-body text-muted-foreground">
          {view.back ? <Trans>Thread</Trans> : <Trans>Side chat</Trans>}
        </span>
        <Button
          variant="floating"
          size="icon-lg"
          aria-label={view.back ? t`Back` : t`Close side chat`}
          onClick={view.back ?? onClose}
        >
          {view.back ? (
            <ArrowLeft className="size-4.5 rtl:rotate-180" />
          ) : (
            <X className="size-4.5" />
          )}
        </Button>
      </PanelHeader>
      {unavailable ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 px-4 text-center">
          <p role="alert">{t`Couldn’t open this side chat.`}</p>
          <div className="flex flex-wrap justify-center gap-2">
            <Button variant="outline" size="sm" onClick={onClose}>{t`Close`}</Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                onSaved();
                onClose();
              }}
            >{t`Refresh side chats`}</Button>
          </div>
        </div>
      ) : snapshot ? (
        <>
          <Transcript
            {...transcriptProps}
            {...view.transcriptProps}
            {...composer.transcriptProps}
            floatingHeader={false}
            artifactTarget={target}
            sideChats={undefined}
            scrollRef={thread.messageScroll}
            scrollRequest={jump}
            onScrollRequestHandled={handleScrollRequestHandled}
            markedUnreadMessageId={undefined}
            unreadAfterSeq={null}
            onMarkUnread={undefined}
            loadingOlder={loadingOlder}
            onLoadOlder={handleLoadOlder}
            onLoadNewer={undefined}
            onShowLatest={undefined}
            {...view.chainPaging}
            onReply={composer.replyToMessage}
            onQuote={composer.addQuote}
            onQuoteShortcutChange={undefined}
            onJumpToMessage={handleJumpToMessage}
            onRefresh={handleRefresh}
          />
          <ChatComposerArea
            {...composerProps}
            mentionTargets={composerProps.mentionTargets?.filter(
              (target) => target.kind !== "person",
            )}
            startSideChat={undefined}
            composer={{
              ...composer,
              sendMessage: async (...args) => {
                const sent = await composer.sendMessage(...args);
                if (sent && !snapshot.messages.length) onSaved();
                return sent;
              },
            }}
            activeSnapshot={snapshot}
            chainTargetPending={view.chainComposer.chainTargetPending}
            historyFailure={view.chainFailure}
            running={view.composerRunning}
            phoneCallsEnabled={false}
            voiceCall={undefined}
            modelPicker={null}
          />
        </>
      ) : (
        <Spinner />
      )}
    </div>
  );
}
