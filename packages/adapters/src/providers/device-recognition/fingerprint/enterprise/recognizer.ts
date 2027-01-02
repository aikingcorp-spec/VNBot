// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise

import type { DeviceRecognizer } from "@rakazo/adapter-kit";
import { DeviceRecognitionError } from "@rakazo/adapter-kit";
import { z } from "zod";
import { ProviderHttpError, providerHttpJson } from "../../../../network/provider-http.js";
import type { DeviceRecognitionSettings } from "./settings.js";
import { apiOrigin, SCRIPT_ORIGIN } from "./settings.js";

// docs.fingerprint.com/reference/server-api-get-event (server API v4)
const EventSchema = z.object({
  event_id: z.string(),
  source: z.literal("device"),
  timestamp: z.number().int().nonnegative(),
  url: z.string().optional(),
  replayed: z.boolean().optional(),
  identification: z
    .object({
      visitor_id: z.string().min(1),
      confidence: z.object({ score: z.number().min(0).max(1) }).optional(),
    })
    .optional(),
});

// docs.fingerprint.com/reference/js-agent-start-function
function browserModule({ publicKey, region }: DeviceRecognitionSettings) {
  return `export default async function prepare() {
  const agent = await import(${JSON.stringify(`${SCRIPT_ORIGIN}/v4/${publicKey}`)});
  const client = agent.start({ region: ${JSON.stringify(region)} });
  return async () => (await client.get({ timeout: 3000 })).event_id;
}
`;
}

export function createDeviceRecognizer(
  settings: DeviceRecognitionSettings,
  fetchImpl: typeof fetch = fetch,
): DeviceRecognizer {
  return {
    browserModule: browserModule(settings),
    async read(eventId, signal) {
      if (!eventId || eventId === "." || eventId === "..")
        throw new Error("Invalid device recognition event ID");
      const result = await providerHttpJson({
        url: `${apiOrigin(settings.region)}/v4/events/${encodeURIComponent(eventId)}`,
        headers: { accept: "application/json" },
        bearerToken: settings.secretKey,
        signal,
        fetch: fetchImpl,
      }).catch((error: unknown) => {
        if (error instanceof ProviderHttpError) throw new DeviceRecognitionError(error.status);
        throw error;
      });
      const event = EventSchema.parse(result);
      if (event.event_id !== eventId)
        throw new Error("Device recognition returned a different event");
      return {
        deviceId: event.identification?.visitor_id,
        confidence: event.identification?.confidence?.score,
        occurredAt: new Date(event.timestamp),
        pageUrl: event.url,
        replayed: event.replayed === true,
      };
    },
  };
}
