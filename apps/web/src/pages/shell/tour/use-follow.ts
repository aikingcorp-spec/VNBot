import { useNow } from "@rakazo/chat-ui/hooks";
import { useEffect, useEffectEvent, useRef, useState } from "react";

export type Followed = {
  left: number;
  top: number;
  right: number;
  bottom: number;
  /** A page's title: what matters is under it, so the guide keeps clear of that. */
  title: boolean;
};

const LOOK_EVERY_MS = 150;

export const visible = (el: HTMLElement | null | undefined) =>
  el?.getClientRects().length && !el.closest('[inert],[aria-hidden="true"],[hidden]') ? el : null;

/** An open dialog makes the page behind it inert, so the guide has to stand inside it. */
function standIn(target: HTMLElement | null): HTMLElement {
  const dialogs = '[role="dialog"]:not([data-tour])';
  const own = target?.closest<HTMLElement>(dialogs);
  if (own) return own;
  const open = [...document.querySelectorAll<HTMLElement>(dialogs)];
  return (
    open.findLast((el) => visible(el) && !el.hasAttribute("data-ending-style")) ?? document.body
  );
}

/** Long enough for a place to open; after that the button is not coming by itself. */
const LOST_MS = 3_000;
/** A pressed button may leave before its place has loaded; an earlier one is not next until then. */
const LOADING_MS = 1_500;

/**
 * Where step `at` is on screen: what it is about once that is open, else the next button on the
 * way there. It is followed while the page opens, scrolls or resizes, with the element the guide
 * can stand in beside it. `begin` runs once a step, `onArrive` once what it is about is there, and
 * `onLost` when nothing of it can be found.
 */
export function useFollow(
  at: number,
  find: () => HTMLElement | null | undefined,
  way: () => (HTMLElement | null | undefined)[],
  { begin, onArrive, onLost }: { begin: () => void; onArrive: () => void; onLost: () => void },
) {
  const [on, setOn] = useState<{ el: HTMLElement; arrived: boolean } | null>(null);
  const [stand, setStand] = useState<HTMLElement>(() => document.body);
  const [rect, setRect] = useState<Followed | null>(null);
  const start = useEffectEvent(begin);
  const arrive = useEffectEvent(onArrive);
  const lose = useEffectEvent(onLost);
  const known = useRef<HTMLElement | null>(null);
  const missing = useRef(0);
  const reached = useRef(-1);
  const target = useEffectEvent(() => {
    // A press on the way out of a dialog would be lost on it.
    if (document.querySelector("[data-ending-style]")) return null;
    const there = visible(find());
    if (there) return { el: there, arrived: true, step: Number.POSITIVE_INFINITY };
    const buttons = way();
    const step = buttons.findLastIndex((el) => visible(el));
    if (step < 0 || (step < reached.current && Date.now() - missing.current < LOADING_MS))
      return null;
    return { el: buttons[step]!, arrived: false, step };
  });
  useEffect(() => {
    known.current = null;
    reached.current = -1;
    missing.current = Date.now();
    start();
  }, [at]);
  const look = useEffectEvent(() => {
    const next = target();
    const el = next?.el ?? null;
    if (next && el !== known.current) {
      next.el.scrollIntoView?.({ block: "center", inline: "nearest" });
      if (next.arrived) arrive();
    }
    if (next) {
      missing.current = Date.now();
      reached.current = next.step;
    } else if (Date.now() - missing.current > LOST_MS) {
      missing.current = Number.POSITIVE_INFINITY;
      lose();
    }
    known.current = el;
    setOn((was) => (was?.el === next?.el && was?.arrived === next?.arrived ? was : (next ?? null)));
    setStand(standIn(el));
    const box = el?.getBoundingClientRect();
    setRect((was) => {
      if (!box) return null;
      const { left, top, right, bottom } = box;
      if (was?.left === left && was.top === top && was.right === right && was.bottom === bottom)
        return was;
      return { left, top, right, bottom, title: el!.matches('[data-slot="dialog-title"]') };
    });
  });
  // Nothing tells when a place has opened, scrolled or moved, so it is looked for again.
  const now = useNow(LOOK_EVERY_MS);
  useEffect(() => look(), [at, now]);
  return { stand, rect, el: on?.el ?? null, arrived: on?.arrived === true };
}
