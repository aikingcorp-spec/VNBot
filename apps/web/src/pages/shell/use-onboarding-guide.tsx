import { useLingui } from "@lingui/react/macro";
import type { Me, ThreadSnapshot } from "@rakazo/contracts";
import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { NavigateFunction } from "react-router-dom";
import { useLocation } from "react-router-dom";
import type { SpaceQueries } from "../../lib/query/query";
import { useSave } from "../../lib/query/query";
import type { RpcClient } from "../../lib/query/rpc";
import { useSpacePolicy } from "../../lib/spaces/space-policy";
import type { GuideLevel } from "./guided-onboarding";
import { GuidedOnboarding, isGuideSettingsStep } from "./guided-onboarding";
import { GuideCard, GuideChooser } from "./onboarding-guide-card";
import { OnboardingNextStep } from "./onboarding-next-step";
import type { Panel } from "./right-panel-state";
import type { SettingsSection, ShellOverlay } from "./shell-overlay-url";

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

export function useOnboardingGuide({
  botId,
  target,
  me,
  queries,
  userId,
  snapshot,
  ready,
  routing,
  sidebar,
  menus,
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
    | undefined
    | null;
  ready: boolean;
  routing: {
    navigate: NavigateFunction;
    overlay: ShellOverlay;
    setOverlay: (next: ShellOverlay) => void;
    openSettings: (section: SettingsSection) => void;
    rightPanel: {
      panel: Panel;
      setPanel: (next: Panel) => void;
      setModelFocusRequest: (update: (request: number) => number) => void;
    };
    dialogs: { createBotOpen: boolean };
  };
  sidebar: {
    isMobile: boolean;
    collapsed: boolean;
    setCollapsedPref: (collapsed: boolean) => void;
    setMobileSidebarOpen: (open: boolean) => void;
  };
  menus: {
    mobileOpen: boolean;
    createMenuOpen: boolean;
    setCreateMenuOpen: (open: boolean) => void;
  };
  computerOpen: boolean;
  running?: boolean;
}) {
  const { t } = useLingui();
  const location = useLocation();
  const { navigate, overlay, setOverlay, openSettings, dialogs } = routing;
  const { panel, setPanel, setModelFocusRequest } = routing.rightPanel;
  const { isMobile, collapsed, setCollapsedPref, setMobileSidebarOpen } = sidebar;
  const { mobileOpen, createMenuOpen, setCreateMenuOpen } = menus;
  const [guide, setGuide] = useState<{
    botId: string;
    level: GuideLevel;
    singleStep?: "app" | "routine" | "bot";
  }>();
  const [chooserOpen, setChooserOpen] = useState(false);
  const [finished, setFinished] = useState<GuideLevel>();
  const [messageTried, setMessageTried] = useState(false);
  const [followedFirstDayHere, setFollowedFirstDayHere] = useState(false);
  const [computerSeen, setComputerSeen] = useState(false);
  const guideQuery = queries.onboarding.guideStatus.queryOptions();
  const status = useQuery({ ...guideQuery, enabled: ready && Boolean(userId) }).data;
  const checklist = useQuery({
    ...queries.onboarding.checklist.queryOptions({ input: { includeProgress: true } }),
    enabled: Boolean(status && ready),
  });
  const policy = useSpacePolicy(me?.spaceId);
  const dismiss = useSave({
    save: (_, rpc) => rpc.onboarding.dismissGuide(),
    stale: [guideQuery.queryKey],
    failed: t`Could not save your guide choice`,
  });

  useLayoutEffect(() => {
    if (status?.firstDay && !status.firstDay.report) setFollowedFirstDayHere(true);
  }, [status]);

  useLayoutEffect(() => {
    if (computerOpen) setComputerSeen(true);
  }, [computerOpen]);

  const openedLocation = useRef<string | undefined>(undefined);
  const startingFirstDay = Boolean(botId && location.state?.startFirstDay === botId);
  useEffect(() => {
    if (!botId || openedLocation.current === location.key) return;
    if (startingFirstDay) {
      openedLocation.current = location.key;
      setFollowedFirstDayHere(true);
      // useIsMobile starts false until useEffect runs.
      const narrow =
        isMobile || (window.matchMedia?.("(max-width: 767px)").matches ?? window.innerWidth < 768);
      if (!narrow) setPanel("settings");
    } else {
      const next = location.state?.startOnboardingGuide;
      if (next?.botId !== botId || (next.level !== "basic" && next.level !== "advanced")) return;
      openedLocation.current = location.key;
      setGuide({ botId, level: next.level });
    }
    navigate({ pathname: location.pathname, search: location.search }, { replace: true });
  }, [botId, isMobile, location, navigate, setPanel, startingFirstDay]);
  const active = guide?.botId === botId && guide && ready;
  const messages = snapshot?.messages ?? [];
  const start = (level: GuideLevel) => {
    if (!target) return;
    setMessageTried(false);
    setFinished(undefined);
    setChooserOpen(false);
    if (target === botId) setGuide({ botId: target, level });
    else navigate(`/app/${target}`, { state: { startOnboardingGuide: { botId: target, level } } });
  };
  const later = () => {
    if (finished) {
      setFinished(undefined);
      return;
    }
    setChooserOpen(false);
    dismiss.run(undefined);
  };
  const auto =
    ready &&
    shouldOfferGuide(status, botId, messages, userId, followedFirstDayHere || startingFirstDay);
  const chooser = (
    <GuideChooser
      open={chooserOpen}
      onOpenChange={setChooserOpen}
      onStart={start}
      onLater={later}
      pending={dismiss.pending}
    />
  );
  const spotlight =
    active && me ? (
      <GuidedOnboarding
        key={`${guide.botId}:${guide.level}`}
        level={guide.level}
        singleStep={guide.singleStep}
        queries={queries}
        me={me}
        sentMessage={
          messageTried ||
          messages.some((message) => message.role === "user" && message.author?.id === userId)
        }
        canUseComputer={
          !me.memberComputerDisabled &&
          (me.sandboxProvider !== "none" || Boolean(me.teamComputerConfigured))
        }
        computerSeen={computerSeen}
        isBusy={(after) =>
          (after === "bot" && (createMenuOpen || dialogs.createBotOpen)) ||
          (after === "group" && panel === "create-group") ||
          (after === "app" && overlay?.kind === "integrations") ||
          (after === "routine" && panel === "routine") ||
          (after === "computer" && computerOpen) ||
          (isGuideSettingsStep(after) && overlay?.kind === "settings")
        }
        cancel={() => {
          setGuide(undefined);
          setCreateMenuOpen(false);
        }}
        finish={() => {
          if (!guide.singleStep) {
            dismiss.run(undefined);
            setFinished(guide.level);
          }
          setGuide(undefined);
          setMobileSidebarOpen(false);
          setCreateMenuOpen(false);
          setPanel(null);
          if (overlay?.kind === "settings") setOverlay(null);
        }}
        closeSettings={() => setOverlay(null)}
        prepare={(step, previous) => {
          if (
            previous &&
            isGuideSettingsStep(previous) &&
            !isGuideSettingsStep(step) &&
            overlay?.kind === "settings"
          ) {
            setOverlay(null);
          }
          if (["message", "bot", "app", "group"].includes(step)) setPanel(null);
          if (["bot", "app", "group"].includes(step)) {
            if (isMobile) setMobileSidebarOpen(true);
            else if (collapsed) setCollapsedPref(false);
          } else setMobileSidebarOpen(false);
          setCreateMenuOpen(step === "group");
          if (step === "model") {
            setPanel("settings");
            setModelFocusRequest((request) => request + 1);
          }
          if (step === "routine") setPanel("routines");
          if (step === "computer") setPanel("settings");
          if (isGuideSettingsStep(step)) openSettings("general");
        }}
      />
    ) : null;
  return {
    restart: target ? () => setChooserOpen(true) : undefined,
    offer: (fallback: ReactNode) =>
      !active && !chooserOpen && !overlay && !computerOpen && !mobileOpen && finished ? (
        <GuideCard mode={finished} onStart={start} onLater={later} pending={dismiss.pending} />
      ) : !active &&
        !chooserOpen &&
        !overlay &&
        !computerOpen &&
        !mobileOpen &&
        auto &&
        userId &&
        botId &&
        status?.botId === botId &&
        snapshot &&
        checklist.data &&
        !policy.isPending ? (
        <OnboardingNextStep
          key={`${userId}:${botId}`}
          botId={botId}
          fallback={fallback}
          userId={userId}
          running={running}
          snapshot={{ messages: snapshot.messages, run: snapshot.run ?? null }}
          completed={
            new Set(checklist.data.steps.filter((step) => step.completed).map((step) => step.id))
          }
          completedRunId={status.completedRunId}
          canConnectApp={!policy.appsLocked}
          canAddBot={!policy.limits.botsLocked}
          onStop={() => dismiss.run(undefined)}
          onTeach={(step) => setGuide({ botId, level: "basic", singleStep: step })}
        />
      ) : active ||
        chooserOpen ||
        overlay ||
        computerOpen ||
        mobileOpen ||
        (ready && status === undefined) ||
        (auto && (!checklist.data || policy.isPending)) ? null : (
        fallback
      ),
    onSendSettled: active
      ? (accepted: boolean) => {
          if (accepted) setMessageTried(true);
        }
      : undefined,
    spotlight,
    layer: (
      <>
        {chooser}
        {spotlight}
      </>
    ),
  };
}
