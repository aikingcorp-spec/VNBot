import type { LiveScreenTarget, LiveVoiceClientMessage } from "@rakazo/contracts/voice-live";
import { looksLikeCredential } from "@rakazo/core/credentials";
import { z } from "zod";
import { controlRows } from "../computers/screens/control-rows.js";
import type { ScreenDestination } from "../computers/screens/host-screen.js";
import {
  HOST_SCREEN_MAX_TREE_CHARS,
  hostScreenMethods,
  liveFill,
  screenDestination,
} from "../computers/screens/host-screen.js";
import { SCREEN_REPLIES } from "./live-voice.prompt.js";

export function selectedScreenTarget(
  message: LiveVoiceClientMessage,
  options: { accountControl: boolean; hasSession: boolean },
): LiveScreenTarget | undefined {
  if (message.type !== "screen") return;
  const target = message.target;
  const valid =
    typeof target?.liveGrant === "string" &&
    target.liveGrant.length > 0 &&
    target.liveGrant.length <= 64 &&
    (target.alternateApp === undefined || typeof target.alternateApp === "string") &&
    typeof target.app === "string" &&
    typeof target.deviceId === "string" &&
    (target.selection === undefined ||
      (typeof target.selection === "string" && target.selection.length <= 512)) &&
    (options.accountControl
      ? typeof message.credentialId === "string" &&
        message.credentialId.length > 0 &&
        message.credentialId.length <= 128
      : options.hasSession);
  return valid ? target : undefined;
}

// Only a complete caller request can take this path. Screen text never selects a destination.
export function liveDestination(text: string): ScreenDestination | undefined {
  const command = text.trim().replace(/[.!?]+$/, "");
  if (looksLikeCredential(command)) return;
  const maps =
    command.match(
      /^(?:(?:open|go to|show) google maps(?: (?:in|and) (?:google )?chrome)?|open (?:google )?chrome,? (?:and |then )?(?:open|go to) google maps)(?: from (.+?) to (.+))?$/i,
    ) ?? command.match(/^(?:mở|vào) google maps(?: từ (.+?) đến (.+))?$/iu);
  if (maps) {
    return screenDestination.safeParse({
      kind: "googleMaps",
      route: maps[1] ? { origin: maps[1], destination: maps[2] } : undefined,
    }).data;
  }
  const name = command.match(
    /^(?:open|switch to|go to) ([\p{L}\p{N}][\p{L}\p{N} -]{0,79})$/iu,
  )?.[1];
  if (!name || /\b(?:and|then|in|with|from|to)\b/i.test(name)) return;
  if (/^chrome$/i.test(name)) return "Google Chrome";
  return name;
}

/** What Vietnamese callers put around a request without changing it. */
const POLITE_START = /^(?:(?:em|bạn|bot|ơi|à|này|hãy|giúp|giùm|cho|anh|chị|mình|tôi) )+/u;
const POLITE_END = /(?: (?:giúp|giùm|hộ|cho|anh|chị|mình|tôi|em|với|nhé|nha|nhá|đi|lên|ra|ạ))+$/u;

/** The words of a request, in lower case and without punctuation or politeness. */
function plainRequest(request: string) {
  return request
    .toLowerCase()
    .replace(/[,.!?]+(?=\s|$)/g, "")
    .trim()
    .replace(POLITE_START, "")
    .replace(POLITE_END, "");
}

/** The whole request is to go to this app, so asking again on screen adds nothing. */
export function asksToOpen(request: string, app: string) {
  const name = app.trim().toLowerCase();
  const plain = plainRequest(request);
  return [
    "switch to",
    "open",
    "go to",
    "mở",
    "mở app",
    "mở ứng dụng",
    "vào",
    "chuyển sang",
    "chuyển qua",
  ].some((verb) => plain === `${verb} ${name}` || request === `${verb} ${name}`);
}

/** The app a whole request asks to open, when it can only mean an app. */
export function appToOpen(request: string): string | undefined {
  const plain = plainRequest(request);
  const name = plain.match(
    /^(?:open|switch to|mở(?: app| ứng dụng)?|chuyển (?:sang|qua)) ([\p{L}\p{N}][\p{L}\p{N} .-]{0,59})$/u,
  )?.[1];
  if (
    !name ||
    name.split(" ").length > 4 ||
    /(?:^| )(?:and|then|in|with|to|the|tab|page|file|link|website|web|trang|tệp|mục|nút|thư|và|rồi|trong|với|để|từ|đến|này|đó)(?: |$)/u.test(
      name,
    )
  )
    return;
  const at = request.toLowerCase().lastIndexOf(name);
  return at < 0 ? name : request.slice(at, at + name.length);
}

const CLICK_VERBS =
  /^(?:bấm|nhấn|ấn|nhấp|click|chọn)(?: vào)?(?: (?:nút|tab|mục|thẻ|liên kết|link))? /u;

