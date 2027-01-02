// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise

import { randomBytes } from "node:crypto";
import { prepaidConfig } from "@rakazo/contracts/commerce-config.server";
import { ClientError } from "@rakazo/core";
import { secretEquals } from "@rakazo/core/node/secret-equals";
import type { PrismaClient, TrialDevice } from "@rakazo/db";
import { runAsSystem, securityRequestCaller, trialKey } from "@rakazo/db";
import { getLogger } from "@rakazo/logging";
import { publicClientIp } from "../../http/client-ip.js";
import { throttleKey } from "../../http/window-counter.js";

const COOKIE_NAME = "__Host-vnbot-trial-device";
/** The longest browsers keep a cookie. */
const COOKIE_AGE_SECONDS = 400 * 24 * 60 * 60;
const COOKIE_REFRESH_MS = 30 * 86_400_000;
const COOKIE_PATTERN =
  /(?:^|;\s*)__Host-vnbot-trial-device=([a-f0-9]{32})\.(\d{13})\.([a-f0-9]{64})(?:;|$)/;

export type TrialBrowser = {
  cookie?: string;
  setCookie: (value: string) => void;
};

function readMark(cookie: string | undefined) {
  const match = cookie?.match(COOKIE_PATTERN);
  if (!match) return;
  const [, id, timestamp, signature] = match;
  if (!id || !timestamp || !signature) return;
  const expected = trialKey("mark", `${id}.${timestamp}`);
  if (secretEquals(Buffer.from(signature, "hex"), Buffer.from(expected, "hex")))
    return { id, issuedAt: Number(timestamp) };
}

function setMark(browser: TrialBrowser, id: string) {
  const value = `${id}.${Date.now()}`;
  const signed = `${value}.${trialKey("mark", value)}`;
  browser.setCookie(
    `${COOKIE_NAME}=${signed}; Max-Age=${COOKIE_AGE_SECONDS}; Path=/; HttpOnly; Secure; SameSite=Lax`,
  );
}

export function trialNetwork(address: string | undefined) {
  const publicIp = publicClientIp(address);
  return (
    publicIp && { family: publicIp.family, key: trialKey("network", throttleKey(publicIp.ip)) }
  );
}

export function trialStart(browser?: TrialBrowser, recognized?: TrialDevice) {
  try {
    const config = prepaidConfig()?.trial.startLimits;
    if (!config) return;
    const mark = config.device && config.device.mode !== "off" && readMark(browser?.cookie);
    const newDevice =
      browser && !mark && config.device && config.device.mode !== "off"
        ? randomBytes(16).toString("hex")
        : undefined;
    const network =
      config.network && config.network.mode !== "off"
        ? trialNetwork(securityRequestCaller()?.ip)
        : undefined;
    return {
      config,
      deviceKey: mark ? trialKey("device", mark.id) : undefined,
      newDeviceKey: newDevice ? trialKey("device", newDevice) : undefined,
      network,
      recognized,
      /** A code request marks the browser, so simultaneous grants share one device. Only a grant counts. */
      markDevice: () => {
        if (!browser) return;
        const id = mark ? mark.id : newDevice;
        if (!id) return;
        try {
          setMark(browser, id);
        } catch {
          getLogger().warn("trial device mark could not be set");
        }
      },
    };
  } catch {
    getLogger().warn("trial start subject evaluation failed open");
  }
}

export async function refreshTrialMark(
  prisma: PrismaClient,
  userId: string,
  browser: TrialBrowser,
) {
  try {
    const device = prepaidConfig()?.trial.startLimits?.device;
    if (!device || device.mode === "off") return;
    const mark = readMark(browser.cookie);
    if (!mark || Date.now() - mark.issuedAt < COOKIE_REFRESH_MS) return;
    const grant = await runAsSystem("refresh an existing trial device mark", () =>
      prisma.phoneTrialGrant.findFirst({
        where: { userId, deviceKey: trialKey("device", mark.id) },
        select: { grantedAt: true },
      }),
    );
    if (grant) setMark(browser, mark.id);
  } catch {
    getLogger().warn("trial device mark refresh failed");
  }
}

export function trialLimitRefusal(reference: string) {
  return new ClientError(
    "CONFLICT",
    "A free trial has already been used here. Choose a plan or contact support.",
    "TRIAL_START_LIMIT",
    { details: { reference } },
  );
}

export function trialBrowser(context: {
  request?: Request;
  browserSessionCookie?: string;
  appendCookie?: (cookie: string) => void;
}): TrialBrowser | undefined {
  if (context.request?.headers.has("authorization") || !context.appendCookie) return;
  return { cookie: context.browserSessionCookie, setCookie: context.appendCookie };
}
