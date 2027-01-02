// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import { deviceRecognitionContentSecurity } from "@rakazo/adapters/device-recognition-settings";
import { APP_CONTENT_SECURITY_POLICY } from "@rakazo/contracts/content-security-policy";
import { getLogger } from "@rakazo/logging";
import { describe, expect, it } from "vitest";
import { webServerSettings } from "../preview-middleware.js";

function policy(env: Record<string, string>) {
  return webServerSettings((name) => env[name], getLogger()).appPolicy;
}

describe("device check content security policy", () => {
  const allowed = deviceRecognitionContentSecurity({
    DEVICE_RECOGNITION_PUBLIC_KEY: "public-key",
    DEVICE_RECOGNITION_REGION: "eu",
  })!;
  const configured = {
    DEVICE_RECOGNITION_PUBLIC_KEY: "public-key",
    DEVICE_RECOGNITION_REGION: "eu",
    RAKAZO_CSP_SCRIPT_SRC: "https://cdn.example.com",
  };

  it("changes nothing for a deployment without the settings", () => {
    expect(policy({})).toBe(APP_CONTENT_SECURITY_POLICY);
  });

  it("opens only the script host and the region's API beside the operator's own origins", () => {
    const base = APP_CONTENT_SECURITY_POLICY.split("; ");
    const script = base.find((directive) => directive.startsWith("script-src "));
    const connect = base.find((directive) => directive.startsWith("connect-src "));
    expect(script).toBeDefined();
    expect(connect).toBeDefined();
    const value = policy(configured).split("; ");
    expect(value).toContain(`${script} https://cdn.example.com ${allowed.scriptSrc.join(" ")}`);
    expect(value).toContain(`${connect} ${allowed.connectSrc.join(" ")}`);
    expect(value).toContain(`worker-src 'self' ${allowed.workerSrc.join(" ")}`);
  });

  it.each([
    { DEVICE_RECOGNITION_PUBLIC_KEY: "public-key" },
    { DEVICE_RECOGNITION_REGION: "eu" },
  ] as Record<string, string>[])("keeps the default policy with only one web setting", (env) => {
    expect(policy(env)).toBe(APP_CONTENT_SECURITY_POLICY);
  });
});
