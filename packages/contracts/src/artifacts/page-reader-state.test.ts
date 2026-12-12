import { describe, expect, it } from "vitest";
import {
  PAGE_STATE_MAX_KEYS,
  PageStateSchema,
  readPageState,
  updatePageState,
} from "./page-reader-state.js";

const valid = (values: unknown) => PageStateSchema.safeParse(values).success;

describe("PageStateSchema", () => {
  it("takes plain JSON under keys a page can name", () => {
    expect(valid({ "packed.passport": true, note: "Charger", answers: [1, "b", null] })).toBe(true);
    expect(valid({ "has space": true })).toBe(false);
    const parsed = PageStateSchema.safeParse(JSON.parse('{"__proto__": true, "kept": 1}'));
    expect(parsed.success && Object.keys(parsed.data)).toEqual(["kept"]);
    expect(valid({ ["k".repeat(65)]: true })).toBe(false);
  });

  it("refuses values JSON cannot carry and nesting past six levels", () => {
    expect(valid({ n: Number.NaN })).toBe(false);
    expect(valid({ when: new Date() })).toBe(false);
    expect(valid({ deep: [[[[[[1]]]]]] })).toBe(true);
    expect(valid({ deep: [[[[[[[1]]]]]]] })).toBe(false);
  });

  it("caps the number of keys and the total size", () => {
    const keys = (count: number) =>
      Object.fromEntries(Array.from({ length: count }, (_, index) => [`k${index}`, true]));
    expect(valid(keys(PAGE_STATE_MAX_KEYS))).toBe(true);
    expect(valid(keys(PAGE_STATE_MAX_KEYS + 1))).toBe(false);
    expect(valid({ note: "x".repeat(64 * 1024) })).toBe(false);
  });
});

describe("page reader filters", () => {
  const reader = { userId: "one", pageId: "report", spaceId: "team" };
  const change = { pageId: "report", values: { month: "2026-12" } };
  const saved = {
    ...reader,
    values: [
      ["month", "2026-11"],
      ["region", "north"],
    ],
  };

  it("keeps each reader's choices when reopening the same page", () => {
    const other = { ...reader, userId: "two" };
    expect(readPageState(other, null)).toEqual({});
    const first = updatePageState(reader, saved, change);
    const second = updatePageState(other, null, { pageId: "report", values: { month: "2026-10" } });
    expect(readPageState(reader, first!)).toEqual({ month: "2026-12", region: "north" });
    expect(readPageState(other, second!)).toEqual({ month: "2026-10" });
  });

  it.each([
    null,
    { ...reader, userId: "two" },
    { ...reader, pageId: "another" },
    { ...reader, spaceId: "elsewhere" },
  ])("refuses reads and edits after access is lost or the scope changes to %o", (scope) => {
    expect(readPageState(scope, saved)).toBeUndefined();
    expect(updatePageState(scope, saved, change)).toBeUndefined();
  });

  it("cannot save a guest's choice or choose another identity or page in an edit", () => {
    expect(updatePageState(null, null, change)).toBeUndefined();
    expect(updatePageState(reader, null, { ...change, userId: "two" })).toBeUndefined();
    expect(updatePageState(reader, null, { ...change, pageId: "another" })).toBeUndefined();
  });

  it("keeps edits to a filter in the view separate from its saved value", () => {
    const stored = { ...reader, values: [["regions", ["north"]]] };
    const view = readPageState(reader, stored);
    const regions = view?.regions;
    if (!Array.isArray(regions)) throw new Error("Expected a region list");
    regions.push("south");
    expect(readPageState(reader, stored)).toEqual({ regions: ["north"] });
  });

  it("preserves both carried and changed filters while the next save is pending", () => {
    const original = { region: "north" };
    const stored = { ...reader, values: [["location", original]] };
    const tags = ["new"];
    const next = updatePageState(reader, stored, { pageId: "report", values: { tags } });
    original.region = "south";
    tags.push("archived");
    expect(readPageState(reader, next!)).toEqual({ location: { region: "north" }, tags: ["new"] });
  });

  it("replaces unreadable old values only on the next valid edit", () => {
    const stale = { ...reader, values: { old: true } };
    expect(readPageState(reader, stale)).toEqual({});
    expect(
      updatePageState(reader, stale, { pageId: "report", values: { month: NaN } }),
    ).toBeUndefined();
    expect(updatePageState(reader, stale, change)).toEqual({
      ...reader,
      values: [["month", "2026-12"]],
    });
  });

  it("ignores ambiguous saved filters and leaves them untouched on an empty edit", () => {
    const stale = {
      ...reader,
      values: [
        ["month", "2026-11"],
        ["month", "2026-10"],
      ],
    };
    expect(readPageState(reader, stale)).toEqual({});
    expect(updatePageState(reader, stale, { pageId: "report", values: {} })).toBeUndefined();
  });

  it("keeps recent choices when adding a filter at the key limit", () => {
    const values = Array.from({ length: 100 }, (_, i) => [i === 99 ? "2" : `k${i}`, i]);
    const next = updatePageState(reader, { ...reader, values }, change);
    const state = readPageState(reader, next!);
    expect(Object.keys(state!)).toHaveLength(100);
    expect(state).toMatchObject({ "2": 99, month: "2026-12" });
    expect(state).not.toHaveProperty("k0");
  });

  it("evicts the oldest value to fit a new choice within the UTF-8 limit", () => {
    const values = [
      ["old", "é".repeat(20_000)],
      ["recent", "north"],
    ];
    const next = updatePageState(
      reader,
      { ...reader, values },
      { pageId: "report", values: { filter: "x".repeat(30_000) } },
    );
    expect(next?.values.map(([key]) => key)).toEqual(["recent", "filter"]);
  });
});
