import { Trans, useLingui } from "@lingui/react/macro";
import type { Bot } from "@rakazo/contracts";
import { BotAvatar, Button, SectionHeading } from "@rakazo/ui-web";
import type { ReactNode } from "react";
import { useEffect, useEffectEvent, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useEventListener } from "../../../lib/use-event-listener";
import { placeBubble } from "./place-bubble";
import { useFollow } from "./use-follow";
import "./tour.css";

export type TourStep = {
  id: string;
  title: string;
  /** What it is for, in a sentence or two. */
  about: string;
  /** Something of theirs it could do, so that it means something. */
  example?: string;
  /** Makes the page ready for this step. */
  begin?: () => void;
  /** What the step is about, once it is open. */
  find: () => HTMLElement | null | undefined;
  /** The buttons the person presses to get there, in order. */
  way?: () => (HTMLElement | null | undefined)[];
  /** What to do on the way, where pressing the button is not all of it. */
  press?: string;
  /** Opens it for them, where no button on the way can be found. */
  show?: () => void;
  /** What it is about can be used now, not only looked at. */
  usable?: boolean;
  /** Done by the person, so the walk goes on by itself. */
  passed?: boolean;
};

const PAD = 6;
const FOCUSABLE =
  'button:not(:disabled),textarea:not(:disabled),input:not(:disabled),a[href],[tabindex="0"]';

/** A button's own name, as the person sees or hears it. */
const nameOf = (el: HTMLElement | null) =>
  (el?.getAttribute("aria-label") ?? el?.textContent ?? "")
    .trim()
    .replace(/\s+/g, " ")
    .slice(0, 40);

/**
 * The person's own bot walks them from button to button. They press each one themselves, so they
 * know where it is afterwards; meanwhile nothing else can be pressed. A step or the whole walk can
 * be skipped at any time.
 */
