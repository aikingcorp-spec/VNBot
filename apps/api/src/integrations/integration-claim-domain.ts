import { hostSite, isPublicSuffix } from "@rakazo/core/egress";
/** A claimant who reads mail at the website's domain speaks for the app. */
export function emailMatchesWebsite(email: string, website: string): boolean {
  const domain = email.slice(email.lastIndexOf("@") + 1).toLowerCase();
  const hostname = new URL(website).hostname.toLowerCase();
  if (isPublicSuffix(domain) || isPublicSuffix(hostname) || hostSite(domain) !== hostSite(hostname))
    return false;
  const host = hostname.replace(/^www\./, "");
  return domain === host || domain.endsWith(`.${host}`) || host.endsWith(`.${domain}`);
}
