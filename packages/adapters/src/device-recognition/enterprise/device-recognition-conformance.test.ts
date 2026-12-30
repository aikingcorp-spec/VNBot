// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import { DeviceRecognitionError } from "@rakazo/adapter-kit";
import { describe, expect, it, vi } from "vitest";
import { emulatedDeviceRecognition } from "../../providers/device-recognition/fingerprint/enterprise/emulator.js";
import { createDeviceRecognizer } from "../../providers/device-recognition/fingerprint/enterprise/recognizer.js";
import {
  deviceRecognitionContentSecurity,
  deviceRecognitionSettings,
} from "../../providers/device-recognition/fingerprint/enterprise/settings.js";

const signal = () => new AbortController().signal;
const pageUrl = "https://app.example.com/onboarding";

describe("device recognition conformance", () => {
  it("reads one recorded event as a neutral description", async () => {
    const service = emulatedDeviceRecognition();
    const occurredAt = new Date("2030-01-01T00:00:00Z");
    const id = service.record({ deviceId: "device-a", confidence: 0.97, occurredAt, pageUrl });
    await expect(service.recognizer.read(id, signal())).resolves.toEqual({
      deviceId: "device-a",
      confidence: 0.97,
      occurredAt,
      pageUrl,
      replayed: false,
    });
    const replayed = service.record({ pageUrl, replayed: true });
    await expect(service.recognizer.read(replayed, signal())).resolves.toMatchObject({
      deviceId: undefined,
      confidence: undefined,
      replayed: true,
    });
  });

  it("rejects an unknown event, a refused key, an exhausted service and an abort", async () => {
    const service = emulatedDeviceRecognition();
    await expect(service.recognizer.read("unknown", signal())).rejects.toEqual(
      new DeviceRecognitionError(404),
    );
    service.failWith(403);
    await expect(service.recognizer.read("unknown", signal())).rejects.toMatchObject({
      status: 403,
    });
    service.failWith(429);
    await expect(service.recognizer.read("unknown", signal())).rejects.toMatchObject({
      status: 429,
    });
    service.failWith("no-answer");
    const aborted = new AbortController();
    const pending = service.recognizer.read("unknown", aborted.signal);
    aborted.abort(new Error("gave up"));
    await expect(pending).rejects.toThrow("gave up");
  });

  it("sends the secret only to the region's host and keeps an event id inside its path", async () => {
    const fetchImpl = vi.fn(async (_url: unknown, _init?: RequestInit) =>
      Response.json({ event_id: "../visitors?x=1", source: "device", timestamp: 1 }),
    );
    const recognizer = createDeviceRecognizer(
      { publicKey: "public", secretKey: "secret", region: "ap" },
      fetchImpl as unknown as typeof fetch,
    );
    await recognizer.read("../visitors?x=1", signal());
    expect(String(fetchImpl.mock.calls[0]?.[0])).toBe(
      "https://ap.api.fpjs.io/v4/events/..%2Fvisitors%3Fx%3D1",
    );
    expect(fetchImpl.mock.calls[0]?.[1]).toMatchObject({
      redirect: "error",
      headers: { authorization: "Bearer secret" },
    });
  });

  it.each([
    { identification: { visitor_id: "device-a" } },
    { event_id: "different-event", source: "device", timestamp: 1 },
    { event_id: "event", source: "edge", timestamp: 1 },
  ])("rejects a response that does not describe the requested browser event", async (result) => {
    const recognizer = createDeviceRecognizer(
      { publicKey: "public", secretKey: "secret", region: "us" },
      async () => Response.json(result),
    );
    await expect(recognizer.read("event", signal())).rejects.toThrow();
  });

  it("serves a browser module that collects an event id and never holds the secret", async () => {
    const service = emulatedDeviceRecognition({
      publicKey: "public-key",
      secretKey: "secret-key",
      region: "eu",
    });
    const script = service.recognizer.browserModule;
    expect(script).not.toContain("secret-key");
    const agent = `export function start(options) {
      return { get: async () => ({ event_id: "event-for-" + options.region }) };
    }`;
    const offline = script.replace(
      "https://fpjscdn.net/v4/public-key",
      `data:text/javascript,${encodeURIComponent(agent)}`,
    );
    expect(offline).not.toBe(script);
    const { default: prepare } = await import(
      /* @vite-ignore */ `data:text/javascript,${encodeURIComponent(offline)}`
    );
    const collect = await prepare();
    await expect(collect()).resolves.toBe("event-for-eu");
  });
});

describe("device recognition settings", () => {
  const full = {
    DEVICE_RECOGNITION_PUBLIC_KEY: "public",
    DEVICE_RECOGNITION_SECRET_KEY: "secret",
    DEVICE_RECOGNITION_REGION: "eu",
  };

  it("is off without settings and refuses a partial or unsafe set", () => {
    expect(deviceRecognitionSettings({})).toBeUndefined();
    expect(deviceRecognitionContentSecurity({})).toBeUndefined();
    expect(deviceRecognitionSettings(full)).toEqual({
      publicKey: "public",
      secretKey: "secret",
      region: "eu",
    });
    for (const name of Object.keys(full)) {
      expect(() => deviceRecognitionSettings({ ...full, [name]: "" })).toThrow("together");
    }
    expect(() => deviceRecognitionSettings({ ...full, DEVICE_RECOGNITION_REGION: "mars" })).toThrow(
      "DEVICE_RECOGNITION_REGION",
    );
    expect(() =>
      deviceRecognitionSettings({ ...full, DEVICE_RECOGNITION_PUBLIC_KEY: "a/../b" }),
    ).toThrow("DEVICE_RECOGNITION_PUBLIC_KEY");
  });

  it.each([
    ["us", "https://api.fpjs.io"],
    ["eu", "https://eu.api.fpjs.io"],
    ["ap", "https://ap.api.fpjs.io"],
  ])("opens the policy to the %s host only, without the secret", (region, host) => {
    expect(
      deviceRecognitionContentSecurity({
        DEVICE_RECOGNITION_PUBLIC_KEY: "public",
        DEVICE_RECOGNITION_REGION: region,
      }),
    ).toEqual({
      scriptSrc: ["https://fpjscdn.net"],
      connectSrc: [host],
      workerSrc: ["blob:"],
    });
  });
});
