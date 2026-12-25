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
import { useMemberLimits } from "../../lib/spaces/space-policy";
import { useEventListener } from "../../lib/use-event-listener";

const guideSteps = ["message", "model", "app", "routine", "computer", "credits"] as const;
export type GuideStep = (typeof guideSteps)[number];

const targets: Record<GuideStep, string> = {
  message: '[data-testid="composer-bar"]',
  model: '[data-testid="model-role-default"] button',
  app: '[data-onboarding-target="app"]',
  routine: '[data-testid="routine-create-button"]',
  computer: '[data-testid="computer-preview-open"]',
  credits: '[data-testid="settings-nav-billing"]',
};

type Area = {
  target: HTMLElement;
  dialog: HTMLElement | null;
  top: number;
  left: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
};

function findTarget(selector: string) {
  return Array.from(document.querySelectorAll<HTMLElement>(selector)).find((element) => {
    if (element.closest('[hidden], [inert], [aria-hidden="true"]')) return false;
    if (element.matches(":disabled, [aria-disabled=true]")) return false;
    return (
      element.getClientRects().length > 0 && getComputedStyle(element).visibility === "visible"
    );
  });
}

function Spotlight({
  step,
  advance,
  cancel,
}: {
  step: GuideStep;
  advance: (activated: boolean) => void;
  cancel: () => void;
}) {
  const { t } = useLingui();
  const descriptionId = useId();
  const [area, setArea] = useState<Area>();
  const exit = useRef<HTMLButtonElement>(null);
  const skip = useRef<HTMLButtonElement>(null);
  const description: Record<GuideStep, string> = {
    message: t`Type a message for your bot, then press Send.`,
    model: t`Open the list to connect an AI account.`,
    app: t`Open the app catalog to connect an app your bot can use.`,
    routine: t`Create a routine for work you do regularly.`,
    computer: t`Open the computer to see where your bot works.`,
    credits: t`Open Billing to see your credits.`,
  };

  const measure = useCallback(() => {
    const target = findTarget(targets[step]);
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
    const { top, left, right, bottom } = target.getBoundingClientRect();
    const next = {
      target,
      dialog,
      width,
      height,
      top: Math.max(0, top - originY - 4),
      left: Math.max(0, left - originX - 4),
      right: Math.min(width, right - originX + 4),
      bottom: Math.min(height, bottom - originY + 4),
    };
    if (next.left >= next.right || next.top >= next.bottom) {
      setArea(undefined);
      return;
    }
    setArea((old) =>
      old?.target === target &&
      old.dialog === dialog &&
      old.height === height &&
      old.width === width &&
      old.top === next.top &&
      old.left === next.left &&
      old.right === next.right &&
      old.bottom === next.bottom
        ? old
        : next,
    );
  }, [step]);

  useLayoutEffect(() => {
    let frame = 0;
    let target: HTMLElement | undefined;
    const resize = typeof ResizeObserver !== "undefined" ? new ResizeObserver(schedule) : null;
    function schedule() {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(update);
    }
    function update() {
      const next = findTarget(targets[step]);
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
  }, [measure, step]);

  useEventListener(window, "resize", measure);
  useEventListener(window, "scroll", measure, { capture: true, passive: true });
  useEventListener(document, "transitionend", measure);
  useTimeout(() => advance(false), area ? null : 1500);

  const target = area?.target;
  useLayoutEffect(() => {
    if (!target) return;
    const focusable = step === "message" ? target.querySelector("textarea") : target;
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
      if (document.activeElement === focusable && previous?.isConnected) {
        previous.focus({ preventScroll: true });
      }
    };
  }, [target, step, descriptionId]);

  useEventListener(
    document,
    "click",
    (event) => {
      if (step !== "message" && target?.contains(event.target as Node)) advance(true);
    },
    true,
  );

  useEventListener(
    document,
    "keydown",
    (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        cancel();
      } else if (event.key === "Tab" && target) {
        const controls = [
          ...(step === "message"
            ? [
                target.querySelector<HTMLElement>("textarea"),
                target.querySelector<HTMLElement>('[data-onboarding-target="send"]:not(:disabled)'),
              ]
            : [target]),
          skip.current,
          exit.current,
        ].filter((element) => element !== null);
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

  if (!area) return null;
  const width = Math.min(area.width - 24, 340);
  const left = Math.max(12, Math.min(area.left, area.width - width - 12));
  const below = area.bottom < area.height - 155;
  return createPortal(
    <div
      data-guide-layer=""
      className={`pointer-events-none inset-0 z-[1000] ${area.dialog ? "absolute" : "fixed"}`}
    >
      <div
        aria-hidden="true"
        className="absolute rounded-xl ring-2 ring-primary ring-offset-2 ring-offset-background"
        style={{
          top: area.top,
          left: area.left,
          width: area.right - area.left,
          height: area.bottom - area.top,
        }}
      />
      <div
        aria-hidden="true"
        className="pointer-events-auto absolute inset-0 bg-overlay"
        style={{
          clipPath: `polygon(0 0, 0 100%, ${area.left}px 100%, ${area.left}px ${area.top}px, ${area.right}px ${area.top}px, ${area.right}px ${area.bottom}px, ${area.left}px ${area.bottom}px, ${area.left}px 100%, 100% 100%, 100% 0)`,
        }}
      />
      <div
        className="pointer-events-auto absolute rounded-xl border bg-popover p-3 text-popover-foreground shadow-lg"
        data-testid="onboarding-guide"
        style={{
          width,
          left,
          ...(below ? { top: area.bottom + 10 } : { bottom: area.height - area.top + 10 }),
        }}
      >
        <p id={descriptionId} role="status" className="text-body">
          {description[step]}
        </p>
        <div className="mt-2 flex justify-end gap-2">
          <Button ref={skip} variant="ghost" size="sm" onClick={() => advance(false)}>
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
  sentMessage,
  canUseComputer,
  isBusy,
  prepare,
  cancel,
}: {
  queries: SpaceQueries;
  me: Me;
  sentMessage: boolean;
  canUseComputer: boolean;
  isBusy: (after: GuideStep) => boolean;
  prepare: (step: GuideStep, previous: GuideStep | undefined) => void;
  cancel: () => void;
}) {
  const billing = useBilling().status;
  const place = useAppPlace();
  const limits = useMemberLimits(me.spaceId);
  const progress = useQuery(
    queries.onboarding.checklist.queryOptions({ input: { includeProgress: true } }),
  );
  const models = useQuery(queries.models.credentials.queryOptions());
  const [index, setIndex] = useState(0);
  const [waitingAfter, setWaitingAfter] = useState<GuideStep>();
  const prepared = useRef<GuideStep | undefined>(undefined);
  const done = (id: OnboardingChecklistStepId) =>
    progress.data?.steps.some((step) => step.id === id && step.completed);
  const available: Record<GuideStep, boolean> = {
    message: !sentMessage && !done("first_message"),
    model:
      !limits.model && models.isSuccess && !models.data.some((entry) => !entry.reconnectRequired),
    app: !done("connect_app"),
    routine: !done("create_routine"),
    computer: canUseComputer,
    credits: Boolean(
      (place?.inCloud || !place?.portal) &&
        me.billingEnabled &&
        (billing?.state === "trialing" || billing?.state === "active"),
    ),
  };
  const nextIndex = guideSteps.findIndex((step, position) => position >= index && available[step]);
  const step = guideSteps[nextIndex];
  const loading = progress.isPending || models.isPending;
  const waiting = waitingAfter !== undefined && isBusy(waitingAfter);
  const setup = useEffectEvent((current: GuideStep) => {
    const previous = prepared.current;
    prepared.current = current;
    prepare(current, previous);
  });
  const finish = useEffectEvent(cancel);

  useEffect(() => {
    if (loading || waiting) return;
    if (!step) finish();
    else if (step !== prepared.current) setup(step);
  }, [loading, step, waiting]);

  if (waiting)
    return createPortal(
      <Button
        variant="outline"
        size="sm"
        className="fixed bottom-4 end-4 z-[1000]"
        onClick={cancel}
      >
        <Trans>Exit guide</Trans>
      </Button>,
      document.body,
    );
  if (loading || !step) return null;
  return (
    <Spotlight
      key={step}
      step={step}
      cancel={cancel}
      advance={(activated) => {
        setWaitingAfter(activated ? step : undefined);
        setIndex(nextIndex + 1);
      }}
    />
  );
}
