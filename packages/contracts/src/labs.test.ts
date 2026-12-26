import { describe, expect, it } from "vitest";
import { enabledWorkspaceApps, toggleStoredLab, WORKSPACE_APPS } from "./labs.js";

describe("labs helpers", () => {
  it("toggleStoredLab updates only the named feature while preserving unknown keys", () => {
    expect(toggleStoredLab(["future_mail", "brief_updates"], "board", true)).toEqual([
      "future_mail",
      "brief_updates",
      "board",
    ]);
    expect(toggleStoredLab(["future_mail", "board", "brief_updates"], "board", false)).toEqual([
      "future_mail",
      "brief_updates",
    ]);
    expect(toggleStoredLab(["board", "future_calendar"], "board", true)).toEqual([
      "future_calendar",
      "board",
    ]);
  });

  it("shows Tasks without enabling automatic assignment or any other Labs feature", () => {
    expect(enabledWorkspaceApps([])).toEqual([WORKSPACE_APPS[2]]);
    expect(enabledWorkspaceApps(["brief_updates"])).toEqual([WORKSPACE_APPS[2]]);
    expect(enabledWorkspaceApps(["board"])).toEqual([WORKSPACE_APPS[2]]);
  });

  it("returns workspace apps in their fixed order", () => {
    expect(enabledWorkspaceApps(["calendar", "board", "mail"], { showCollections: true })).toEqual(
      WORKSPACE_APPS,
    );
    expect(enabledWorkspaceApps(["calendar", "board", "mail"])).toEqual(WORKSPACE_APPS.slice(0, 3));
    expect(WORKSPACE_APPS.map((app) => app.id)).toEqual([
      "mail",
      "calendar",
      "board",
      "collections",
    ]);
  });
});
