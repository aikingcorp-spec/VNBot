import { expect, it } from "vitest";
import { createLiveFrameGate } from "./live-frame-gate.js";

it("compares against the last sent frame so slow changes accumulate", () => {
  const keep = createLiveFrameGate();
  const pixels = new Uint8Array(96 * 60);
  expect(keep(new Uint8Array(1))).toBe(false);
  expect(keep(pixels)).toBe(true);
  expect(keep(pixels)).toBe(false);
  expect(keep(pixels.fill(1))).toBe(false);
  expect(keep(pixels.fill(2))).toBe(true);
  expect(createLiveFrameGate()(pixels)).toBe(true);
});
