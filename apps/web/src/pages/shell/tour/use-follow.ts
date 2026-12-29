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

const visible = (el: HTMLElement | null | undefined) =>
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

/**
 * Where the button of step `at` is on screen, followed while its page opens, scrolls or resizes,
 * and the element the guide can stand in beside it. `begin` runs once a step, `onFound` once its
 * button is there.
 */
export function useFollow(
  at: number,
  find: () => HTMLElement | null | undefined,
  { begin, onFound }: { begin: () => void; onFound: () => void },
) {
  const [stand, setStand] = useState<HTMLElement>(() => document.body);
  const [rect, setRect] = useState<Followed | null>(null);
  const start = useEffectEvent(begin);
  const found = useEffectEvent(onFound);
  const target = useEffectEvent(() => visible(find()));
  const known = useRef<HTMLElement | null>(null);
  useEffect(() => {
    known.current = null;
    start();
  }, [at]);
  const look = useEffectEvent(() => {
    const el = target();
    if (el && el !== known.current) {
      el.scrollIntoView?.({ block: "center", inline: "nearest" });
      found();
    }
    known.current = el;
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
  return { stand, rect };
}
