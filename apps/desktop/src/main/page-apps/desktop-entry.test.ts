import { describe, expect, it } from "vitest";
import { applicationsDir, desktopEntry } from "./desktop-entry.js";

describe("desktopEntry", () => {
  it("starts the app through Rakazo and groups its windows under the entry", () => {
    expect(
      desktopEntry({
        appId: "app1",
        name: "Deal Tracker",
        executable: "/opt/example/Apps/VNBot.AppImage",
        icon: "/opt/example/.config/VNBot Apps/app1/icon.png",
      }),
    ).toBe(
      [
        "[Desktop Entry]",
        "Type=Application",
        "Version=1.5",
        "Name=Deal Tracker",
        'Exec="/opt/example/Apps/VNBot.AppImage" "--page-app=app1"',
        "Icon=/opt/example/.config/VNBot Apps/app1/icon.png",
        "StartupWMClass=vnbot-page-app-app1",
        "Categories=Utility;",
        "Terminal=false",
        "",
      ].join("\n"),
    );
  });

  it("quotes an executable path with characters the spec reserves", () => {
    const entry = desktopEntry({
      appId: "app1",
      name: " Odd\\name",
      executable: '/opt/example/my "apps"/$HOME/100%/back\\slash/rakazo',
      icon: "/icon.png",
    });
    expect(entry).toContain("Name=\\sOdd\\\\name\n");
    expect(entry).toContain(
      'Exec="/opt/example/my \\\\"apps\\\\"/\\\\$HOME/100%%/back\\\\\\\\slash/rakazo" "--page-app=app1"\n',
    );
  });
});

describe("applicationsDir", () => {
  it("follows XDG_DATA_HOME and falls back to the user's local share folder", () => {
    expect(applicationsDir({ XDG_DATA_HOME: "/data" }, "/opt/example")).toBe("/data/applications");
    expect(applicationsDir({ XDG_DATA_HOME: "data" }, "/opt/example")).toBe(
      "/opt/example/.local/share/applications",
    );
    expect(applicationsDir({}, "/opt/example")).toBe("/opt/example/.local/share/applications");
  });
});