export const liveView = z.object({
  tree: z.string().max(HOST_SCREEN_MAX_TREE_CHARS),
  snapshot: z.string().min(1).max(512),
  treeComplete: z.boolean().optional(),
  matchesComplete: z.boolean().optional(),
  canWatch: z.boolean().optional(),
  canPressKey: z.boolean().optional(),
  backgroundPressElements: z.array(z.number().int()).optional(),
  canFill: z.boolean().optional(),
  guideWindow: z.string().max(4096).optional(),
});

const element = z.number().int().min(0).max(100_000);
export const observe = z.strictObject({
  kind: z.literal("observe"),
  query: hostScreenMethods.screenObserve.query,
});
export const screenCommand = z.discriminatedUnion("kind", [
  observe,
  z.strictObject({ kind: z.literal("click"), element, label: z.string().max(160).optional() }),
  z.strictObject({ kind: z.literal("set"), element, value: z.string().max(4_000) }),
  z.strictObject({
    kind: z.literal("scroll"),
    element,
    direction: z.enum(["up", "down", "left", "right"]),
  }),
]);

// Dictation can insert commas between words. Normalize both sides so two
// labels that differ only in punctuation still require the caller to choose.
export function spokenLabel(text: string) {
  return text
    .trim()
    .toLowerCase()
    .replace(/(\p{L}), +(?=\p{L})/gu, "$1 ");
}

/** The one control with this name, when a search over the whole window says there is no other. */
export function onlyMatch(
  view: { tree: string; matchesComplete?: boolean } | undefined,
  label: string,
  role: string,
) {
  if (!view?.matchesComplete) return;
  const rows = controlRows(view.tree);
  const same = rows.filter((row) => spokenLabel(row.label ?? "") === spokenLabel(label));
  const control = same[0];
  return same.length === 1 && control?.role === role ? { rows, control } : undefined;
}

// Someone nearby can say a control's name too, so these always ask on screen.
const SENSITIVE_CONTROL =
  /(?:^|[^\p{L}\p{N}])(?:send|buy|purchase|pay|checkout|order|transfer|confirm|delete|remove|erase|share|publish|post|submit|password|passcode|pin|gửi|mua|đặt hàng|thanh toán|chuyển khoản|chuyển tiền|xác nhận|xóa|xoá|chia sẻ|đăng bài|đăng tin|mật khẩu)(?![\p{L}\p{N}])/iu;

// Alone, these agree to whatever the window asks, which can be a deletion or a payment.
const AGREES = /^(?:ok|okay|yes|accept|agree|allow|có|đồng ý|chấp nhận|cho phép)[.!]?$/iu;

export function needsConfirmation(label: string) {
  const name = label.normalize("NFKC").replace(/\s+/gu, " ").trim();
  return AGREES.test(name) || SENSITIVE_CONTROL.test(name);
}

export function requestedControl(requestText: string, rows: ReturnType<typeof controlRows>) {
  const spoken = spokenLabel(requestText);
  const plain = spokenLabel(plainRequest(requestText));
  const vietnamese = CLICK_VERBS.test(plain) ? plain.replace(CLICK_VERBS, "") : undefined;
  const matches = rows.filter(({ label, role }) => {
    const name = label && spokenLabel(label);
    if (!name?.trim() || needsConfirmation(name)) return false;
    return (
      vietnamese === name ||
      spoken === `click ${name}` ||
      spoken === `click the ${name} ${role.toLowerCase()}` ||
      (role.toLowerCase() === "tab" && spoken === `select the ${name} tab`)
    );
  });
  const control = matches[0];
  return matches.length === 1 &&
    control &&
    /^(button|tab|link|combobox|textfield|searchfield|checkbox)$/i.test(control.role)
    ? control
    : undefined;
}

// Validate an explicit dictation command against one complete view. The
// replacement text must come verbatim from the caller, never a tool argument.
export function requestedFill(text: string, rows: ReturnType<typeof controlRows>) {
  const command = text.trim().replace(/[.!?]+$/, "");
  const normalized = command.toLowerCase();
  if (
    !normalized.startsWith("type ") ||
    !normalized.endsWith(" field") ||
    looksLikeCredential(text)
  )
    return;
  const parts = command.slice(5, -" field".length).split(/ in the /i);
  if (parts.length !== 2) return;
  const name = spokenLabel(parts[1]!);
  const matches = rows.filter((row) => row.label && spokenLabel(row.label) === name);
  const field = matches[0];
  if (
    matches.length !== 1 ||
    field?.role !== "TextField" ||
    !field.label ||
    needsConfirmation(field.label)
  )
    return;
  return liveFill.safeParse({ kind: "fill", label: field.label, value: parts[0]!.trim() }).data;
}

