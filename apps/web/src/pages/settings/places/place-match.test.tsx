// @vitest-environment jsdom
import type { Me } from "@rakazo/contracts";
import { MessageBlock } from "@rakazo/contracts";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import type { Place } from "./place-match";
import { knownPlace, matchPlaces, placeReply, settingRow } from "./place-match";
import { usePlaces } from "./use-places";

vi.mock("../../../components/billing/SubscriptionGate", () => ({
  useBilling: () => ({ status: { canManage: false } }),
}));
vi.mock("../../../lib/spaces/space-policy", () => ({
  useSpacePolicy: () => ({
    limits: { model: {}, botsLocked: true, toolsLimited: true },
    appsLocked: true,
  }),
}));
vi.mock("../settings-access", () => ({
  useSettingsAccess: () => ({
    showActivity: false,
    showOrganization: false,
    showConnection: false,
    showUpdates: false,
    showComputer: false,
    hasPhoneAccess: false,
  }),
}));
function registry() {
  let places: Place[] = [];
  function Read() {
    places = usePlaces({
      me: {
        spaceId: "space",
        billingEnabled: true,
        labsAvailable: [],
        memberComputerDisabled: true,
      } as Me,
      canEdit: true,
      botChat: true,
      canGroup: false,
      messaging: false,
    });
    return null;
  }
  renderToStaticMarkup(<Read />);
  return places;
}
it.each([
  "bật bộ chọn mô hình ở thanh chat",
  "chon mo hinh trong khung chat",
  "model picker in chat",
  "turn on the model picker in the chat bar",
])("finds the exact chat preference for %s", (topic) => {
  expect(matchPlaces(registry(), topic).map((p) => p.id)).toEqual(["general.model-picker-in-chat"]);
});
it("does not turn unrelated text, arbitrary ids or URLs into navigation", () => {
  const places = registry();
  expect(matchPlaces(places, "unrelated thing")).toEqual([]);
  expect(matchPlaces(places, "https://example.test/model-picker")).toEqual([]);
  expect(knownPlace(places, "general.not-shipped")).toBeUndefined();
  expect(knownPlace(places, "__proto__")).toBeUndefined();
  expect(placeReply("Open VNBot → language")).toBeUndefined();
  expect(placeReply("VNBot → language\nThen save.")).toBeUndefined();
});
it("recognizes a restricted row without offering a link to another setting", () => {
  const places = registry();
  const matches = matchPlaces(places, "server admin");
  expect(matches.map((p) => p.id)).toEqual(["general.server-admin"]);
  expect(knownPlace(places, matches[0]!.id)).toBeUndefined();
});
it("keeps the full destination as an ordinary text reply for older clients", () => {
  const text = "VNBot → Chọn mô hình trong khung chat";
  const block = MessageBlock.parse({ kind: "text", text });
  expect(block).toEqual({ kind: "text", text });
  expect(placeReply(text)).toEqual({ lead: "", topic: "Chọn mô hình trong khung chat" });
  expect(placeReply(`Bạn tự bật ở mục này nhé.\n\n${text}`)).toEqual({
    lead: "Bạn tự bật ở mục này nhé.",
    topic: "Chọn mô hình trong khung chat",
  });
});

it.each([
  "model",
  "mcp",
  "app",
  "bot",
  "skills",
  "group",
  "bot-computer",
  "messaging",
  "billing",
  "labs",
  "updates",
  "general.point-and-ask",
])("does not offer %s when the plan, Space or device rules it out", (id) => {
  const places = registry();
  expect(places.find((p) => p.id === id)?.allowed).toBe(false);
  expect(knownPlace(places, id)).toBeUndefined();
});

it.each([
  ["phê duyệt", "confirmations"],
  ["bot computer", "bot-computer"],
  ["cài đặt máy tính", "computer"],
  ["usage", "usage"],
  ["lên lịch", "routine"],
  ["instructions", "instructions"],
  ["đính kèm tệp", "message"],
  ["trí nhớ", "memory"],
  ["múi giờ", "general.timezone"],
])("uses the local label or English name for %s", (query, id) => {
  expect(matchPlaces(registry(), query).map((p) => p.id)).toEqual([id]);
});

it("locates the translated setting within its own row even with a different display name", () => {
  const body = document.createElement("div");
  body.innerHTML =
    '<section><div data-slot="settings-row"><span data-setting-label="Múi giờ">UTC</span></div></section>';
  expect(settingRow(body, "Múi giờ")).toBe(body.querySelector("div"));
  expect(settingRow(body, "Language")).toBeUndefined();
});
