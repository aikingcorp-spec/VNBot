import { Trans, useLingui } from "@lingui/react/macro";
import { useTimeout } from "@rakazo/chat-ui/hooks";
import type { Me, OnboardingChecklistStepId } from "@rakazo/contracts";
import { Button } from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { useBilling } from "../../components/billing/SubscriptionGate";
import { useAppPlace } from "../../lib/app-place";
import type { SpaceQueries } from "../../lib/query/query";
import { useSpacePolicy } from "../../lib/spaces/space-policy";
import { useEventListener } from "../../lib/use-event-listener";

const basicSteps = ["message", "suggest", "app", "routine", "bot"] as const;
const advancedSteps = [
  "memory",
  "model",
  "approvals",
  "group",
  "workspace",
  "computer",
  "credits",
] as const;
export type GuideLevel = "basic" | "advanced";
type GuideStep = (typeof basicSteps)[number] | (typeof advancedSteps)[number];

export function isGuideSettingsStep(step: GuideStep) {
  return ["memory", "approvals", "workspace", "credits"].includes(step);
}

const targets: Record<GuideStep | "starters", string> = {
  starters: '[data-onboarding-target="starters"]',
  message: '[data-testid="composer-bar"]',
  suggest: '[data-onboarding-target="suggest"]',
  bot: '[data-testid="create-menu-trigger"]',
  model: '[data-onboarding-target="chat-model"] button',
  memory: '[data-testid="settings-nav-memory"]',
  approvals: '[data-testid="settings-nav-confirmations"]',
  group: '[data-testid="create-new-group"]',
  workspace: '[data-testid="settings-nav-labs"]',
  app: '[data-onboarding-target="app"]',
  routine: '[data-onboarding-target="routine"]',
  computer: '[data-testid="computer-preview-open"]',
  credits: '[data-testid="settings-nav-usage"], [data-testid="settings-nav-computer"]',
};

type Cutout = { top: number; left: number; right: number; bottom: number; radius: number };
type Area = Cutout & {
  target: HTMLElement;
  dialog: HTMLElement | null;
  composer?: Cutout;
  width: number;
  height: number;
};

function findTarget(selector: string) {
  return Array.from(document.querySelectorAll<HTMLElement>(selector)).find((element) => {
    if (element.closest('[hidden], [inert], [aria-hidden="true"]')) return false;
    if (element.matches(":disabled, [aria-disabled=true], [data-disabled=true]")) return false;
    return (
      element.getClientRects().length > 0 && getComputedStyle(element).visibility === "visible"
    );
  });
}

function visibleDialogs() {
  return Array.from(
    document.querySelectorAll<HTMLElement>(
      '[role="dialog"], [role="alertdialog"], [data-testid="billing-paywall"]',
    ),
  ).filter((element) => !element.closest('[hidden], [inert], [aria-hidden="true"]'));
}

function isOwnDialog(dialog: HTMLElement, selector: string) {
  if (advancedSteps.some((step) => isGuideSettingsStep(step) && selector === targets[step])) {
    return dialog.dataset.testid === "user-settings";
  }
  if (selector === targets.group && dialog.querySelector('[data-testid="bot-create-picker"]')) {
    return true;
  }
  if (selector === targets.app || selector === targets.bot || selector === targets.group) {
    return dialog.dataset.sidebar === "sidebar";
  }
  return false;
}

function isPausedByDialog(selector?: string): boolean {
  const dialogs = visibleDialogs();
  if (!dialogs.length) return false;
  const target = selector ? findTarget(selector) : undefined;
  if (!target) {
    return dialogs.some((dialog) => !selector || !isOwnDialog(dialog, selector));
  }
  const targetDialog = target.closest<HTMLElement>('[role="dialog"], [role="alertdialog"]');
  return dialogs.some(
    (dialog) =>
      dialog !== targetDialog &&
      !dialog.contains(target) &&
      (!selector || !isOwnDialog(dialog, selector)),
  );
}

function findOpenDialog(): HTMLElement | null {
  const dialogs = visibleDialogs().filter((element) =>
    element.matches('[role="dialog"], [role="alertdialog"]'),
  );
  return dialogs.at(-1) ?? null;
}

