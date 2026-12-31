import { useLingui } from "@lingui/react/macro";
import { useTimeout } from "@rakazo/chat-ui/hooks";
import { toast } from "@rakazo/ui-web";
import { createContext, Suspense, use, useEffect, useRef, useState } from "react";
import { lazyComponent } from "../../lib/platform/preload-recovery";
import { useEventListener } from "../../lib/use-event-listener";
import { VNBOT_DOWNLOAD_URL } from "../../lib/vnbot-links";
import type { Place } from "../settings/places/place-match";
import { placeReply, settingRow } from "../settings/places/place-match";
import type { PlaceScope } from "../settings/places/use-places";
import type { Panel } from "./right-panel-state";
import type { ShellOverlay } from "./shell-overlay-url";

type Routing = {
  setOverlay: (overlay: ShellOverlay) => void;
  setMobileSidebarOpen: (open: boolean) => void;
  rightPanel: {
    setPanel: (next: Panel) => void;
    setModelFocusRequest: (fn: (value: number) => number) => void;
  };
  dialogs: { setCreateBotOpen: (open: boolean) => void };
};
type Request = { place: Place; seen?: () => void; serverId?: string };
type Navigation = {
  scope: PlaceScope;
  /** Goes to a place and rings it for a moment. */
  open: (request: Request) => void;
  /** Only goes there, in place of whatever is open. */
  visit: (place: Place) => void;
  /** Back to the plain chat. */
  leave: () => void;
  current?: Request;
};
export const ShowMeContext = createContext<Navigation | null>(null);

export function targetFor({ place, serverId }: Request) {
  if (serverId) {
    const form = document.querySelector<HTMLElement>('[data-testid="mcp-servers"] [data-mcp-edit]');
    if (form?.dataset.mcpEdit !== serverId) return;
    return form.querySelector("#mcp-endpoint")?.closest<HTMLElement>('[data-slot="field"]');
  }
  if (place.selector) return document.querySelector<HTMLElement>(place.selector);
  const dialog = document.querySelector<HTMLElement>('[data-testid="user-settings"]');
  if (!dialog || dialog.dataset.settingsSection !== place.section) return;
  return place.row
    ? settingRow(dialog, place.row)
    : dialog.querySelector<HTMLElement>(
        '[data-testid="settings-header"] [data-slot="dialog-title"]',
      );
}

