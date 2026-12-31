// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import type { MeetingConnectionProvider } from "@rakazo/adapter-kit";
import { ClientError, cancelResponseBody } from "@rakazo/core";
import { RecallMeetingProvider, recallMeetingDescriptor } from "../recall-meeting.js";

const regions = [
  { value: "ap-northeast-1", label: "Asia (Tokyo)" },
  { value: "us-east-1", label: "US East" },
  { value: "us-west-2", label: "US West" },
  { value: "eu-central-1", label: "Europe (Frankfurt)" },
];

function origin(region: string) {
  if (!regions.some(({ value }) => value === region)) {
    throw new ClientError(
      "BAD_REQUEST",
      "Choose the region shown in your account.",
      "meeting_region",
    );
  }
  return `https://${region}.recall.ai`;
}

export function recallCustomerConnection(fetcher: typeof fetch = fetch): MeetingConnectionProvider {
  const check = async (apiKey: string, region: string, signal: AbortSignal) => {
    // Filter out account data. The credential is checked by a read that creates no billable bot.
    const url = new URL("/api/v1/bot/?metadata__meetingSessionId=connection-check", origin(region));
    const response = await fetcher(url, {
      headers: { Authorization: `Token ${apiKey}` },
      signal,
      redirect: "error",
    });
    cancelResponseBody(response);
    return response.status;
  };

  return {
    settings: {
      name: "Recall.ai",
      keyLabel: "API key",
      regionLabel: "Region",
      regions: regions.map((region) => ({
        ...region,
        keyUrl: `${origin(region.value)}/dashboard/developers/api-keys`,
      })),
    },
    describe: recallMeetingDescriptor,
    open: (apiKey, region) =>
      new RecallMeetingProvider({ origin: origin(region), apiKey, fetch: fetcher }),
    async validate(apiKey, region, signal) {
      origin(region);
      if (!/^[\x21-\x7e]+$/.test(apiKey)) {
        throw new ClientError("BAD_REQUEST", "Check your API key.", "meeting_key_invalid");
      }
      const status = await check(apiKey, region, signal);
      if (status >= 200 && status < 300) return;
      if (status === 401) {
        // Recall's credentials are region-local. Use only its fixed regional hosts to distinguish
        // a working key in the wrong region from a key none of the regions recognize.
        const probes = await Promise.allSettled(
          regions
            .filter(({ value }) => value !== region)
            .map(({ value }) => check(apiKey, value, signal)),
        );
        const other = probes.flatMap((probe) =>
          probe.status === "fulfilled" ? [probe.value] : [],
        );
        if (other.some((code) => (code >= 200 && code < 300) || code === 402)) {
          throw new ClientError(
            "BAD_REQUEST",
            "Choose the region shown in your account.",
            "meeting_region",
          );
        }
        if (other.length === probes.length && other.every((code) => code === 401)) {
          throw new ClientError("BAD_REQUEST", "Check your API key.", "meeting_key_invalid");
        }
      }
      if (status === 402) {
        throw new ClientError(
          "BAD_REQUEST",
          "Top up your meeting account and try again.",
          "meeting_credit_exhausted",
        );
      }
      if (status === 429) {
        throw new ClientError(
          "TOO_MANY_REQUESTS",
          "Too many requests. Try again shortly.",
          "meeting_rate_limited",
        );
      }
      throw new ClientError(
        "SERVICE_UNAVAILABLE",
        "Could not check the connection. Try again shortly.",
        "meeting_check_unavailable",
      );
    },
  };
}
