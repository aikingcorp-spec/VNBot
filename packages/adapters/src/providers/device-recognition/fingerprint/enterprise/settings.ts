// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
// The web server loads this file on its own, so it has no runtime imports.

const API_ORIGINS = {
  us: "https://api.fpjs.io",
  eu: "https://eu.api.fpjs.io",
  ap: "https://ap.api.fpjs.io",
} as const;

export const SCRIPT_ORIGIN = "https://fpjscdn.net";

export interface DeviceRecognitionSettings {
  publicKey: string;
  secretKey: string;
  region: keyof typeof API_ORIGINS;
}

type Source = Record<string, string | undefined>;

const PARTIAL =
  "Set DEVICE_RECOGNITION_PUBLIC_KEY, DEVICE_RECOGNITION_SECRET_KEY and DEVICE_RECOGNITION_REGION together";
// The public key becomes part of a script address.
const PUBLIC_KEY = /^[A-Za-z0-9_-]+$/;

function isRegion(value: string): value is DeviceRecognitionSettings["region"] {
  return Object.hasOwn(API_ORIGINS, value);
}

function readBrowserSettings(source: Source) {
  return {
    publicKey: source.DEVICE_RECOGNITION_PUBLIC_KEY?.trim(),
    region: source.DEVICE_RECOGNITION_REGION?.trim(),
  };
}

function browserSettings(publicKey: string, region: string) {
  if (!PUBLIC_KEY.test(publicKey)) throw new Error("DEVICE_RECOGNITION_PUBLIC_KEY is not a key");
  if (!isRegion(region)) throw new Error("DEVICE_RECOGNITION_REGION must be us, eu or ap");
  return { publicKey, region };
}

export function apiOrigin(region: DeviceRecognitionSettings["region"]) {
  return API_ORIGINS[region];
}

/** All three settings, or nothing when the deployment configured none. */
export function deviceRecognitionSettings(source: Source): DeviceRecognitionSettings | undefined {
  const secretKey = source.DEVICE_RECOGNITION_SECRET_KEY?.trim();
  const { publicKey, region } = readBrowserSettings(source);
  if (!publicKey && !region && !secretKey) return;
  if (!publicKey || !region || !secretKey) throw new Error(PARTIAL);
  return { ...browserSettings(publicKey, region), secretKey };
}

/** What the app's Content-Security-Policy must additionally allow. It never needs the secret. */
export function deviceRecognitionContentSecurity(source: Source) {
  const { publicKey, region } = readBrowserSettings(source);
  if (!publicKey || !region) return;
  const browser = browserSettings(publicKey, region);
  return {
    scriptSrc: [SCRIPT_ORIGIN],
    connectSrc: [apiOrigin(browser.region)],
    workerSrc: ["blob:"],
  };
}
