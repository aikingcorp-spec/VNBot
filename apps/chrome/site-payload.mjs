import {
  cookieDomainAppliesToSite,
  cookieDomainCrossesExcluded,
  hostnameOf,
  mapChromeCookie,
} from "./site-policy.mjs";
import { utf8ByteLength } from "./storage.mjs";

const MAX_UPLOAD_BATCH_SITES = 15;
const MAX_UPLOAD_BATCH_BYTES = 1_500_000;
/** Keep individual serialized site payloads below the server's 600 KiB limit. */
const MAX_SINGLE_SITE_BYTES = 580 * 1024;

function candidateCookieDomains(host) {
  const clean = host.replace(/^\[|\]$/g, "");
  if (!clean) return [];
  // IPv4 / IPv6 literals and single-label hosts (e.g. localhost) have no parent cookie domains.
  if (clean.includes(":") || /^\d+(?:\.\d+){3}$/.test(clean) || !clean.includes(".")) {
    return [clean];
  }
  const labels = clean.split(".");
  const domains = [];
  for (let i = 0; i <= labels.length - 2; i += 1) {
    domains.push(labels.slice(i).join("."));
  }
  return domains;
}

/**
 * Collect all cookies (including path-scoped and parent-domain SSO cookies) applicable to
 * `siteKey` & `origin`, while strictly excluding sibling subdomains and any parent cookie whose
 * scope crosses `excludedHosts`.
 */
export async function collectCookiesForSite(siteKey, origin, excludedHosts) {
  const seen = new Map();
  const host = hostnameOf(siteKey);
  if (!host) return [];
  const isHttp = origin.startsWith("http://");
  for (const domain of candidateCookieDomains(host)) {
    try {
      const cookies = await chrome.cookies.getAll({ domain });
      for (const cookie of cookies) {
        if (!cookieDomainAppliesToSite(cookie.domain, siteKey, Boolean(cookie.hostOnly))) continue;
        if (cookieDomainCrossesExcluded(cookie.domain, excludedHosts, Boolean(cookie.hostOnly))) {
          continue;
        }
        if (cookie.secure && isHttp) continue;
        const key = `${cookie.domain}|${cookie.path}|${cookie.name}`;
        if (!seen.has(key)) seen.set(key, mapChromeCookie(cookie));
      }
    } catch {
      // A partial read could otherwise erase a saved sign-in, even when some cookies were read.
      return null;
    }
  }
  return [...seen.values()];
}

export function chunkPayloads(payloads) {
  const batches = [];
  const oversized = [];
  let current = [];
  let bytes = 0;
  for (const item of payloads) {
    const size = utf8ByteLength(item);
    if (size > MAX_SINGLE_SITE_BYTES) {
      oversized.push(item.siteKey);
      continue;
    }
    if (
      current.length > 0 &&
      (current.length >= MAX_UPLOAD_BATCH_SITES || bytes + size > MAX_UPLOAD_BATCH_BYTES)
    ) {
      batches.push(current);
      current = [];
      bytes = 0;
    }
    current.push(item);
    bytes += size;
  }
  if (current.length > 0) batches.push(current);
  return { batches, oversized };
}
