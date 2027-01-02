// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import { expect, it } from "vitest";
import { decideCustomers, shopAnswering, waitingCount, whoAnswers } from "./shop-status";

const chat = { paused: false, shopOff: false, isNew: false };
const review = { connected: true, care: { replies: "review" as const } };

it("shows that nobody can reply when the account was removed or signed out", () => {
  expect(whoAnswers(chat, undefined)).toBe("disconnected");
  expect(whoAnswers({ ...chat, paused: true }, { ...review, connected: false })).toBe(
    "disconnected",
  );
});

it("distinguishes a draft awaiting the owner from an automatic answer or a takeover", () => {
  expect(whoAnswers(chat, review)).toBe("review");
  expect(whoAnswers(chat, { connected: true, care: { replies: "auto" } })).toBe("auto");
  expect(whoAnswers({ ...chat, paused: true }, review)).toBe("owner");
  expect(whoAnswers({ ...chat, shopOff: true }, review)).toBe("off");
  expect(whoAnswers({ ...chat, isNew: true, paused: true }, review)).toBe("new");
  expect(whoAnswers(chat, { connected: true, botChanged: true, care: { replies: "off" } })).toBe(
    "changed",
  );
});

it("limits the switch to editable accounts but checks the whole shop before saying nobody gets an answer", () => {
  const mine = { canEditCare: true, care: { replies: "off" as const } };
  const theirs = { canEditCare: false, care: { replies: "auto" as const } };
  expect(shopAnswering([mine, theirs])).toMatchObject({
    answering: false,
    silent: [mine],
    allOff: false,
  });
  expect(shopAnswering([mine])).toMatchObject({ answering: false, allOff: true });
});

it("stops at the first unconfirmed decision and reports only acknowledged changes", async () => {
  const submitted: string[] = [];
  const result = await decideCustomers([{ id: "a" }, { id: "b" }, { id: "c" }], async (id) => {
    submitted.push(id);
    if (id === "b") throw new Error("Lost connection");
  });
  expect(result).toEqual({ changed: 1, total: 3 });
  expect(submitted).toEqual(["a", "b"]);
});

it("distinguishes exactly two hundred waiting requests from a longer queue", () => {
  const waiting = Array.from({ length: 200 }, () => ({ status: "pending" }));
  expect(waitingCount([...waiting, { status: "sent" }])).toBe(200);
  expect(waitingCount([...waiting, { status: "pending" }])).toBe("200+");
});
