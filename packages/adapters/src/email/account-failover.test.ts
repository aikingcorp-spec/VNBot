import { EmailRecipientRejectedError } from "@rakazo/adapter-kit";
import { getLogger } from "@rakazo/logging";
import nodemailer from "nodemailer";
import { afterEach, expect, it, vi } from "vitest";
import { configuredEmailProvider, emailProviderConfigFromEnv } from "./email-provider.js";

const message = { to: "user@example.com", subject: "Sign in", text: "Test message" };
function setup() {
  const primary = vi.fn().mockResolvedValue({});
  const backup = vi.fn().mockResolvedValue({});
  vi.spyOn(nodemailer, "createTransport").mockImplementation(
    (url) =>
      ({
        sendMail: String(url).includes("backup.example.com") ? backup : primary,
        close: vi.fn(),
      }) as never,
  );
  const resend = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ id: "test" }));
  vi.stubGlobal("fetch", resend);
  const email = configuredEmailProvider(
    emailProviderConfigFromEnv({
      SMTP_URL: "smtps://primary.example.com:465",
      EMAIL_FROM: "mail@example.com",
      EMAIL_FALLBACK_RESEND_API_KEY: "fake-key",
      EMAIL_FALLBACK_SMTP_URL: "smtps://backup.example.com:465",
    }),
  );
  if (!email) throw new Error("Missing account email");
  return { email, primary, resend, backup };
}
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("sends through Resend once after SMTP authentication fails", async () => {
  const { email, primary, resend, backup } = setup();
  primary.mockRejectedValue(Object.assign(new Error(), { code: "EAUTH", responseCode: 535 }));
  await email.send(message, "job");
  expect(resend).toHaveBeenCalledTimes(1);
  expect(JSON.parse(String(resend.mock.calls[0]?.[1]?.body))).toMatchObject(message);
  expect(backup).not.toHaveBeenCalled();
});

it("stops at the primary after acceptance", async () => {
  const { email, primary, resend, backup } = setup();
  await email.send(message);
  expect(primary).toHaveBeenCalledTimes(1);
  expect(resend).not.toHaveBeenCalled();
  expect(backup).not.toHaveBeenCalled();
  expect(email.describe().capabilities.idempotentSend).toBeFalsy();
});

it.each([429, 503, 401])(
  "uses the last SMTP relay once after a connection timeout and HTTP %i",
  async (status) => {
    const { email, primary, resend, backup } = setup();
    primary.mockRejectedValue(
      Object.assign(new Error(), { code: "ETIMEDOUT", timeoutType: "CONNECT_TIMEOUT" }),
    );
    resend.mockResolvedValue(new Response(null, { status }));
    await email.send(message);
    expect(primary).toHaveBeenCalledTimes(1);
    expect(resend).toHaveBeenCalledTimes(1);
    expect(backup).toHaveBeenCalledTimes(1);
    expect(backup).toHaveBeenCalledWith(expect.objectContaining(message));
  },
);

it("stops on a permanent SMTP recipient refusal", async () => {
  const { email, primary, resend, backup } = setup();
  primary.mockRejectedValue(
    Object.assign(new Error(), { code: "EENVELOPE", command: "RCPT TO", responseCode: 550 }),
  );
  await expect(email.send(message)).rejects.toBeInstanceOf(EmailRecipientRejectedError);
  expect(resend).not.toHaveBeenCalled();
  expect(backup).not.toHaveBeenCalled();
});

it("stops on a permanent Resend recipient refusal", async () => {
  const { email, primary, resend, backup } = setup();
  primary.mockRejectedValue(Object.assign(new Error(), { responseCode: 451 }));
  resend.mockResolvedValue(
    Response.json({ name: "validation_error", message: "Invalid `to` address" }, { status: 422 }),
  );
  await expect(email.send(message)).rejects.toBeInstanceOf(EmailRecipientRejectedError);
  expect(backup).not.toHaveBeenCalled();
});

it("reports exhaustion without exposing transport errors", async () => {
  const { email, primary, resend, backup } = setup();
  const failure = Object.assign(new Error(message.to), { responseCode: 421 });
  primary.mockRejectedValue(failure);
  resend.mockRejectedValue(
    new TypeError("fetch failed", { cause: Object.assign(new Error(), { code: "ECONNREFUSED" }) }),
  );
  backup.mockRejectedValue(failure);
  await expect(email.send(message)).rejects.toThrow(
    /^All configured account email providers failed$/,
  );
  expect(backup).toHaveBeenCalledTimes(1);
});

it("bounds an unacknowledged send without racing another delivery", async () => {
  vi.useFakeTimers();
  const { email, primary, resend, backup } = setup();
  primary.mockReturnValue(new Promise(() => {}));
  const result = expect(email.send(message)).rejects.toThrow("could not be confirmed");
  await vi.advanceTimersByTimeAsync(6000);
  await result;
  expect(resend).not.toHaveBeenCalled();
  expect(backup).not.toHaveBeenCalled();
});

it("does not replay a lost Resend response over SMTP", async () => {
  const { email, primary, resend, backup } = setup();
  primary.mockRejectedValue(Object.assign(new Error(), { responseCode: 421 }));
  resend.mockRejectedValue(new TypeError("lost response"));
  await expect(email.send(message)).rejects.toThrow("could not be confirmed");
  expect(backup).not.toHaveBeenCalled();
});

it("logs only the accepting provider and its position", async () => {
  const { email, primary } = setup();
  const info = vi.spyOn(getLogger(), "info");
  primary.mockResolvedValue({ response: message.to, messageId: message.text });
  await email.send(message);
  expect(info.mock.calls).toEqual([
    ["account.email.accepted", { "email.provider": "smtp", "email.attempt": 1 }],
  ]);
});

it("keeps blank backup settings on the single SMTP provider", () => {
  const provider = configuredEmailProvider(
    emailProviderConfigFromEnv({
      SMTP_URL: "smtps://primary.example.com:465",
      EMAIL_FROM: "mail@example.com",
      EMAIL_FALLBACK_RESEND_API_KEY: " ",
      EMAIL_FALLBACK_SMTP_URL: "",
    }),
  );
  expect(provider?.describe().id).toBe("smtp");
});

it("does not replay after a socket timeout during SMTP DATA", async () => {
  const { email, primary, resend, backup } = setup();
  primary.mockRejectedValue(
    Object.assign(new Error(), {
      code: "ETIMEDOUT",
      timeoutType: "SOCKET_TIMEOUT",
      command: "DATA",
    }),
  );
  await expect(email.send(message)).rejects.toThrow("could not be confirmed");
  expect(resend).not.toHaveBeenCalled();
  expect(backup).not.toHaveBeenCalled();
});

it("finishes a pending handoff while draining the account sender", async () => {
  const { email, primary, resend } = setup();
  primary.mockRejectedValue(Object.assign(new Error(), { code: "ECONNREFUSED" }));
  await Promise.all([email.send(message), email.drain?.()]);
  expect(resend).toHaveBeenCalledTimes(1);
  await expect(email.send(message)).rejects.toThrow();
  expect(resend).toHaveBeenCalledTimes(1);
});
