import { useLingui } from "@lingui/react/macro";
import type { Bot, Me, ThreadSnapshot } from "@rakazo/contracts";
import { GROUP_MEMBER_MIN } from "@rakazo/contracts";
import { useQuery } from "@tanstack/react-query";
import { Suspense, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { NavigateFunction } from "react-router-dom";
import { useLocation } from "react-router-dom";
import { lazyComponent } from "../../lib/platform/preload-recovery";
import type { SpaceQueries } from "../../lib/query/query";
import { useSave } from "../../lib/query/query";
import type { RpcClient } from "../../lib/query/rpc";
import { useSpacePolicy } from "../../lib/spaces/space-policy";
import { placeReply } from "../settings/places/place-match";
import { useSidebarApps } from "./app-rail";
import { OnboardingNextStep } from "./onboarding-next-step";
import type { ShellOverlay } from "./shell-overlay-url";
import { ShowMeContext, useShowMe } from "./show-me";
import { firstWalk } from "./tour/guide-seen";
import type { TourChapter } from "./tour/shell-tour";

const FeatureList = lazyComponent(() =>
  import("./feature-list").then((module) => module.FeatureList),
);

const ShellTour = lazyComponent(() =>
  import("./tour/shell-tour").then((module) => module.ShellTour),
);

type GuideStatus = NonNullable<Awaited<ReturnType<RpcClient["onboarding"]["guideStatus"]>>>;

export function shouldOfferGuide(
  status: GuideStatus | null | undefined,
  botId: string | undefined,
  messages: ThreadSnapshot["messages"],
  userId: string | undefined,
  followedFirstDayHere: boolean,
) {
  if (!status) return false;
  const userMessages = messages.filter(
    (message) => message.role === "user" && message.author?.id === userId,
  );
  if (status.firstDay) {
    if (!status.firstDay.report) return false;
    const closingMessage = messages.find((message) =>
      message.blocks.some(
        (block) =>
          block.kind === "choice" &&
          block.sendOnClick &&
          block.options.some((option) => option.id === "morning-report"),
      ),
    );
    if (!closingMessage && status.firstDay.hasProposals !== false) return false;
    if (!followedFirstDayHere) return true;
    if (status.botId !== botId) return false;
    if (closingMessage) {
      return (
        userMessages.some((message) => message.seq > closingMessage.seq) ||
        closingMessage.blocks.some(
          (block) =>
            block.kind === "choice" && block.sendOnClick && Boolean(block.sentOptionIds?.length),
        )
      );
    }
    const sourceSeq = status.firstDay.sourceSeq;
    return sourceSeq !== null && userMessages.some((message) => message.seq > sourceSeq);
  }
  if (status.botId !== botId) return false;
  const welcome = messages.find((message) =>
    message.blocks.some((block) => block.kind === "choice" && block.draft),
  );
  return Boolean(welcome && userMessages.some((message) => message.seq > welcome.seq));
}

export function awaitingAnswer(messages: ThreadSnapshot["messages"]) {
  const last = messages.findLast((m) => m.role === "bot" || m.role === "user");
  if (last?.role !== "bot") return false;
  return messages.some(
    (message) =>
      (message === last ||
        (last.runId && message.runId === last.runId && message.role === "bot")) &&
      message.blocks.some(
        (block) =>
          (block.kind === "ask" &&
            !block.dismissed &&
            !block.expired &&
            block.status !== "answered") ||
          (block.kind === "choice" &&
            !block.draft &&
            !block.answerId &&
            !block.sentOptionIds?.length) ||
          (block.kind === "tool_question" && block.status === "pending") ||
          (block.kind === "mcp_approval" && (block.status ?? "pending") === "pending") ||
          (block.kind === "text" && !placeReply(block.text) && /[?？]$/u.test(block.text.trim())),
      ),
  );
}

/** Someone new who has not begun the first walk, or was cut short in it. */
function walkDue(userId: string | undefined, fresh: boolean) {
  const walk = firstWalk(userId);
  return walk === null ? fresh : walk !== "1";
}

export function useOnboardingGuide({
  botId,
  target,
  me,
  queries,
  userId,
  snapshot,
  ready,
  routing,
  shell,
  computerOpen,
  running = false,
}: {
  botId: string | undefined;
  target: string | undefined;
  me: Me | undefined | null;
  queries: SpaceQueries;
  userId: string | undefined;
  snapshot:
    | (Pick<ThreadSnapshot, "messages"> & Partial<Pick<ThreadSnapshot, "run">>)
    | null
    | undefined;
  ready: boolean;
  routing: Parameters<typeof useShowMe>[1] & { navigate: NavigateFunction; overlay: ShellOverlay };
  shell: {
    mobileSidebarOpen: boolean;
    isMobileSidebar: boolean;
    active: Bot | undefined;
    bots: Bot[];
    messagingSurfaceEnabled: boolean;
  };
  computerOpen: boolean;
  running?: boolean;
}) {
  const { t } = useLingui();
  const location = useLocation();
  const {
    navigate,
    overlay,
    rightPanel: { setPanel },
  } = routing;
  const {
    isMobileSidebar: isMobile,
    mobileSidebarOpen: mobileOpen,
    messagingSurfaceEnabled: messaging,
    active,
    bots,
  } = shell;
  const canEdit = active?.canEdit !== false;
  const canGroup =
    bots.filter((b) => !b.archivedAt && b.access !== "selected").length >= GROUP_MEMBER_MIN;
  const nav = useShowMe(me ? { me, messaging, canEdit, canGroup, botChat: ready } : null, routing);
  const [requested, setRequested] = useState<string>();
  const manual = Boolean(botId && requested === botId);
  const [tour, setTour] = useState<TourChapter>();
  /** Someone new is walked through from their first piece of work on, without being asked. */
  const [walking, setWalking] = useState<boolean>();
  const hasShop = useSidebarApps().some(({ id }) => id === "customers");
  const openShopTour = () => navigate("/app/customers", { state: { tour: true } });
  const [followedFirstDayHere, setFollowedFirstDayHere] = useState(false);
  const guideQuery = queries.onboarding.guideStatus.queryOptions();
  const status = useQuery({ ...guideQuery, enabled: ready && Boolean(userId) }).data;
  const checklist = useQuery({
    ...queries.onboarding.checklist.queryOptions({ input: { includeProgress: true } }),
    enabled: ready && Boolean(userId && (status || manual)),
  });
  const policy = useSpacePolicy(me?.spaceId);
  const dismiss = useSave({
    save: (_, rpc) => rpc.onboarding.dismissGuide(),
    stale: [guideQuery.queryKey],
    failed: t`Could not save your guide choice`,
  });
  const endWalk = useSave({
    save: (_, rpc) => rpc.onboarding.endWalk(),
    stale: [guideQuery.queryKey],
  });
  useLayoutEffect(() => {
    if (status?.firstDay && !status.firstDay.report) setFollowedFirstDayHere(true);
  }, [status]);
  const openedLocation = useRef<string | undefined>(undefined);
  const startingFirstDay = Boolean(botId && location.state?.startFirstDay === botId);
  useEffect(() => {
    if (!botId || openedLocation.current === location.key) return;
    if (startingFirstDay) {
      setFollowedFirstDayHere(true);
      if (
        !isMobile &&
        !(window.matchMedia?.("(max-width: 767px)").matches ?? window.innerWidth < 768)
      )
        setPanel("settings");
    } else if (location.state?.startOnboardingGuide?.botId === botId) setRequested(botId);
    else return;
    openedLocation.current = location.key;
    navigate({ pathname: location.pathname, search: location.search }, { replace: true });
  }, [botId, isMobile, location, navigate, setPanel, startingFirstDay]);
  const messages = snapshot?.messages ?? [];
  const auto =
    ready &&
    status?.botId === botId &&
    shouldOfferGuide(status, botId, messages, userId, followedFirstDayHere || startingFirstDay);
  const completed = new Set(
    checklist.data?.steps.filter((step) => step.completed).map((step) => step.id),
  );
  const mine = messages.some(({ role, author }) => role === "user" && author?.id === userId);
  const firstDayDone = status?.firstDay ? auto && followedFirstDayHere : !mine;
  const newcomer =
    ready &&
    !overlay &&
    Boolean(snapshot && status && me && !me.needsModel) &&
    status?.botId === botId &&
    !status?.walkOver &&
    walkDue(userId, firstDayDone);
  if (newcomer && walking === undefined) {
    setWalking(true);
    setTour("basic");
  }
  const visible =
    ready &&
    !overlay &&
    !computerOpen &&
    !mobileOpen &&
    !policy.isPending &&
    !running &&
    !awaitingAnswer(messages) &&
    !messages.some((message) => message.id.startsWith("progress:"));
  return {
    wrap: (children: React.ReactNode) => (
      <ShowMeContext value={nav}>
        {children}
        {manual && ready && nav ? (
          <Suspense fallback={null}>
            <FeatureList
              nav={nav}
              completed={completed}
              close={() => setRequested(undefined)}
              onTour={setTour}
              onShop={hasShop ? openShopTour : undefined}
            />
          </Suspense>
        ) : null}
        {tour && nav ? (
          <Suspense fallback={null}>
            <ShellTour
              key={tour}
              chapter={tour}
              nav={nav}
              guide={active}
              first={
                walking && tour === "basic"
                  ? {
                      sent: mine,
                      settled:
                        !running &&
                        messages.findLast(({ role }) => role === "bot" || role === "user")?.role ===
                          "bot",
                    }
                  : undefined
              }
              onWalked={() => endWalk.run(undefined)}
              onChapter={(next) => {
                setWalking(false);
                setTour(next);
              }}
              onShop={hasShop ? openShopTour : undefined}
              onClose={() => {
                setWalking(false);
                setTour(undefined);
              }}
            />
          </Suspense>
        ) : null}
      </ShowMeContext>
    ),
    restart: target
      ? () => {
          setPanel(null);
          if (target === botId) setRequested(target);
          else navigate(`/app/${target}`, { state: { startOnboardingGuide: { botId: target } } });
        }
      : undefined,
    /** What the slot above the composer shows, or `otherwise` when the guide has nothing. */
    offer: (otherwise: (paused: boolean) => React.ReactNode) =>
      visible && !tour && auto && snapshot && userId && botId && status && checklist.data ? (
        <OnboardingNextStep
          key={`${userId}:${botId}`}
          botId={botId}
          userId={userId}
          running={running}
          snapshot={{ messages: snapshot.messages, run: snapshot.run ?? null }}
          completed={completed}
          completedRunId={status.completedRunId}
          canConnectApp={!policy.appsLocked}
          canAddBot={!policy.limits.botsLocked}
          canSchedule={canEdit}
          onStop={() => dismiss.run(undefined)}
          fallback={otherwise(false)}
          onTeach={(step) => {
            if (step === "app") routing.setOverlay({ kind: "integrations" });
            if (step === "routine") setPanel("routines");
            if (step === "bot") routing.dialogs.setCreateBotOpen(true);
          }}
        />
      ) : (
        otherwise(
          Boolean(overlay) ||
            computerOpen ||
            mobileOpen ||
            (ready && status === undefined) ||
            (auto && (!checklist.data || policy.isPending)),
        )
      ),
  };
}
