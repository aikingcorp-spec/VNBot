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

function browserSettings(source: Source) {
  const publicKey = source.DEVICE_RECOGNITION_PUBLIC_KEY?.trim();
  const region = source.DEVICE_RECOGNITION_REGION?.trim();
  if (!publicKey && !region) return;
  if (!publicKey || !region) throw new Error(PARTIAL);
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
  const browser = browserSettings(source);
  if (!browser && !secretKey) return;
  if (!browser || !secretKey) throw new Error(PARTIAL);
  return { ...browser, secretKey };
}

/** What the app's Content-Security-Policy must additionally allow. It never needs the secret. */
export function deviceRecognitionContentSecurity(source: Source) {
  const browser = browserSettings(source);
  if (!browser) return;
  return {
    scriptSrc: [SCRIPT_ORIGIN],
    connectSrc: [apiOrigin(browser.region)],
    workerSrc: ["blob:"],
  };
}
