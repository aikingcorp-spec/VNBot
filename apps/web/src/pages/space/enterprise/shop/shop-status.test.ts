// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import { expect, it } from "vitest";
import { whoAnswers } from "./shop-status";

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
});