export function Tour({
  steps,
  guide,
  end,
  from = 0,
  onStep,
  onSeen,
  onEnd,
  onClose,
}: {
  steps: TourStep[];
  guide: Pick<Bot, "id" | "color" | "avatarSet"> | undefined;
  /** What the guide says and offers after the last step. */
  end: { title: string; about: string; actions?: ReactNode };
  /** The step to begin with, for a walk that was cut short. */
  from?: number;
  onStep?: (id: string) => void;
  onSeen?: (id: string) => void;
  /** The last step is behind them; what it opened can go. */
  onEnd?: () => void;
  onClose: () => void;
}) {
  const headingId = useId();
  const { t } = useLingui();
  const [at, setAt] = useState(from);
  const step = steps[at];
  const layer = useRef<HTMLDivElement>(null);
  const bubble = useRef<HTMLElement>(null);
  const next = useRef<HTMLButtonElement>(null);
  const [spot, setSpot] = useState({ left: 12, top: 12, moved: false });
  const pointed = useRef<HTMLElement | null>(null);

  const { stand, rect, el, arrived } = useFollow(
    at,
    () => step?.find(),
    () => step?.way?.() ?? [],
    {
      begin: () => {
        if (!step) return onEnd?.();
        onStep?.(step.id);
        step.begin?.();
      },
      onArrive: () => step && onSeen?.(step.id),
      onLost: () => step?.show?.(),
    },
  );
  const passed = step?.passed === true;
  const pass = useEffectEvent(() => setAt(at + 1));
  useEffect(() => {
    if (passed) pass();
  }, [passed]);
  /** On the way there the ringed button has to be pressed; once there, it is explained. */
  const underway = Boolean(step?.way) && !arrived;
  const pressable = rect && (underway || step?.usable) ? el : null;

  // The top layer keeps it over dialogs, and lets it stand inside one without being clipped.
  useLayoutEffect(() => {
    if (stand) layer.current?.showPopover?.();
  }, [stand]);
  useLayoutEffect(() => {
    const size = bubble.current;
    if (!size) return;
    const place = placeBubble(
      rect?.title ? null : rect,
      { width: size.offsetWidth, height: size.offsetHeight },
      { width: window.innerWidth, height: window.innerHeight },
    );
    // It walks from one button to the next, but never lags behind one that grows or scrolls:
    // on a phone it would stand on what the person has to press.
    setSpot({ ...place, moved: pointed.current !== el });
    pointed.current = el;
  }, [rect, stand, at, el]);
  // A place that opens takes the focus first; the guide then takes it back for the keyboard.
  const placed = Boolean(rect) || !step;
  useEffect(() => {
    if (!placed) return;
    const own = underway
      ? el?.matches(FOCUSABLE)
        ? el
        : el?.querySelector<HTMLElement>(FOCUSABLE)
      : next.current;
    own?.focus({ preventScroll: true });
  }, [at, placed, stand, underway, el]);
  // The page behind is out of reach for the mouse, and so for the Tab key.
  useEventListener(
    step ? document : null,
    "keydown",
    (event) => {
      if (event.key !== "Tab") return;
      const within = (root: HTMLElement | null) =>
        root
          ? [root, ...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((each) =>
              each.matches(FOCUSABLE),
            )
          : [];
      const reach = [...within(pressable), ...within(bubble.current)];
      if (!reach.length) return;
      event.preventDefault();
      event.stopPropagation();
      const now = reach.indexOf(document.activeElement as HTMLElement);
      const to = (now + (event.shiftKey ? -1 : 1) + reach.length) % reach.length;
      reach[now < 0 ? 0 : to]!.focus();
    },
    true,
  );

  const last = at === steps.length - 1;
  const name = nameOf(el);
  const hole = rect && {
    left: rect.left - PAD,
    top: rect.top - PAD,
    right: rect.right + PAD,
    bottom: rect.bottom + PAD,
  };
  const shade = "pointer-events-auto absolute";
  return createPortal(
    <div
      ref={layer}
      popover="manual"
      className="pointer-events-none fixed inset-0 m-0 size-full max-h-none max-w-none overflow-visible border-0 bg-transparent p-0"
    >
      {step && hole ? (
        <div aria-hidden data-tour-shade="">
          <div
            className={shade}
            style={{ left: 0, right: 0, top: 0, height: Math.max(0, hole.top) }}
          />
          <div className={shade} style={{ left: 0, right: 0, top: hole.bottom, bottom: 0 }} />
          <div
            className={shade}
            style={{
              left: 0,
              width: Math.max(0, hole.left),
              top: hole.top,
              height: hole.bottom - hole.top,
            }}
          />
          <div
            className={shade}
            style={{ left: hole.right, right: 0, top: hole.top, height: hole.bottom - hole.top }}
          />
          {pressable ? null : (
            <div
              className="pointer-events-auto absolute"
              style={{
                left: hole.left,
                top: hole.top,
                width: hole.right - hole.left,
                height: hole.bottom - hole.top,
              }}
            />
          )}
        </div>
      ) : step ? (
        <div aria-hidden data-tour-shade="" className={`${shade} inset-0 bg-overlay`} />
      ) : null}
      {rect ? (
        <div
          aria-hidden
          data-tour-ring={step?.id}
          className="absolute rounded-xl shadow-[0_0_0_200vmax_var(--overlay)] outline-2 outline-primary outline-solid"
          style={{
            left: rect.left - PAD,
            top: rect.top - PAD,
            width: rect.right - rect.left + 2 * PAD,
            height: rect.bottom - rect.top + 2 * PAD,
          }}
        />
      ) : null}
      <section
        ref={bubble}
        role="dialog"
        data-tour={step?.id ?? "end"}
        aria-labelledby={headingId}
        className={`${spot.moved ? "tour-move " : ""}pointer-events-auto absolute flex w-[min(22rem,calc(100vw-1.5rem))] items-end gap-2 text-popover-foreground`}
        style={{ left: spot.left, top: spot.top }}
      >
        <span key={at} className="tour-hop shrink-0" aria-hidden>
          <BotAvatar
            identity={guide?.id ?? "guide"}
            color={guide?.color ?? ""}
            avatarSet={guide?.avatarSet}
            size={52}
          />
        </span>
        <div className="min-w-0 flex-1 space-y-2 rounded-2xl rounded-es-sm border border-border bg-popover p-3.5 shadow-lg">
          <SectionHeading as="h2" id={headingId}>
            {step?.title ?? end.title}
          </SectionHeading>
          <p className="text-body-sm">
            {!step
              ? end.about
              : underway
                ? (step.press ?? (name ? t`Press “${name}”.` : t`Press the ringed button.`))
                : step.about}
          </p>
          {step?.example && !underway ? (
            <p className="text-body-sm text-muted-foreground">{step.example}</p>
          ) : null}
          <div className="flex flex-wrap items-center justify-end gap-1.5 pt-1">
            {step ? (
              <>
                <span className="me-auto text-label text-muted-foreground tabular-nums">
                  {at + 1}/{steps.length}
                </span>
                <Button size="sm" variant="ghost" onClick={onClose}>
                  <Trans>Skip all</Trans>
                </Button>
                {underway ? (
                  <Button size="sm" variant="ghost" onClick={() => setAt(at + 1)}>
                    <Trans>Skip this step</Trans>
                  </Button>
                ) : (
                  <Button ref={next} size="sm" onClick={() => setAt(at + 1)}>
                    {last ? <Trans>Done</Trans> : <Trans>Next</Trans>}
                  </Button>
                )}
              </>
            ) : (
              <>
                {end.actions}
                <Button ref={next} size="sm" variant="secondary" onClick={onClose}>
                  <Trans>Close</Trans>
                </Button>
              </>
            )}
          </div>
        </div>
      </section>
    </div>,
    stand,
  );
}
