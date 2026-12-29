import { Trans } from "@lingui/react/macro";
import type { Bot } from "@rakazo/contracts";
import { BotAvatar, Button, SectionHeading } from "@rakazo/ui-web";
import type { ReactNode } from "react";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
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
  /** Goes to where the button is. */
  show: () => void;
  find: () => HTMLElement | null | undefined;
};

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
  const layer = useRef<HTMLDivElement>(null);
  const bubble = useRef<HTMLElement>(null);
  const next = useRef<HTMLButtonElement>(null);
  const [spot, setSpot] = useState({ left: 12, top: 12 });

  const { stand, rect } = useFollow(at, () => step?.find(), {
    begin: () => (step ? step.show() : onEnd?.()),
    onFound: () => step && onSeen?.(step.id),
  });

  // The top layer keeps it over dialogs, and lets it stand inside one without being clipped.
  useLayoutEffect(() => {
    if (stand) layer.current?.showPopover?.();
  }, [stand]);
  useLayoutEffect(() => {
    const size = bubble.current;
    if (!size) return;
    setSpot(
      placeBubble(
        rect?.title ? null : rect,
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
          <SectionHeading as="h2" id={headingId}>
            {step?.title ?? end.title}
          </SectionHeading>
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
