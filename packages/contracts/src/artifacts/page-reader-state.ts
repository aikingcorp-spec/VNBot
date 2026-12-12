import * as z from "zod";
import type { Actor } from "../ids.js";
import { PageAccessInput } from "./page-collaboration.js";

export const PAGE_STATE_MAX_BYTES = 64 * 1024;
export const PAGE_STATE_MAX_KEYS = 100;
const PAGE_STATE_MAX_DEPTH = 6;
export const PAGE_STATE_KEY = /^(?!__proto__$)[A-Za-z0-9_.:-]{1,64}$/;

function pageStateValue(value: unknown, depth = 1): boolean {
  if (value === null || typeof value === "string" || typeof value === "boolean") return true;
  if (typeof value === "number") return Number.isFinite(value);
  if (typeof value !== "object" || depth > PAGE_STATE_MAX_DEPTH) return false;
  if (Array.isArray(value)) return value.every((item) => pageStateValue(item, depth + 1));
  if (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)
    return false;
  return Object.values(value).every((item) => pageStateValue(item, depth + 1));
}

export function pageStateBytes(values: Record<string, unknown>): number {
  return new TextEncoder().encode(JSON.stringify(values)).byteLength;
}

export const PageStateSchema = z
  .record(z.string().regex(PAGE_STATE_KEY), z.unknown())
  .refine((values) => Object.keys(values).length <= PAGE_STATE_MAX_KEYS, {
    message: `A page saves at most ${PAGE_STATE_MAX_KEYS} values for each reader`,
    abort: true,
  })
  .refine((values) => Object.values(values).every((value) => pageStateValue(value)), {
    message: "Saved page values must be plain JSON",
    abort: true,
  })
  .refine((values) => pageStateBytes(values) <= PAGE_STATE_MAX_BYTES, {
    message: `A page saves at most ${PAGE_STATE_MAX_BYTES / 1024} KB for each reader`,
  });
export type PageState = Record<string, unknown>;

const PageStateChange = PageAccessInput.extend({ values: PageStateSchema });
type PageReader = Pick<Actor, "userId" | "spaceId"> & { pageId: string };
type StoredPageState = PageReader & { values: unknown };
type PageStateEntries = [string, unknown][];

const StoredEntries = z
  .array(z.tuple([z.string().regex(PAGE_STATE_KEY), z.unknown()]))
  .max(PAGE_STATE_MAX_KEYS)
  .refine((entries) => {
    const values = Object.fromEntries(entries);
    return (
      Object.keys(values).length === entries.length && PageStateSchema.safeParse(values).success
    );
  });

/** The caller supplies current, authorized access, or null for guests and revoked access. */
function readerEntries(
  reader: PageReader | null,
  saved: StoredPageState | null,
): PageStateEntries | undefined {
  if (!reader) return;
  if (!saved) return [];
  if (
    reader.userId !== saved.userId ||
    reader.spaceId !== saved.spaceId ||
    reader.pageId !== saved.pageId
  )
    return;
  // Older rows may no longer parse. The next valid edit replaces them.
  return StoredEntries.safeParse(saved.values).data ?? [];
}

export function readPageState(
  reader: PageReader | null,
  saved: StoredPageState | null,
): PageState | undefined {
  const entries = readerEntries(reader, saved);
  return entries && structuredClone(Object.fromEntries(entries));
}

export function updatePageState(
  reader: PageReader | null,
  saved: StoredPageState | null,
  input: unknown,
) {
  if (!reader) return;
  const change = PageStateChange.safeParse(input);
  if (!change.success || change.data.pageId !== reader.pageId) return;
  const entries = readerEntries(reader, saved);
  if (!entries || Object.keys(change.data.values).length === 0) return;
  const { userId, spaceId, pageId } = reader;
  return {
    userId,
    spaceId,
    pageId,
    values: structuredClone(fitPageState(entries, change.data.values)),
  };
}

function fitPageState(saved: PageStateEntries, values: PageState): PageStateEntries {
  let kept: PageStateEntries = [
    ...saved.filter(([key]) => !Object.hasOwn(values, key)),
    ...Object.entries(values),
  ];
  const changed = Object.keys(values).length;
  while (
    kept.length > changed &&
    (kept.length > PAGE_STATE_MAX_KEYS ||
      pageStateBytes(Object.fromEntries(kept)) > PAGE_STATE_MAX_BYTES)
  ) {
    kept = kept.slice(1);
  }
  return kept;
}
