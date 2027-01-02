// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise

import { withAbort } from "@rakazo/core";
import { secretEquals } from "@rakazo/core/node/secret-equals";
import { createDeviceRecognizer } from "./recognizer.js";
import type { DeviceRecognitionSettings } from "./settings.js";
import { apiOrigin } from "./settings.js";

let nextEvent = 0;

interface EmulatedDeviceEvent {
  deviceId?: string;
  confidence?: number;
  occurredAt?: Date;
  pageUrl: string;
  replayed?: boolean;
}

/**
 * In-process substitute for the server API. `record` stands for a browser producing an event, and
 * `failWith` makes every read answer with that status, or never answer at all.
 */
export function emulatedDeviceRecognition(
  settings: DeviceRecognitionSettings = {
    publicKey: "offline-public",
    secretKey: "offline-secret",
    region: "eu",
  },
) {
  const events = new Map<string, unknown>();
  const reads: string[] = [];
  let failure: number | "no-answer" | undefined;
  const transport: typeof fetch = async (input, init) => {
    const url = String(input);
    const prefix = `${apiOrigin(settings.region)}/v4/events/`;
    if (!url.startsWith(prefix)) throw new Error("Unexpected emulator endpoint");
    reads.push(url);
    if (failure === "no-answer")
      return withAbort(new Promise<Response>(() => {}), init?.signal ?? undefined);
    const fail = (status: number, code: string) => Response.json({ error: { code } }, { status });
    if (failure) return fail(failure, "failed");
    if (
      !secretEquals(new Headers(init?.headers).get("authorization"), `Bearer ${settings.secretKey}`)
    )
      return fail(403, "secret_api_key_not_found");
    const event = events.get(decodeURIComponent(url.slice(prefix.length)));
    return event ? Response.json(event) : fail(404, "event_not_found");
  };
  return {
    recognizer: createDeviceRecognizer(settings, transport),
    /** Stands in for the network where the server composes its own recognizer. */
    fetch: transport,
    /** The synthetic event URLs the API read. */
    reads,
    record(event: EmulatedDeviceEvent) {
      const eventId = `offline-event-${++nextEvent}`;
      events.set(eventId, {
        event_id: eventId,
        source: "device",
        timestamp: +(event.occurredAt ?? new Date()),
        url: event.pageUrl,
        replayed: event.replayed ?? false,
        ...(event.deviceId && {
          identification: {
            visitor_id: event.deviceId,
            confidence: event.confidence === undefined ? undefined : { score: event.confidence },
          },
        }),
      });
      return eventId;
    },
    failWith(next: typeof failure) {
      failure = next;
    },
  };
}