export function useShowMe(scope: PlaceScope | null, routing: Routing): Navigation | null {
  const { t } = useLingui();
  const [current, setCurrent] = useState<Request>();
  const found = useRef<Request | undefined>(undefined);
  // Replacing the list with its form can briefly restore focus to the dialog.
  const restore = useRef<{ dialog: Element; focus: HTMLElement } | null>(null);
  const release = () => {
    restore.current = null;
  };
  const target = current ? document : null;
  useEventListener(target, "pointerdown", release, true);
  useEventListener(target, "keydown", release, true);
  useEventListener(target, "focusin", (event) => {
    const pending = restore.current;
    if (!pending || event.target !== pending.dialog) return;
    release();
    pending.focus.focus({ preventScroll: true });
  });
  useTimeout(
    () => {
      if (found.current !== current) toast(t`Ask your administrator for help with this setting.`);
      setCurrent(undefined);
    },
    current ? 6000 : null,
    current,
  );
  useEffect(() => {
    if (!current) return;
    let frame = 0;
    let cleanup: (() => void) | undefined;
    const observer = new MutationObserver(schedule);
    function schedule() {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        if (!current) return;
        const el = targetFor(current);
        if (!el?.getClientRects().length || el.closest('[inert],[aria-hidden="true"],[hidden]'))
          return;
        // Let the dialog finish opening and place its initial focus before moving to the row.
        const dialog = el.closest('[data-slot="dialog-content"]');
        if (
          dialog?.hasAttribute("data-starting-style") ||
          dialog?.getAnimations?.().some((animation) => animation.playState === "running")
        ) {
          schedule();
          return;
        }
        observer.disconnect();
        found.current = current;
        const focus =
          el.querySelector<HTMLElement>("textarea:not(:disabled)") ??
          el.querySelector<HTMLElement>(
            "button:not(:disabled),input:not(:disabled):not([type=file]),a[href]",
          ) ??
          el;
        const needsTabIndex = focus.tabIndex < 0 && !focus.hasAttribute("tabindex");
        if (needsTabIndex) focus.tabIndex = -1;
        el.dataset.showMe = current.place.id;
        const ring = [
          "outline-solid!",
          "outline-2",
          "outline-offset-2",
          "outline-primary",
          "rounded-md",
        ];
        const added = ring.filter((name) => !el.classList.contains(name));
        el.classList.add(...added);
        el.scrollIntoView?.({ block: "center", inline: "nearest" });
        if (dialog) restore.current = { dialog, focus };
        focus.focus({ preventScroll: true });
        current.seen?.();
        cleanup = () => {
          restore.current = null;
          delete el.dataset.showMe;
          el.classList.remove(...added);
          if (needsTabIndex) focus.removeAttribute("tabindex");
        };
      });
    }
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["hidden", "inert", "aria-hidden", "class", "data-mcp-edit"],
    });
    schedule();
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      cleanup?.();
    };
  }, [current]);

  if (!scope) return null;
  const leave = () => {
    routing.setMobileSidebarOpen(false);
    routing.setOverlay(null);
    routing.rightPanel.setPanel(null);
    routing.dialogs.setCreateBotOpen(false);
  };
  const navigation: Navigation = {
    scope,
    current,
    leave,
    visit(place) {
      setCurrent(undefined);
      // One thing at a time: only the message box is on the plain chat, the rest opens over it.
      routing.dialogs.setCreateBotOpen(false);
      if (place.id === "message") return leave();
      if (["group", "routine", "bot-computer", "model", "instructions", "bot"].includes(place.id))
        routing.setOverlay(null);
      if (place.id === "bot") routing.rightPanel.setPanel(null);
      go({ place });
    },
    open(request) {
      if (request.place.allowed && go(request)) setCurrent(request);
    },
  };
  return navigation;

  function go(request: Request): boolean {
    if (!scope) return false;
    const { place, serverId } = request;
    const { setPanel, setModelFocusRequest } = routing.rightPanel;
    if (place.section)
      routing.setOverlay({ kind: "settings", section: place.section, spaceId: null });
    else
      switch (place.id) {
        case "space":
          routing.setOverlay({ kind: "settings", section: "space", spaceId: scope.me.spaceId });
          break;
        case "message":
          setPanel(null);
          break;
        case "bot":
          routing.dialogs.setCreateBotOpen(true);
          break;
        case "app":
          routing.setOverlay({ kind: "integrations" });
          break;
        case "mcp":
          routing.setOverlay({ kind: "mcp", serverId });
          break;
        case "skills":
          routing.setOverlay({ kind: "skills" });
          break;
        case "group":
          setPanel("create-group");
          break;
        case "routine":
          setPanel("routines");
          break;
        case "bot-computer":
          setPanel("settings");
          break;
        case "model":
        case "instructions":
          setPanel("settings");
          setModelFocusRequest((value) => value + 1);
          break;
        case "install":
          window.open(VNBOT_DOWNLOAD_URL, "_blank", "noopener,noreferrer");
          request.seen?.();
          return false;
        default:
          return false;
      }
    return true;
  }
}

const PlaceButtons = lazyComponent(() =>
  import("./place-buttons").then((module) => module.PlaceButtons),
);
export function PlaceReply({
  text,
  children,
}: {
  text: string;
  children: (text: string) => React.ReactNode;
}) {
  const reply = placeReply(text);
  if (!reply) return children(text);
  const line = `VNBot → ${reply.topic}`;
  return (
    <>
      {reply.lead ? <div className="mb-2">{children(reply.lead)}</div> : null}
      <Suspense fallback={line}>
        <PlaceButtons topic={reply.topic} fallback={line} />
      </Suspense>
    </>
  );
}
export function ReviewMcp({ serverId }: { serverId: string }) {
  const nav = use(ShowMeContext);
  if (!nav) return null;
  return (
    <Suspense fallback={null}>
      <PlaceButtons serverId={serverId} />
    </Suspense>
  );
}
