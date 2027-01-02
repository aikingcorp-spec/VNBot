import { z } from "zod";

/** Positions are 0 to 1000 across the display that `look` shows, whatever its size. */
const grid = z.number().min(0).max(1000);
const KEY =
  "(?:[a-z0-9,./=\\-\\[\\];'`\\\\]|space|enter|tab|escape|backspace|delete|home|end|left|right|up|down|pageup|pagedown|f(?:[1-9]|1[0-2])|playpause|volumeup|volumedown|mute)";
export const livePlatform = z.enum(["darwin", "win32"]);
export type LivePlatform = z.infer<typeof livePlatform>;
const LIVE_CHORD = new RegExp(`^(?:(?:ctrl|alt|shift|win|cmd|fn)\\+){0,3}(?:${KEY}|win)$`);

export const liveStep = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("click"),
    x: grid,
    y: grid,
    button: z.enum(["left", "right"]).optional(),
    count: z.union([z.literal(1), z.literal(2)]).optional(),
  }),
  /** Clicks the one visible control with this name in the front window. */
  z.strictObject({ kind: z.literal("clickName"), name: z.string().trim().min(1).max(160) }),
  z.strictObject({ kind: z.literal("drag"), x: grid, y: grid, toX: grid, toY: grid }),
  /** Wheel notches; positive goes down. Without a place, over the middle of the front window. */
  z.strictObject({
    kind: z.literal("scroll"),
    notches: z.number().int().min(-60).max(60),
    x: grid.optional(),
    y: grid.optional(),
  }),
  z.strictObject({ kind: z.literal("press"), keys: z.string().max(40).regex(LIVE_CHORD) }),
  /** Types into whatever has the keyboard, never into a password field. */
  z.strictObject({ kind: z.literal("type"), text: z.string().min(1).max(2_000) }),
  /** Brings a running app forward, else starts it by name. */
  z.strictObject({ kind: z.literal("open"), app: z.string().trim().min(1).max(120) }),
  /** Opens a page in a new tab of the browser in front, else of the default browser. */
  z.strictObject({
    kind: z.literal("url"),
    url: z
      .url({ protocol: /^https?$/ })
      .max(2_048)
      .refine((value) => {
        const { username, password } = new URL(value);
        return !username && !password;
      }),
  }),
  z.strictObject({ kind: z.literal("wait"), ms: z.number().int().min(0).max(3_000) }),
]);
export type LiveStep = z.infer<typeof liveStep>;

export const liveDriveMethod = {
  liveGrant: z.string().min(1).max(64),
  steps: z.array(liveStep).max(8).optional(),
  /** Answer with a picture of the display once the steps ran. */
  look: z.boolean().optional(),
};

export type LiveDriveError =
  /** No app, or no single visible control, has that name. */
  | "not_found"
  /** The keyboard is in a password field. */
  | "password"
  /** The operating system refuses input to that window. */
  | "blocked"
  | "failed";

export interface LiveDriveResult {
  /** Steps that ran; the one after them failed when `error` is there. */
  completed: number;
  error?: LiveDriveError;
  /** The front window, never VNBot's own. */
  app?: string;
  title?: string;
  image?: { mimeType: "image/jpeg"; data: string; width: number; height: number };
}
