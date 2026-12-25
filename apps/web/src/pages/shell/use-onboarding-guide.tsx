import type { Me, ThreadSnapshot } from "@rakazo/contracts";
import { useLayoutEffect, useState } from "react";
import type { NavigateFunction } from "react-router-dom";
import { useLocation } from "react-router-dom";
import type { SpaceQueries } from "../../lib/query/query";
import { GuidedOnboarding } from "./guided-onboarding";
import type { Panel } from "./right-panel-state";
import type { SettingsSection, ShellOverlay } from "./shell-overlay-url";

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
  computerOpen,
}: {
  botId: string | undefined;
  target: string | undefined;
  me: Me | undefined | null;
  queries: SpaceQueries;
  userId: string | undefined;
  snapshot: Pick<ThreadSnapshot, "messages"> | undefined | null;
  ready: boolean;
  routing: {
    navigate: NavigateFunction;
    overlay: ShellOverlay;
    setOverlay: (next: ShellOverlay) => void;
    openSettings: (section: SettingsSection) => void;
    panel: Panel;
    setPanel: (next: Panel) => void;
  };
  sidebar: {
    isMobile: boolean;
    collapsed: boolean;
    setCollapsedPref: (collapsed: boolean) => void;
    setMobileSidebarOpen: (open: boolean) => void;
  };
  computerOpen: boolean;
}) {
  const location = useLocation();
  const { navigate, overlay, setOverlay, openSettings, panel, setPanel } = routing;
  const { isMobile, collapsed, setCollapsedPref, setMobileSidebarOpen } = sidebar;
  const [guideBotId, setGuideBotId] = useState<string>();
  const [messageTried, setMessageTried] = useState(false);

  useLayoutEffect(() => {
    if (!botId) return;
    if (location.state?.startFirstDay === botId) {
      // Check the viewport synchronously: useIsMobile starts false until useEffect runs.
      const narrow =
        isMobile ||
        (typeof window !== "undefined" &&
          (window.matchMedia?.("(max-width: 767px)").matches ?? window.innerWidth < 768));
      if (!narrow) setPanel("settings");
      navigate({ pathname: location.pathname, search: location.search }, { replace: true });
      return;
    }
    if (location.state?.startOnboardingGuide !== botId) return;
    setMessageTried(false);
    setGuideBotId(botId);
    navigate({ pathname: location.pathname, search: location.search }, { replace: true });
  }, [botId, isMobile, location, navigate, setPanel]);
  useLayoutEffect(() => {
    if (guideBotId && guideBotId !== botId) setGuideBotId(undefined);
  }, [guideBotId, botId]);

  const active = Boolean(guideBotId && guideBotId === botId && ready);
  return {
    restart: target
      ? () => {
          setMessageTried(false);
          if (target === botId) setGuideBotId(target);
          else navigate(`/app/${target}`, { state: { startOnboardingGuide: target } });
        }
      : undefined,
    onSendSettled: active
      ? (accepted: boolean) => {
          if (accepted) setMessageTried(true);
        }
      : undefined,
    spotlight:
      active && me ? (
        <GuidedOnboarding
          key={guideBotId}
          queries={queries}
          me={me}
          sentMessage={
            messageTried ||
            Boolean(
              snapshot?.messages.some(
                (message) => message.role === "user" && message.author?.id === userId,
              ),
            )
          }
          canUseComputer={
            !me.memberComputerDisabled &&
            (me.sandboxProvider !== "none" || Boolean(me.teamComputerConfigured))
          }
          isBusy={(after) =>
            (after === "model" && me.needsModel && overlay?.kind === "settings") ||
            (after === "app" && overlay?.kind === "integrations") ||
            (after === "routine" && panel === "routine") ||
            (after === "computer" && computerOpen)
          }
          cancel={() => setGuideBotId(undefined)}
          prepare={(step, previous) => {
            if (previous === "model" && overlay?.kind === "settings" && step !== "credits")
              setOverlay(null);
            if (step === "message" || step === "app" || step === "credits") setPanel(null);
            if (step === "app") {
              if (isMobile) setMobileSidebarOpen(true);
              else if (collapsed) setCollapsedPref(false);
            } else setMobileSidebarOpen(false);
            if (step === "model") openSettings("models");
            if (step === "routine") setPanel("routines");
            if (step === "computer") setPanel("settings");
            if (step === "credits") openSettings("general");
          }}
        />
      ) : null,
  };
}