/** While the person looks at what they opened: go on when ready, or leave the guide. */
function WaitingButtons({ cancel, resume }: { cancel: () => void; resume?: () => void }) {
  const [container, setContainer] = useState<HTMLElement>(() => findOpenDialog() ?? document.body);
  useLayoutEffect(() => {
    const sync = () => {
      const next = findOpenDialog() ?? document.body;
      setContainer((current) => (current === next ? current : next));
    };
    const observer = new MutationObserver((records) => {
      if (
        records.some(
          ({ target }) => !(target instanceof Element && target.closest("[data-guide-layer]")),
        )
      ) {
        sync();
      }
    });
    observer.observe(document.body, {
      childList: true,
      attributes: true,
      subtree: true,
      attributeFilter: ["hidden", "aria-hidden", "inert", "class"],
    });
    sync();
    return () => observer.disconnect();
  }, []);
  return createPortal(
    <div
      data-guide-layer=""
      className={`${container === document.body ? "fixed" : "absolute"} end-4 bottom-4 z-[1000] flex gap-2`}
    >
      <Button variant="outline" size="sm" onClick={cancel}>
        <Trans>Exit guide</Trans>
      </Button>
      {resume ? (
        <Button size="sm" onClick={resume}>
          <Trans>Continue</Trans>
        </Button>
      ) : null}
    </div>,
    container,
  );
}

function cutout(target: HTMLElement, x: number, y: number, padding: number): Cutout {
  const { top, left, right, bottom } = target.getBoundingClientRect();
  return {
    top: top - y - padding,
    left: left - x - padding,
    right: right - x + padding,
    bottom: bottom - y + padding,
    radius: (Number.parseFloat(getComputedStyle(target).borderTopLeftRadius) || 0) + padding,
  };
}

function roundedHole({ top, left, right, bottom, radius }: Cutout) {
  const r = Math.min(radius, (right - left) / 2, (bottom - top) / 2);
  return `M ${left + r} ${top} H ${right - r} Q ${right} ${top} ${right} ${top + r}
    V ${bottom - r} Q ${right} ${bottom} ${right - r} ${bottom}
    H ${left + r} Q ${left} ${bottom} ${left} ${bottom - r}
    V ${top + r} Q ${left} ${top} ${left + r} ${top} Z`.replaceAll("\n", " ");
}

function geometryKey(area: Area) {
  return [
    area.top,
    area.left,
    area.right,
    area.bottom,
    area.radius,
    area.composer && roundedHole(area.composer),
  ].join(",");
}

function composerControls(target?: HTMLElement) {
  return [
    target?.querySelector("textarea"),
    target?.querySelector<HTMLElement>('[data-onboarding-target="send"]:not(:disabled)'),
  ];
}

