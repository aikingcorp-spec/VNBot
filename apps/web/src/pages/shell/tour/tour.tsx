import { Trans } from "@lingui/react/macro";
import type { Bot } from "@rakazo/contracts";
import { BotAvatar, Button } from "@rakazo/ui-web";
import type { ReactNode } from "react";
import { useEffect, useEffectEvent, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { placeBubble } from "./place-bubble";
import "./tour.css";

export type TourStep = {
  id: string;
  title: string;
  /** What it is for, in a sentence or two. */
  about: string;
  /** Something of theirs it could do, so that it means something. */
  example?: string;
  /** Goes to where the button is. */
  show: () => void;
  find: () => HTMLElement | null | undefined;
};

type Rect = { left: number; top: number; right: number; bottom: number };
const LOOK_EVERY_MS = 150;

const visible = (el: HTMLElement | null | undefined) =>
  el?.getClientRects().length && !el.closest('[inert],[aria-hidden="true"],[hidden]') ? el : null;

/** An open dialog makes the page behind it inert, so the guide has to stand inside it. */
function standIn(target: HTMLElement | null): HTMLElement {
  const own = target?.closest<HTMLElement>('[role="dialog"]:not([data-tour])');
  if (own) return own;
  const open = [...document.querySelectorAll<HTMLElement>('[role="dialog"]:not([data-tour])')];
  return (
    open.findLast((el) => visible(el) && !el.hasAttribute("data-ending-style")) ?? document.body
  );
}

/**
 * The person's own bot walks them from button to button: it opens each place, rings what it talks
 * about and says what it is for. Everything stays usable, and it can be sent away at any step.
 */
export function Tour({
  steps,
  guide,
  end,
  onSeen,
  onEnd,
  onClose,
}: {
  steps: TourStep[];
  guide: Pick<Bot, "id" | "color" | "avatarSet"> | undefined;
  /** What the guide says and offers after the last step. */
  end: { title: string; about: string; actions?: ReactNode };
  onSeen?: (id: string) => void;
  /** The last step is behind them; what it opened can go. */
  onEnd?: () => void;
  onClose: () => void;
}) {
  const headingId = useId();
  const [at, setAt] = useState(0);
  const step = steps[at];
  const [stand, setStand] = useState<HTMLElement>(() => document.body);
  const [rect, setRect] = useState<Rect | null>(null);
  const layer = useRef<HTMLDivElement>(null);
  const bubble = useRef<HTMLElement>(null);
  const next = useRef<HTMLButtonElement>(null);
  const [spot, setSpot] = useState({ left: 12, top: 12 });

  const begin = useEffectEvent(() => (step ? step.show() : onEnd?.()));
  const seen = useEffectEvent((id: string) => onSeen?.(id));
  const find = useEffectEvent(() => visible(step?.find()));
  useEffect(() => {
    let found: HTMLElement | null = null;
    begin();
    const look = () => {
      const target = find();
      if (target && target !== found) {
        target.scrollIntoView?.({ block: "center", inline: "nearest" });
        seen(steps[at]!.id);
      }
      found = target;
      setStand(standIn(target));
      const now = target?.getBoundingClientRect();
      setRect((was) =>
        was?.left === now?.left &&
        was?.top === now?.top &&
        was?.right === now?.right &&
        was?.bottom === now?.bottom
          ? was
          : now
            ? { left: now.left, top: now.top, right: now.right, bottom: now.bottom }
            : null,
      );
    };
    look();
    const timer = window.setInterval(look, LOOK_EVERY_MS);
    window.addEventListener("resize", look);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("resize", look);
    };
  }, [at]);

  // The top layer keeps it over dialogs, and lets it stand inside one without being clipped.
  useLayoutEffect(() => {
    if (stand) layer.current?.showPopover?.();
  }, [stand]);
  useLayoutEffect(() => {
    const size = bubble.current;
    if (!size) return;
    setSpot(
      placeBubble(
        rect,
        { width: size.offsetWidth, height: size.offsetHeight },
        { width: window.innerWidth, height: window.innerHeight },
      ),
    );
  }, [rect, stand, at]);
  // A place that opens takes the focus first; the guide then takes it back for the keyboard.
  const placed = Boolean(rect) || !step;
  useEffect(() => {
    if (placed) next.current?.focus({ preventScroll: true });
  }, [at, placed, stand]);

  const last = at === steps.length - 1;
  return createPortal(
    <div
      ref={layer}
      popover="manual"
      className="pointer-events-none fixed inset-0 m-0 size-full max-h-none max-w-none overflow-visible border-0 bg-transparent p-0"
    >
      {rect ? (
        <div
          aria-hidden
          data-tour-ring={step?.id}
          className="absolute rounded-xl outline-2 outline-offset-4 outline-primary outline-solid"
          style={{
            left: rect.left,
            top: rect.top,
            width: rect.right - rect.left,
            height: rect.bottom - rect.top,
          }}
        />
      ) : null}
      <section
        ref={bubble}
        role="dialog"
        data-tour={step?.id ?? "end"}
        aria-labelledby={headingId}
        className="tour-move pointer-events-auto absolute flex w-[min(22rem,calc(100vw-1.5rem))] items-end gap-2 text-popover-foreground"
        style={spot}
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
          <h2 id={headingId} className="text-body font-medium">
            {step?.title ?? end.title}
          </h2>
          <p className="text-body-sm">{step?.about ?? end.about}</p>
          {step?.example ? (
            <p className="text-body-sm text-muted-foreground">{step.example}</p>
          ) : null}
          <div className="flex flex-wrap items-center justify-end gap-1.5 pt-1">
            {step ? (
              <>
                <span className="me-auto text-label text-muted-foreground tabular-nums">
                  {at + 1}/{steps.length}
                </span>
                {at ? (
                  <Button size="sm" variant="ghost" onClick={() => setAt(at - 1)}>
                    <Trans>Back</Trans>
                  </Button>
                ) : null}
                <Button size="sm" variant="ghost" onClick={onClose}>
                  <Trans>Maybe later</Trans>
                </Button>
                <Button ref={next} size="sm" onClick={() => setAt(at + 1)}>
                  {last ? <Trans>Done</Trans> : <Trans>Next</Trans>}
                </Button>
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