// Element numbers belong to a single snapshot. Keep only the approved names
// and roles between clicks, and resolve them again on every fresh view.
function inspectionTargets(tree: string, elements: number[]) {
  const rows = controlRows(tree);
  const targets: { label: string; role: string }[] = [];
  for (const element of elements) {
    const matches = rows.filter((row) => row.element === element);
    const item = matches[0];
    if (
      matches.length !== 1 ||
      !item?.label?.trim() ||
      !["button", "tab", "row", "listitem"].includes(item.role.toLowerCase()) ||
      /["→\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(item.label)
    )
      return;
    const target = { label: item.label, role: item.role };
    if (resolveInspection(rows, target) !== element) return;
    targets.push(target);
  }
  const control = targets.map((t) => JSON.stringify(t.label)).join(" → ");
  if (control.length <= 160) return { targets, control };
}

function resolveInspection(
  rows: ReturnType<typeof controlRows>,
  target: { label: string; role: string },
) {
  const matches = rows.filter((row) => spokenLabel(row.label ?? "") === spokenLabel(target.label));
  const item = matches[0];
  if (
    matches.length === 1 &&
    item?.label === target.label &&
    item.role === target.role &&
    rows.filter((row) => row.element === item.element).length === 1
  )
    return item.element;
}

// Snapshot-local numbers can change without changing the page. Everything
// else, including surrounding text, is part of the approved context.
function inspectionContext(tree: string) {
  return tree.replace(/^( *- )\[\d+\] /gm, "$1[] ");
}

const inspection = z.strictObject({
  kind: z.literal("inspect"),
  elements: z
    .array(element)
    .min(2)
    .max(8)
    .refine((ids) => new Set(ids).size === ids.length),
});

export async function inspectControls(
  raw: Record<string, unknown>,
  signal: AbortSignal,
  current: () =>
    | { tree: string; treeComplete?: boolean; guideWindow?: string; snapshot?: string }
    | undefined,
  request: string | undefined,
  confirm: (control: string) => Promise<boolean>,
  click: (
    element: number,
  ) => Promise<
    { completed: number; error?: string; view?: { tree: string; revision: number } } | undefined
  >,
) {
  const initial = current();
  const plan = inspection.safeParse(raw);
  if (!initial?.treeComplete || !initial.guideWindow || !plan.success)
    return SCREEN_REPLIES.ambiguous;
  const batch = inspectionTargets(initial.tree, plan.data.elements);
  if (!batch) return SCREEN_REPLIES.ambiguous;
  const automatic =
    request && batch.targets.every(({ role, label }) => canNavigate(request, role, label));
  if (!automatic && !(await confirm(batch.control)))
    return signal.aborted ? undefined : SCREEN_REPLIES.declined;
  // A hands-free batch may reveal new text. If controls change, return the
  // fresh view to the model before it chooses another action.
  const contextOf = !automatic
    ? inspectionContext
    : (tree: string) =>
        JSON.stringify(
          controlRows(tree)
            .filter((row) => row.role !== "StaticText" && row.role !== "statictext")
            .map(({ label, role }) => [label, role]),
        );
  const context = contextOf(initial.tree);
  let grouped = true;
  let completed = 0;
  let error: string | undefined;
  const observations = [];
  let size = 0;
  for (const target of batch.targets) {
    signal.throwIfAborted();
    const view = current();
    if (!view?.snapshot || !view.treeComplete || view.guideWindow !== initial.guideWindow) break;
    const id = resolveInspection(controlRows(view.tree), target);
    if (id === undefined) break;
    if (grouped && contextOf(view.tree) !== context) {
      if (automatic) break;
      grouped = false;
    }
    if (!grouped && !(await confirm(target.label))) {
      signal.throwIfAborted();
      error = SCREEN_REPLIES.declined;
      break;
    }
    signal.throwIfAborted();
    const result = await click(id);
    signal.throwIfAborted();
    // The driver can acknowledge the click even if its follow-up read times out.
    if (result?.completed === 1) completed++;
    if (result?.completed !== 1 || result.error || !result.view) {
      error = SCREEN_REPLIES.unavailable;
      break;
    }
    observations.push({ label: target.label, ...result.view });
    size += result.view.tree.length;
    if (size >= HOST_SCREEN_MAX_TREE_CHARS) break;
  }
  return JSON.stringify({
    completed,
    error,
    observations,
    stopped: observations.length !== batch.targets.length,
  });
}

// A tool-provided intent alone cannot authorize a button or link.
export function canNavigate(request: string, role: string, label: string) {
  return (
    !needsConfirmation(label) && /^(tab|row|listitem)$/i.test(role) && mentionsName(request, label)
  );
}

export function mentionsName(request: string, label: string): boolean {
  const name = label.trim().toLowerCase();
  if (!name) return false;
  for (let start = request.indexOf(name); start >= 0; start = request.indexOf(name, start + 1)) {
    if (
      !/[\p{L}\p{N}]$/u.test(request.slice(0, start)) &&
      !/^[\p{L}\p{N}]/u.test(request.slice(start + name.length))
    )
      return true;
  }
  return false;
}