function Spotlight({
  step,
  position,
  total,
  paused,
  onPausedChange,
  advance,
  cancel,
}: {
  step: GuideStep;
  position: number;
  total: number;
  paused: boolean;
  onPausedChange: (paused: boolean) => void;
  advance: (activated: boolean, missing?: boolean) => void;
  cancel: () => void;
}) {
  const { t } = useLingui();
  const descriptionId = useId();
  const [area, setArea] = useState<Area>();
  const [pressed, setPressed] = useState(false);
  const pressedTarget = useRef(false);
  const [writing, setWriting] = useState(
    () =>
      step !== "message" ||
      Boolean(findTarget(targets.message)?.querySelector("textarea")?.value.trim()),
  );
  const targetStep =
    step === "message" && !writing && findTarget(targets.starters) ? "starters" : step;
  const selector = targets[targetStep];
  const exit = useRef<HTMLButtonElement>(null);
  const skip = useRef<HTMLButtonElement>(null);
  const description: Record<GuideStep | "starters", string> = {
    starters: t`Pick a task or write your own so your bot knows what to do first.`,
    message: t`Write a message and attach files your bot should read.`,
    suggest: t`Ask your bot for three things worth doing now.`,
    bot: t`Add a bot when you want someone to handle a different kind of work.`,
    app: t`Connect an app so your bot can work with the tools you already use.`,
    routine: t`Schedule work here when you want your bot to do it regularly.`,
    computer: t`Open your bot’s computer to see what it’s doing.`,
    model: t`Pick which AI model this chat uses.`,
    memory: t`See what your bots remember so you can review or remove it.`,
    approvals: t`Choose which actions your bots check with you about first.`,
    group: t`Start a group chat so several bots can work together.`,
    workspace: t`Find the board or calendar to keep track of work and dates.`,
    credits: t`See your credits or check the power of your bot’s computer.`,
  };

  const measure = useCallback(() => {
    const target = findTarget(selector);
    if (!target) {
      setArea(undefined);
      return;
    }
    const dialog = target.closest<HTMLElement>('[role="dialog"]');
    const frame = dialog?.getBoundingClientRect();
    const originX = frame?.left ?? 0;
    const originY = frame?.top ?? 0;
    const width = frame?.width ?? window.innerWidth;
    const height = frame?.height ?? window.innerHeight;
    const composer = targetStep === "starters" ? findTarget(targets.message) : undefined;
    const next: Area = {
      target,
      dialog,
      width,
      height,
      ...cutout(target, originX, originY, 4),
      composer: composer ? cutout(composer, originX, originY, 0) : undefined,
    };
    if (next.left >= width || next.top >= height || next.right <= 0 || next.bottom <= 0) {
      setArea(undefined);
      return;
    }
    setArea((old) =>
      old?.target === target &&
      old.dialog === dialog &&
      old.width === width &&
      old.height === height &&
      geometryKey(old) === geometryKey(next)
        ? old
        : next,
    );
  }, [selector, targetStep]);

  useLayoutEffect(() => {
    let frame = 0;
    let target: HTMLElement | undefined;
    const resize = typeof ResizeObserver !== "undefined" ? new ResizeObserver(schedule) : null;
    function schedule() {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(update);
    }
    function update() {
      const blocked = isPausedByDialog(selector);
      onPausedChange(blocked);
      if (blocked) {
        resize?.disconnect();
        target = undefined;
        setArea(undefined);
        return;
      }
      const next = findTarget(selector);
      if (next !== target) {
        resize?.disconnect();
        target = next;
        if (target) {
          target.scrollIntoView?.({ block: "nearest", inline: "nearest" });
          resize?.observe(target);
        }
      }
      measure();
    }
    const observer = new MutationObserver((records) => {
      if (
        records.some(
          ({ target }) => !(target instanceof Element && target.closest("[data-guide-layer]")),
        )
      ) {
        schedule();
      }
    });
    observer.observe(document.body, {
      childList: true,
      attributes: true,
      subtree: true,
      attributeFilter: ["hidden", "aria-hidden", "inert", "class", "disabled"],
    });
    update();
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      resize?.disconnect();
    };
  }, [measure, onPausedChange, selector]);

  useEventListener(window, "resize", measure);
  useEventListener(window, "scroll", measure, { capture: true, passive: true });
  useEventListener(document, "transitionend", measure);
  // Lets the pressed control open its own screen first, so the guide sees it and waits.
  useTimeout(() => advance(true), pressed ? 0 : null);
  const target = !paused && area?.target.matches(selector) ? area.target : undefined;
  useTimeout(
    () => {
      if (targetStep === "starters") setWriting(true);
      else advance(false, true);
    },
    // Panels load on first use, which can take a while on a slow connection.
    paused || target ? null : targetStep === "starters" ? 1500 : 4000,
    `${targetStep}:${paused}`,
  );
  useLayoutEffect(() => {
    if (!target) return;
    const focusable =
      targetStep === "starters"
        ? target.querySelector("button")
        : targetStep === "message"
          ? target.querySelector("textarea")
          : target;
    if (!focusable) return;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const describedBy = focusable.getAttribute("aria-describedby");
    focusable.setAttribute(
      "aria-describedby",
      [describedBy, descriptionId].filter(Boolean).join(" "),
    );
    focusable.focus({ preventScroll: true });
    return () => {
      if (describedBy) focusable.setAttribute("aria-describedby", describedBy);
      else focusable.removeAttribute("aria-describedby");
      // Moving focus back would close the menu the person just opened.
      if (!pressedTarget.current && document.activeElement === focusable && previous?.isConnected) {
        previous.focus({ preventScroll: true });
      }
    };
  }, [target, targetStep, descriptionId]);

  useEventListener(
    document,
    "click",
    (event) => {
      if (!(event.target instanceof Element) || !target?.contains(event.target)) return;
      if (targetStep === "starters") {
        if (event.target.closest('[data-onboarding-target="starter"]')) setWriting(true);
      } else if (step !== "message") {
        pressedTarget.current = true;
        setPressed(true);
      }
    },
    true,
  );

  useEventListener(document, "input", (event) => {
    if (
      targetStep === "starters" &&
      event.target instanceof HTMLTextAreaElement &&
      event.target.closest(targets.message) &&
      event.target.value.trim()
    ) {
      setWriting(true);
    }
  });

  useEventListener(
    document,
    "keydown",
    (event) => {
      if (
        (event.key === "Enter" || event.key === " ") &&
        target &&
        target === document.activeElement &&
        step === "group"
      ) {
        event.preventDefault();
        event.stopPropagation();
        target.click();
      }
      if (event.key === "Tab" && target) {
        const controls = [
          ...(targetStep === "starters"
            ? [
                ...target.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"),
                ...composerControls(findTarget(targets.message)),
              ]
            : targetStep === "message"
              ? composerControls(target)
              : [target]),
          skip.current,
          exit.current,
        ].filter((element) => element != null);
        const index =
          document.activeElement instanceof HTMLElement
            ? controls.indexOf(document.activeElement)
            : -1;
        const next =
          index < 0 ? 0 : (index + (event.shiftKey ? -1 : 1) + controls.length) % controls.length;
        event.preventDefault();
        controls[next]?.focus();
      }
    },
    true,
  );

  if (paused || !area || !target) return null;
  const width = Math.min(area.width - 24, 340);
  const left = Math.max(12, Math.min(area.left, area.width - width - 12));
  const roomAbove = area.top - 20;
  const roomBelow = (area.composer?.top ?? area.height) - area.bottom - 20;
  const below = roomBelow >= 155 || roomBelow >= roomAbove;
  const outline = `M 0 0 H ${area.width} V ${area.height} H 0 Z`;
  const composerHole = area.composer ? roundedHole(area.composer) : "";
  return createPortal(
    <div
      data-guide-layer=""
      className={`pointer-events-none inset-0 z-[1000] ${area.dialog ? "absolute" : "fixed"}`}
    >
      <div
        aria-hidden="true"
        className="pointer-events-auto absolute inset-0 bg-overlay"
        style={{ clipPath: `path(evenodd, "${outline} ${roundedHole(area)} ${composerHole}")` }}
      />
      <div
        aria-hidden="true"
        className="absolute ring-[3px] ring-primary"
        style={{
          top: area.top,
          left: area.left,
          width: area.right - area.left,
          height: area.bottom - area.top,
          borderRadius: area.radius,
        }}
      />
      <div
        className="pointer-events-auto absolute rounded-xl border bg-popover p-3 text-popover-foreground shadow-lg"
        data-testid="onboarding-guide"
        data-step={targetStep}
        style={{
          width,
          left,
          ...(below ? { top: area.bottom + 10 } : { bottom: area.height - area.top + 10 }),
          maxHeight: Math.max(1, below ? roomBelow : roomAbove),
          overflowY: "auto",
        }}
      >
        <div id={descriptionId} role="status">
          {total > 1 ? (
            <p className="text-label text-muted-foreground">
              <Trans>
                Step {position} of {total}
              </Trans>
            </p>
          ) : null}
          <p className="text-body">{description[targetStep]}</p>
        </div>
        <div className="mt-2 flex justify-end gap-2">
          <Button
            ref={skip}
            variant="ghost"
            size="sm"
            onClick={() => (targetStep === "starters" ? setWriting(true) : advance(false))}
          >
            <Trans>Skip</Trans>
          </Button>
          <Button ref={exit} variant="outline" size="sm" onClick={cancel}>
            <Trans>Exit guide</Trans>
          </Button>
        </div>
      </div>
    </div>,
    area.dialog ?? document.body,
  );
}

