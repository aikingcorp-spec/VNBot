type Box = { left: number; top: number; right: number; bottom: number };
type Size = { width: number; height: number };

const GAP = 14;
const EDGE = 12;

/**
 * Where the guide stands to explain `target` without covering it: under it, over it, beside it,
 * or, where nothing is left, in the corner furthest from it. Without a target it waits at the
 * bottom.
 */
export function placeBubble(target: Box | null, bubble: Size, screen: Size) {
  const inside = (value: number, size: number, limit: number) =>
    Math.max(EDGE, Math.min(value, limit - size - EDGE));
  const bottom = screen.height - bubble.height - EDGE;
  if (!target)
    return {
      left: inside((screen.width - bubble.width) / 2, bubble.width, screen.width),
      top: bottom,
    };
  const middle = (target.left + target.right - bubble.width) / 2;
  const left = inside(middle, bubble.width, screen.width);
  if (target.bottom + GAP + bubble.height + EDGE <= screen.height)
    return { left, top: Math.max(EDGE, target.bottom + GAP) };
  if (target.top - GAP - bubble.height >= EDGE)
    return { left, top: Math.min(bottom, target.top - GAP - bubble.height) };
  const top = inside(target.top, bubble.height, screen.height);
  if (target.right + GAP + bubble.width + EDGE <= screen.width)
    return { left: target.right + GAP, top };
  if (target.left - GAP - bubble.width >= EDGE)
    return { left: target.left - GAP - bubble.width, top };
  return {
    left: inside(screen.width, bubble.width, screen.width),
    top: (target.top + target.bottom) / 2 > screen.height / 2 ? EDGE : bottom,
  };
}
