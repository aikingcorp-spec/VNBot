import { useLingui } from "@lingui/react/macro";
import type { PageAccessLevel, PageSectionAnchor, PageVisibility } from "@rakazo/contracts";
import { pageOffersRoutine, pageReviewPath } from "@rakazo/contracts";
import type { PageSelection } from "@rakazo/core";
import { pageReviewContent } from "@rakazo/core";
import {
  Button,
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@rakazo/ui-web";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Pin } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { pageHeader } from "../../lib/pages/page-header";
import { usePageStateSaver } from "../../lib/pages/page-state";
import type { PageSession } from "../../lib/pages/pages";
import {
  askPageBot,
  PAGE_PARAM,
  pageAskChat,
  resolvePageShareUrl,
  useMedia,
  usePageDocument,
  usePageLists,
  usePageSourceReader,
  useReviewedPageContent,
} from "../../lib/pages/pages";
import { useSave, useSpaceQueries } from "../../lib/query/query";
import { useSpaceRpc } from "../../lib/query/space-rpc";
import { errorCode } from "../../lib/query/user-error";
import { PageAppButton } from "./PageAppButton";
import { PageNotice } from "./PageNotice";
import { PagePeople } from "./PagePeople";
import { PageCommentsPopover } from "./PageReviewComments";
import { PageView } from "./PageView";
import { SharePopover } from "./SharePopover";
import { usePageRoutineAction } from "./use-page-routine-action";

const COARSE = "(pointer: coarse)";
/** A tablet: the page is a sheet over the chat, with the chat's composer docked over it. */
const SHEET = "(pointer: coarse) and (min-width: 900px)";
/** The docked composer's height plus its gap to the screen edge and to what scrolls above it. */
const DOCK_CLEARANCE = 72;

export default function OpenPage({
  pageId,
  shownId,
  session,
}: {
  pageId: string | null;
  shownId: string;
  session: PageSession;
}) {
  const compact = useMedia(COARSE);
  const sheet = useMedia(SHEET);
  const { t } = useLingui();
  const navigate = useNavigate();
  const [, setSearchParams] = useSearchParams();
  const queries = useSpaceQueries();
  const queryClient = useQueryClient();
  const page = useQuery({
    ...queries.pages.get.queryOptions({ input: { pageId: shownId } }),
    enabled: pageId !== null,
  });
  // A page that is gone or not yours says so, even over a copy read earlier. A read that only failed
  // for now keeps the open page and what the reader is doing on it.
  const code = errorCode(page.error);
  const gone = page.isError && (code === "NOT_FOUND" || code === "FORBIDDEN");
  const data = gone ? undefined : page.data;
  const failed = page.isError && data === undefined;
  const current = pageId === null ? undefined : data;
  const savedState = current?.readerState;
  const content = useReviewedPageContent(shownId, data);
  const rpc = useSpaceRpc();
  // Questions still waiting end when the page closes, which happens before it animates out.
  const asking = useRef<AbortController | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    asking.current = controller;
    return () => controller.abort();
  }, [pageId, failed]);
  const askChat = current?.abilities.includes("ask") === true && pageAskChat(current) !== null;
  const readSource = usePageSourceReader(rpc, current);
  const lists = usePageLists(rpc, current);
  // Keep the iframe document unchanged while it animates out after browser Back.
  // Loading a new srcdoc during Back can consume the Forward history entry.
  const canRunRoutine = !!data && pageOffersRoutine(data);
  const routineVersion = canRunRoutine ? data.version : undefined;
  const routineAction = usePageRoutineAction(rpc, failed ? null : pageId, routineVersion);
  const [reviewAnchor, setReviewAnchor] = useState<PageSectionAnchor>();
  const viewer = usePageDocument(
    content,
    sheet ? "background" : "card",
    true,
    { top: pageHeader(compact).height, bottom: DOCK_CLEARANCE },
    true,
    reviewAnchor,
    savedState,
    askChat,
    true,
    canRunRoutine,
    routineVersion,
    true,
  );
  const [shareOpen, setShareOpen] = useState(false);
  const [comments, setCommentsOpen] = useState<boolean | (PageSelection & { version: number })>(
    false,
  );
  const commentsOpen = Boolean(comments);
  const [anchors, setAnchors] = useState<{
    document: string | null;
    version: number;
    sections: PageSectionAnchor[];
  }>();
  const link = useQuery({
    ...queries.pages.get.queryOptions({ input: { pageId: shownId, link: true } }),
    enabled: !!current && shareOpen,
  });
  const review = useQuery({
    ...queries.pageReviews.get.queryOptions({ input: { pageId: shownId } }),
    enabled: !!current && commentsOpen,
    staleTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
  });

  function close() {
    session.askShare(null);
    setShareOpen(false);
    setCommentsOpen(false);
    setSearchParams((current) => {
      const next = new URLSearchParams(current);
      next.delete(PAGE_PARAM);
      return next;
    });
  }

  // This partial key matches all reads for the page, including the share popover’s link input.
  const reads = [
    queries.pages.get.queryKey({ input: { pageId: shownId } }),
    queries.pages.list.key(),
  ];
  const reconcile = () => {
    void queryClient.invalidateQueries({ queryKey: reads[0] });
  };
  const rename = useSave({
    save: (title: string, rpc) => rpc.pages.rename({ pageId: shownId, title }),
    stale: reads,
    onFailed: reconcile,
  });
  const pin = useSave({
    save: (input: { destination: "chat" | "sidebar"; pinned: boolean }, rpc) =>
      rpc.pages.pin({ pageId: shownId, ...input }),
    stale: [...reads, queries.pins.list.key(), queries.pages.chatPins.key()],
    failed: t`Could not update pin`,
    onFailed: reconcile,
  });
  const readerState = usePageStateSaver(
    shownId,
    queries.pages.get.queryKey({ input: { pageId: shownId } }),
  );
  const visibility = useSave({
    save: (input: { visibility: PageVisibility; spaceAccess?: PageAccessLevel }, rpc) =>
      rpc.pages.setVisibility({ pageId: shownId, ...input }),
    stale: [...reads, queries.pageReviews.grants.key(), queries.pageReviews.spaceAccess.key()],
    onFailed: reconcile,
  });
  // A failed change may have been saved with only its answer lost: until the page is read again,
  // who can view it is unknown, and either choice is sent, so the link can always be turned off.
  const shownVisibility =
    visibility.error && (page.isError || page.isFetching) ? null : (current?.visibility ?? null);

  // Share asked for with this page opens once it has loaded; any other request is dropped.
  const loaded = current !== undefined;
  useEffect(() => {
    if (loaded && pageId && session.takeShare(pageId)) setShareOpen(true);
  }, [loaded, pageId, session]);
  const setDockNode = useCallback(
    (node: HTMLDivElement | null) => session.dock.set({ node }),
    [session],
  );
  const open = pageId !== null && (data !== undefined || failed || page.isPending);
  const dockPage = current ? { id: current.id, title: current.title } : null;
  useEffect(() => {
    session.dock.set({ page: dockPage });
    return () => session.dock.set({ page: null });
  }, [session, dockPage?.id, dockPage?.title]);
  const reviewPage = review.isError ? undefined : review.data;
  const { sections } = pageReviewContent({
    page: reviewPage,
    showingDraft: false,
    reported: anchors && anchors.document === viewer.document ? anchors : undefined,
  });
  const pinned = data?.pinned || data?.chatPinned;
  return (
    <PageView
      open={open}
      onOpenChange={(open) => {
        if (!open) close();
      }}
      title={data?.title ?? ""}
      document={viewer.document}
      returnFocus={session.restoreFocus}
      compact={compact}
      notice={
        gone ? (
          <PageNotice
            title={t`This page isn't available`}
            detail={t`It may have been deleted, or it belongs to someone else.`}
            onClose={close}
          />
        ) : failed || viewer.failed ? (
          <PageNotice
            title={t`This page couldn't load`}
            detail={t`Check your connection and try again.`}
            onRetry={() => {
              if (failed) void page.refetch();
              if (viewer.failed) viewer.retry();
            }}
            onClose={close}
          />
        ) : null
      }
      titleError={
        rename.error
          ? t`Could not rename this page. Try again.`
          : readerState.failed
            ? t`Your changes aren't saved. Check your connection.`
            : null
      }
      onRename={
        rename.pending || !current
          ? undefined
          : (title) => {
              if (pageId) rename.run(title);
            }
      }
      composer={
        failed ? undefined : (
          <>
            <div ref={setDockNode} />
            {routineAction.dialog}
          </>
        )
      }
      onReply={session.offerReply}
      onAsk={
        current && askChat
          ? (text) => askPageBot(rpc, current, text, asking.current?.signal)
          : undefined
      }
      onRunRoutine={current && canRunRoutine ? routineAction.prepare : undefined}
      routineVersion={routineVersion}
      onSource={readSource}
      lists={lists}
      onComment={
        current
          ? (selection) => {
              if (!session.offerCitation(selection))
                setCommentsOpen({ ...selection, version: current.version });
            }
          : undefined
      }
      onSections={
        current
          ? (next) =>
              setAnchors({ document: viewer.document, version: current.version, sections: next })
          : undefined
      }
      onSaveState={savedState ? readerState.save : undefined}
      share={
        current ? (
          <>
            <PageAppButton page={current} />
            <DropdownMenu>
              <DropdownMenuTrigger
                aria-label={t`Pin page`}
                render={<Button variant="floating" size="icon-lg" />}
              >
                <Pin className={pinned ? "size-4 fill-current" : "size-4"} strokeWidth={1.75} />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" sideOffset={8} className="w-48">
                {current.botId || current.groupId ? (
                  <DropdownMenuCheckboxItem
                    checked={Boolean(current.chatPinned)}
                    disabled={!pageId || pin.pending}
                    closeOnClick={false}
                    onCheckedChange={(checked) => pin.run({ destination: "chat", pinned: checked })}
                  >
                    {t`In chat`}
                  </DropdownMenuCheckboxItem>
                ) : null}
                <DropdownMenuCheckboxItem
                  checked={current.pinned}
                  disabled={!pageId || pin.pending}
                  closeOnClick={false}
                  onCheckedChange={(checked) =>
                    pin.run({ destination: "sidebar", pinned: checked })
                  }
                >
                  {t`In sidebar`}
                </DropdownMenuCheckboxItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <SharePopover
              compact={compact}
              title={current.title}
              owner={current.owner}
              visibility={shownVisibility}
              sharing={link.isError ? undefined : link.data?.sharing}
              shareUrl={
                !link.isError && link.data?.visibility === shownVisibility
                  ? resolvePageShareUrl(link.data?.shareUrl)
                  : null
              }
              open={shareOpen}
              onOpenChange={setShareOpen}
              people={
                shareOpen ? (
                  <PagePeople
                    pageId={shownId}
                    editable={link.data?.sharing?.editable === true}
                    url={
                      link.data?.visibility === "people" && !link.isError
                        ? link.data.shareUrl
                        : null
                    }
                  />
                ) : null
              }
              pending={visibility.pending}
              error={
                visibility.error ? t`Could not change who can view this page. Try again.` : null
              }
              onVisibilityChange={(next, spaceAccess) => {
                if (pageId && !visibility.pending)
                  visibility.run({ visibility: next, spaceAccess });
              }}
            />
            <PageCommentsPopover
              selection={
                typeof comments === "object" && comments.version === reviewPage?.version
                  ? comments
                  : undefined
              }
              open={commentsOpen}
              onOpenChange={setCommentsOpen}
              page={reviewPage}
              error={review.isError}
              sections={sections}
              onRevision={(version, anchor) => {
                setCommentsOpen(false);
                if (version === current.version) {
                  setReviewAnchor({ ...anchor });
                  return;
                }
                void navigate(pageReviewPath(shownId), {
                  state: { returnToPrevious: true, revision: { version, anchor } },
                });
              }}
              onDraft={(draftId) => {
                setCommentsOpen(false);
                void navigate(pageReviewPath(shownId), {
                  state: { returnToPrevious: true, draftId },
                });
              }}
            />
          </>
        ) : null
      }
    />
  );
}