export function GuidedOnboarding({
  queries,
  me,
  level,
  singleStep,
  sentMessage,
  canUseComputer,
  computerSeen: _computerSeen,
  isBusy,
  prepare,
  closeSettings,
  cancel,
  finish,
}: {
  queries: SpaceQueries;
  me: Me;
  level: GuideLevel;
  singleStep?: "app" | "routine" | "bot";
  sentMessage: boolean;
  canUseComputer: boolean;
  computerSeen: boolean;
  isBusy: (after: GuideStep) => boolean;
  prepare: (step: GuideStep, previous: GuideStep | undefined) => void;
  closeSettings: () => void;
  cancel: () => void;
  finish: () => void;
}) {
  const billing = useBilling().status;
  const place = useAppPlace();
  const policy = useSpacePolicy(me.spaceId);
  const limits = policy.limits;
  const progress = useQuery(
    queries.onboarding.checklist.queryOptions({ input: { includeProgress: true } }),
  );
  const [index, setIndex] = useState(0);
  const [completed, setCompleted] = useState(0);
  const [waitingAfter, setWaitingAfter] = useState<GuideStep>();
  // A pressed control can take a moment to open its menu or screen.
  const [opening, setOpening] = useState(false);
  useTimeout(() => setOpening(false), opening ? 600 : null, waitingAfter);
  const [paused, setPaused] = useState(false);
  const prepared = useRef<GuideStep | undefined>(undefined);
  const interrupted = useRef(false);
  const done = (id: OnboardingChecklistStepId) =>
    progress.data?.steps.some((step) => step.id === id && step.completed);
  const guideSteps: readonly GuideStep[] = singleStep
    ? [singleStep]
    : level === "basic"
      ? basicSteps
      : advancedSteps;
  const cloudCredits =
    (place?.inCloud || !place?.portal) &&
    me.billingEnabled &&
    (billing?.state === "trialing" || billing?.state === "active");
  const available: Record<GuideStep, boolean> = {
    message: !me.needsModel && !sentMessage && !done("first_message"),
    suggest: !me.needsModel,
    bot: !limits.botsLocked && !done("second_bot"),
    app: !policy.appsLocked && !done("connect_app"),
    routine: !done("create_routine"),
    computer: canUseComputer,
    model: !limits.model && !me.needsModel,
    memory: true,
    approvals: true,
    group: true,
    workspace: Boolean(me.labsAvailable?.some((lab) => lab === "board" || lab === "calendar")),
    credits: Boolean(cloudCredits || canUseComputer),
  };
  const finishedMessage = !available.message && prepared.current === "message" && index === 0;
  const remaining = guideSteps.slice(index).filter((step) => available[step]);
  const [step] = remaining;
  const loading = (level === "basic" && progress.isPending) || policy.isPending;
  const dialogStep = step ?? prepared.current;
  const activeSelector = dialogStep ? targets[dialogStep] : undefined;
  useLayoutEffect(() => {
    const sync = () => setPaused(isPausedByDialog(activeSelector));
    const observer = new MutationObserver((records) => {
      if (
        records.some(
          ({ target }) => !(target instanceof Element && target.closest("[data-guide-layer]")),
        )
      ) {
        sync();
      }
    });
    observer.observe(document.body, {
      childList: true,
      attributes: true,
      subtree: true,
      attributeFilter: ["hidden", "aria-hidden", "inert", "class", "disabled"],
    });
    sync();
    return () => observer.disconnect();
  }, [activeSelector]);
  useEventListener(
    document,
    "keydown",
    (event) => {
      if (event.key !== "Escape" || paused) return;
      event.preventDefault();
      event.stopPropagation();
      cancel();
    },
    true,
  );
  const looking = waitingAfter !== undefined && isBusy(waitingAfter);
  const waiting = looking || (waitingAfter !== undefined && opening);
  const setup = useEffectEvent((current: GuideStep) => {
    const previous = prepared.current;
    prepared.current = current;
    prepare(current, previous);
  });
  const complete = useEffectEvent(finish);

  useEffect(() => {
    if (loading) return;
    if (waiting) {
      interrupted.current = true;
      return;
    }
    if (waitingAfter !== undefined) {
      // Forget what was open, or a later step that opens the same screen would wait for it again.
      setWaitingAfter(undefined);
      return;
    }
    if (paused && isPausedByDialog(prepared.current && targets[prepared.current])) return;
    if (finishedMessage) {
      setCompleted((current) => current + 1);
      setIndex(1);
    } else if (!step) complete();
    else if (step !== prepared.current || interrupted.current) {
      // Closing the user's own screen can also close the one this step was about to show.
      interrupted.current = false;
      setup(step);
    }
  }, [finishedMessage, loading, paused, step, waiting, waitingAfter]);

  if (looking) {
    return (
      <WaitingButtons
        cancel={cancel}
        resume={isGuideSettingsStep(waitingAfter) ? closeSettings : undefined}
      />
    );
  }
  if (waitingAfter !== undefined) return null;
  if (loading || finishedMessage || !step) return null;
  return (
    <Spotlight
      key={step}
      step={step}
      position={completed + 1}
      total={completed + remaining.length}
      paused={paused}
      onPausedChange={setPaused}
      cancel={cancel}
      advance={(activated, missing) => {
        setWaitingAfter(activated ? step : undefined);
        setOpening(activated);
        if (!missing) setCompleted(completed + 1);
        setIndex(guideSteps.indexOf(step) + 1);
      }}
    />
  );
}
