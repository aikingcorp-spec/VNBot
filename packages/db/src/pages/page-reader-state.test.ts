import { describe, expect, it, vi } from "vitest";
import {
  fitPageState,
  PageStateLimitError,
  readPageState,
  savePageState,
} from "./page-reader-state.js";

function fakeDb(row: { id: string; values: unknown } | null) {
  const update = vi.fn(async () => undefined);
  const create = vi.fn(async () => undefined);
  const db = {
    pageReaderState: { findUnique: vi.fn(async () => row), update, create },
  };
  return { db: db as never, update, create };
}

describe("savePageState", () => {
  const page = { id: "report", spaceId: "team" };

  it("keeps each reader's choices when reopening the same page", async () => {
    type Reader = { pageId: string; userId: string };
    const byReader = new Map<string, { id: string; values: unknown }>();
    const key = ({ pageId, userId }: Reader) => JSON.stringify([pageId, userId]);
    const db = {
      pageReaderState: {
        findUnique: async ({ where }: { where: { pageId_userId: Reader } }) =>
          byReader.get(key(where.pageId_userId)) ?? null,
        create: async ({ data }: { data: Reader & { spaceId: string; values: unknown } }) => {
          expect(data.spaceId).toBe(page.spaceId);
          const id = key(data);
          byReader.set(id, { id, values: data.values });
        },
        update: async ({ where, data }: { where: { id: string }; data: { values: unknown } }) => {
          byReader.set(where.id, { id: where.id, values: data.values });
        },
      },
    } as never;
    await savePageState(db, page, "one", { month: "2026-11", region: "north" });
    expect(await readPageState(db, page.id, "two")).toEqual({});
    await savePageState(db, page, "one", { month: "2026-12" });
    await savePageState(db, page, "two", { month: "2026-10" });
    expect(await readPageState(db, page.id, "one")).toEqual({ month: "2026-12", region: "north" });
    expect(await readPageState(db, page.id, "two")).toEqual({ month: "2026-10" });
    expect(await readPageState(db, "another", "one")).toEqual({});
  });

  it("keeps edits to a filter in the view separate from its saved value", async () => {
    const { db } = fakeDb({ id: "saved", values: [["regions", ["north"]]] });
    const view = await readPageState(db, page.id, "one");
    const regions = view.regions;
    if (!Array.isArray(regions)) throw new Error("Expected a region list");
    regions.push("south");
    expect(await readPageState(db, page.id, "one")).toEqual({ regions: ["north"] });
  });

  it("preserves both carried and changed filters while the next save is pending", async () => {
    const original = { region: "north" };
    const { db, update } = fakeDb({ id: "saved", values: [["location", original]] });
    const tags = ["new"];
    const pending = savePageState(db, page, "one", { tags });
    tags.push("archived");
    await pending;
    original.region = "south";
    expect(update).toHaveBeenCalledWith({
      where: { id: "saved" },
      data: {
        values: [
          ["location", { region: "north" }],
          ["tags", ["new"]],
        ],
      },
    });
  });

  it("ignores ambiguous saved filters and leaves them untouched on an empty edit", async () => {
    const { db, update } = fakeDb({
      id: "stale",
      values: [
        ["month", "2026-11"],
        ["month", "2026-10"],
      ],
    });
    expect(await readPageState(db, page.id, "one")).toEqual({});
    await savePageState(db, page, "one", {});
    expect(update).not.toHaveBeenCalled();
    await savePageState(db, page, "one", { region: "north" });
    expect(update).toHaveBeenCalledWith({
      where: { id: "stale" },
      data: { values: [["region", "north"]] },
    });
  });

  it("does not create a reader row for an empty edit", async () => {
    const { db, create } = fakeDb(null);
    await savePageState(db, page, "one", {});
    expect(create).not.toHaveBeenCalled();
  });

  it("replaces unreadable old values only on the next valid edit", async () => {
    const { db, update } = fakeDb({ id: "broken", values: { old: true } });
    expect(await readPageState(db, page.id, "one")).toEqual({});
    await expect(savePageState(db, page, "one", { month: NaN })).rejects.toBeInstanceOf(
      PageStateLimitError,
    );
    expect(update).not.toHaveBeenCalled();
    await savePageState(db, page, "one", { month: "2026-12" });
    expect(update).toHaveBeenCalledWith({
      where: { id: "broken" },
      data: { values: [["month", "2026-12"]] },
    });
  });

  it("replaces a stored value the schema no longer accepts instead of failing every save", async () => {
    const { db, update } = fakeDb({ id: "state-1", values: { nope: true } });
    await savePageState(db, { id: "page-1", spaceId: "space-1" }, "user-1", { note: "fresh" });
    expect(update).toHaveBeenCalledWith({
      where: { id: "state-1" },
      data: { values: [["note", "fresh"]] },
    });
  });
});

describe("fitPageState", () => {
  it("evicts the oldest value to fit a new choice within the UTF-8 limit", () => {
    const next = fitPageState(
      [
        ["old", "é".repeat(20_000)],
        ["recent", "north"],
      ],
      { filter: "x".repeat(30_000) },
    );
    expect(next.map(([key]) => key)).toEqual(["recent", "filter"]);
  });
  it("moves changed keys to the end and drops the oldest when the limit is reached", () => {
    const saved = Array.from({ length: 100 }, (_, index): [string, unknown] => [
      `k${index}`,
      index,
    ]);
    const fitted = fitPageState(saved, { k5: "again", fresh: true });
    expect(fitted).toHaveLength(100);
    expect(fitted.map(([key]) => key)).not.toContain("k0");
    expect(fitted.slice(-2)).toEqual([
      ["k5", "again"],
      ["fresh", true],
    ]);
  });

  it("drops by when a value was set, whatever its key looks like", () => {
    const saved = Array.from({ length: 100 }, (_, index): [string, unknown] => [
      index === 99 ? "2" : `k${index}`,
      index,
    ]);
    const fitted = fitPageState(saved, { fresh: true }).map(([key]) => key);
    expect(fitted).toContain("2");
    expect(fitted).not.toContain("k0");
  });

  it("drops old values until the new ones fit in the size limit", () => {
    const fitted = fitPageState(
      [
        ["old", "x".repeat(40_000)],
        ["recent", "y"],
      ],
      { note: "z".repeat(30_000) },
    );
    expect(fitted.map(([key]) => key)).toEqual(["recent", "note"]);
  });
});
