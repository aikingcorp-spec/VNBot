// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import { expect, it } from "vitest";
import { RecallMeetingEmulator } from "../recall-meeting-emulator.test-support.js";
import { recallCustomerConnection } from "./customer-connection.js";

const signal = new AbortController().signal;

it("checks a credential without creating a bot", async () => {
  const mock = new RecallMeetingEmulator();
  const connection = recallCustomerConnection(mock.fetch);
  await expect(connection.validate("fake-key", "us-east-1", signal)).resolves.toBeUndefined();
  expect(mock.requests.map(({ method }) => method)).toEqual(["GET"]);
  await expect(connection.validate("fake-key", "eu-central-1", signal)).rejects.toMatchObject({
    code: "meeting_region",
  });
  await expect(connection.validate("other-fake-key", "us-east-1", signal)).rejects.toMatchObject({
    code: "meeting_key_invalid",
  });
});

it.each([
  [402, "meeting_credit_exhausted"],
  [429, "meeting_rate_limited"],
])("gives a usable validation error for HTTP %s", async (status, code) => {
  const mock = new RecallMeetingEmulator();
  mock.validationStatus = status;
  const connection = recallCustomerConnection(mock.fetch);
  await expect(connection.validate("fake-key", "us-east-1", signal)).rejects.toMatchObject({
    code,
  });
});

it("maps credit exhaustion and rate limiting when sending a bot", async () => {
  const mock = new RecallMeetingEmulator();
  const provider = recallCustomerConnection(mock.fetch).open("fake-key", "us-east-1");
  const request = {
    sessionId: "session",
    meetingUrl: "https://meet.google.com/abc-defg-hij",
    platform: "google_meet" as const,
    botName: "Notes",
    expiresAt: new Date(),
  };
  mock.joinStatus = 402;
  await expect(provider.join(request, signal)).rejects.toMatchObject({
    reason: "meeting_credit_exhausted",
  });
  mock.joinStatus = 429;
  await expect(provider.join(request, signal)).rejects.toMatchObject({ retryAfterMs: 30_000 });
});
