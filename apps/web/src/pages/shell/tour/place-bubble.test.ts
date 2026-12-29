import { expect, it } from "vitest";
import { placeBubble } from "./place-bubble";

const bubble = { width: 320, height: 180 };
const desktop = { width: 1280, height: 720 };
const phone = { width: 390, height: 844 };
const box = (left: number, top: number, width: number, height: number) => ({
  left,
  top,
  right: left + width,
  bottom: top + height,
});

it.each([
  ["a button at the top", box(20, 20, 200, 36), desktop],
  ["the message box at the bottom", box(300, 640, 700, 60), desktop],
  ["a tall list at the left", box(0, 0, 260, 720), desktop],
  ["a tall panel at the right", box(900, 0, 380, 720), desktop],
  ["a button at the edge of a phone", box(330, 60, 40, 40), phone],
  ["the message box of a phone", box(8, 770, 374, 60), phone],
])("explains %s beside it, inside the screen", (_, target, screen) => {
  const { left, top } = placeBubble(target, bubble, screen);
  expect(left).toBeGreaterThanOrEqual(0);
  expect(top).toBeGreaterThanOrEqual(0);
  expect(left + bubble.width).toBeLessThanOrEqual(screen.width);
  expect(top + bubble.height).toBeLessThanOrEqual(screen.height);
  const apart =
    left >= target.right ||
    left + bubble.width <= target.left ||
    top >= target.bottom ||
    top + bubble.height <= target.top;
  expect(apart).toBe(true);
});

it("waits at the bottom while there is nothing to point at", () => {
  expect(placeBubble(null, bubble, phone)).toEqual({ left: 35, top: 652 });
});
