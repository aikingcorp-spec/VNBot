import { expect, it } from "vitest";
import { normalizeRunError } from "./run-error.js";

it.each(["429: ", ""])(
  "anchors %susage countdowns to the failure, even when reopened",
  (prefix) => {
    const failedAt = "2026-10-12T10:00:00Z";
    const error = `${prefix}{"error":{"code":"usage_limit_reached","resets_in_seconds":1800}}`;
    const resetAt = Date.parse("2026-10-12T10:30:00Z");
    for (const minutes of [0, 10]) {
      const now = Date.parse(failedAt) + minutes * 60000;
      expect(normalizeRunError(error, undefined, "en", now, failedAt)).toMatchObject({
        resetAt,
        summary: expect.stringMatching(/10:30 UTC/),
        recovery: "model",
      });
    }
    expect(normalizeRunError(error, undefined, "en", resetAt, failedAt).resetAt).toBeUndefined();
  },
);
