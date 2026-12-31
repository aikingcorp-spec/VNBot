// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import type { DeviceRecognizer } from "@rakazo/adapter-kit";
import { DeviceRecognitionError } from "@rakazo/adapter-kit";
import type { DeviceRecognitionSettings } from "@rakazo/adapters/device-recognition-settings";
import { prepaidConfig } from "@rakazo/contracts/commerce-config.server";
import { deadlineSignal, withAbort } from "@rakazo/core";
import type { PrismaClient, TrialDevice } from "@rakazo/db";
import { claimTrialDeviceEvent, trialKey } from "@rakazo/db";
import { getLogger } from "@rakazo/logging";
import type { Hono } from "hono";

export const TRIAL_DEVICE_SCRIPT_PATH = "/api/trial-device.js";
/** Longer than a verification code lives, so the event sent with the code request still counts. */
const TRIAL_DEVICE_EVENT_MAX_AGE_MS = 15 * 60_000;
const EVENT_CLOCK_SKEW_MS = 30_000;
const READ_TIMEOUT_MS = 3_000;
const EVENT_ID = /^(?=.*[A-Za-z0-9])[A-Za-z0-9._-]{1,64}$/;

function deviceLayer() {
  const layer = prepaidConfig()?.trial.startLimits?.recognized;
  if (layer && layer.mode !== "off") return layer;
}

/**
 * Turns the event id a browser sent into the device to count a trial against. It never refuses
 * and never throws: whatever goes wrong, the trial continues with the device unknown.
 */
export function createTrialDeviceCheck(deps: {
  prisma: PrismaClient;
  recognizer: DeviceRecognizer;
  /** The origins this deployment serves the app from. */
  origins: readonly string[];
  timeoutMs?: number;
}) {
  const origins = new Set(deps.origins.map((origin) => new URL(origin).origin));

  async function accept(
    userId: string,
    eventId: string,
    minConfidence: number,
  ): Promise<TrialDevice> {
    const signal = deadlineSignal(deps.timeoutMs ?? READ_TIMEOUT_MS);
    const event = await withAbort(deps.recognizer.read(eventId, signal), signal);
    if (event.replayed) return { skipped: "replayed" };
    const age = Date.now() - +event.occurredAt;
    if (!Number.isFinite(age) || age < -EVENT_CLOCK_SKEW_MS || age >= TRIAL_DEVICE_EVENT_MAX_AGE_MS)
      return { skipped: "stale" };
    if (
      !event.pageUrl ||
      !URL.canParse(event.pageUrl) ||
      !origins.has(new URL(event.pageUrl).origin)
    )
      return { skipped: "origin" };
    if (!event.deviceId || event.confidence === undefined || event.confidence < minConfidence)
      return { skipped: "low-confidence" };
    const claimed = await claimTrialDeviceEvent(deps.prisma, {
      eventKey: trialKey("event", eventId),
      userId,
      expiresAt: new Date(+event.occurredAt + TRIAL_DEVICE_EVENT_MAX_AGE_MS),
    });
    return claimed ? { key: trialKey("recognized", event.deviceId) } : { skipped: "reused" };
  }

  return {
    mount(app: Hono) {
      app.get(TRIAL_DEVICE_SCRIPT_PATH, (c) => {
        if (!deviceLayer()) return c.notFound();
        return c.body(deps.recognizer.browserModule, 200, {
          "cache-control": "no-store",
          "content-type": "text/javascript; charset=utf-8",
          "x-content-type-options": "nosniff",
        });
      });
    },
    /** The script the phone step should load, or null while devices are not checked. */
    script: () => (deviceLayer() ? TRIAL_DEVICE_SCRIPT_PATH : null),
    /** Call outside any transaction: it waits on the recognition service. */
    async recognize(userId: string, eventId: string | undefined): Promise<TrialDevice | undefined> {
      try {
        const layer = deviceLayer();
        if (!layer) return;
        if (!eventId || !EVENT_ID.test(eventId)) return { skipped: "missing" };
        return await accept(userId, eventId, layer.minConfidence);
      } catch (error) {
        // Only the status: an error's message can quote what the service answered.
        getLogger().warn("trial device recognition unavailable", {
          "trial.status": error instanceof DeviceRecognitionError ? error.status : undefined,
        });
        return { skipped: "unavailable" };
      }
    },
  };
}

export type TrialDeviceCheck = ReturnType<typeof createTrialDeviceCheck>;

/** Absent when the deployment configured no recognition service. */
export async function configuredTrialDeviceCheck(
  env: {
    deviceRecognition?: DeviceRecognitionSettings;
    webOrigin: string;
    extraAuthOrigins: readonly string[];
  },
  prisma: PrismaClient,
) {
  if (!env.deviceRecognition) return;
  const { createDeviceRecognizer } = await import("@rakazo/adapters/device-recognition");
  return createTrialDeviceCheck({
    prisma,
    recognizer: createDeviceRecognizer(env.deviceRecognition),
    origins: [env.webOrigin, ...env.extraAuthOrigins],
  });
}
