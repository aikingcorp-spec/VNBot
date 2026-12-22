import type { Socket } from "node:net";
import { createServer } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import { EmailRecipientRejectedError } from "@rakazo/adapter-kit";
import { deferred } from "@rakazo/core/test-async";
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
        sendMail: new URL(String(url)).hostname === "backup.example.com" ? backup : primary,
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

it("stops when the caller aborts, without trying a backup", async () => {
  const { email, primary, resend, backup } = setup();
  const started = deferred<void>();
  primary.mockImplementation(() => {
    started.resolve();
    return new Promise(() => undefined);
  });
  const caller = new AbortController();
  const sending = email.send(message, "job", caller.signal);
  await started.promise;
  caller.abort();
  await expect(sending).rejects.toThrow("could not be confirmed");
  expect(resend).not.toHaveBeenCalled();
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

it.each(["concurrent_idempotent_requests", "invalid_idempotent_request"])(
  "stops after a Resend idempotency conflict (%s)",
  async (name) => {
    const { email, primary, resend, backup } = setup();
    primary.mockRejectedValue(Object.assign(new Error(), { responseCode: 421 }));
    resend.mockResolvedValue(Response.json({ name }, { status: 409 }));
    await expect(email.send(message, "job")).rejects.toThrow("could not be confirmed");
    expect(backup).not.toHaveBeenCalled();
  },
);

it("leaves three seconds of the sign-in relay deadline after two slow rejections", async () => {
  vi.useFakeTimers();
  const { email, primary, resend, backup } = setup();
  primary.mockImplementation(
    () =>
      new Promise((_, reject) => {
        setTimeout(() => reject(Object.assign(new Error(), { responseCode: 421 })), 5500);
      }),
  );
  resend.mockImplementation(
    () =>
      new Promise((resolve) => {
        setTimeout(() => resolve(new Response(null, { status: 429 })), 4500);
      }),
  );
  backup.mockImplementation(() => new Promise((resolve) => setTimeout(resolve, 5500)));
  const rejected = vi.fn();
  void email.send(message).catch(rejected);
  await vi.advanceTimersByTimeAsync(12000);
  expect(backup).toHaveBeenCalledOnce();
  expect(rejected).toHaveBeenCalledWith(new Error("Account email delivery could not be confirmed"));
});

it("closes SMTP on timeout before a late DATA reply can trigger delivery", async () => {
  let peer: Socket | undefined;
  const data = deferred<Socket>();
  const server = createServer((socket) => {
    peer = socket;
    socket.on("error", () => {});
    socket.write("220 localhost ESMTP\r\n");
    socket.on("data", (chunk) => {
      const command = String(chunk);
      if (command.startsWith("DATA")) data.resolve(socket);
      else socket.write("250 ok\r\n");
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Missing test port");
    const transport = nodemailer.createTransport({
      host: "127.0.0.1",
      port: address.port,
      ignoreTLS: true,
    });
    vi.spyOn(nodemailer, "createTransport").mockReturnValue(transport as never);
    const resend = vi.fn();
    vi.stubGlobal("fetch", resend);
    const email = configuredEmailProvider({
      smtpUrl: "smtp://primary.example.com",
      from: "mail@example.com",
      fallbackResendApiKey: "fake-key",
    });
    if (!email) throw new Error("Missing account email");
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const result = expect(email.send(message)).rejects.toThrow("could not be confirmed");
    const socket = await data.promise;
    await vi.advanceTimersByTimeAsync(6000);
    await result;
    vi.useRealTimers();
    let received = "";
    socket.on("data", (chunk) => {
      received += String(chunk);
    });
    socket.write("354 go ahead\r\n");
    await delay(150);
    expect(received).not.toContain(message.text);
    expect(socket.destroyed).toBe(true);
    expect(resend).not.toHaveBeenCalled();
  } finally {
    peer?.destroy();
    server.close();
  }
});

it("aborts a stalled Resend request without replaying over SMTP", async () => {
  vi.useFakeTimers();
  const { email, primary, resend, backup } = setup();
  primary.mockRejectedValue(Object.assign(new Error(), { responseCode: 421 }));
  resend.mockImplementation(() => new Promise(() => {}));
  const result = expect(email.send(message)).rejects.toThrow("could not be confirmed");
  await vi.advanceTimersByTimeAsync(6000);
  await result;
  expect(resend.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
  expect(backup).not.toHaveBeenCalled();
});

it.each([408, 500, 502, 504])("does not replay an ambiguous HTTP %i over SMTP", async (status) => {
  const { email, primary, resend, backup } = setup();
  primary.mockRejectedValue(Object.assign(new Error(), { responseCode: 421 }));
  resend.mockResolvedValue(new Response(null, { status }));
  await expect(email.send(message)).rejects.toThrow("could not be confirmed");
  expect(backup).not.toHaveBeenCalled();
});
