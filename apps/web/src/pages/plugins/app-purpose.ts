import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { PAYMENT_APPS } from "@rakazo/core";

/** What people use the best-known apps for. Catalogs describe them in English and at length. */
const PURPOSES: Record<string, MessageDescriptor> = {
  airtable: msg`Read and update tables`,
  asana: msg`Follow tasks and projects`,
  canva: msg`Find and edit designs`,
  discord: msg`Read and send messages`,
  dropbox: msg`Find and save files`,
  facebook: msg`Your shop's Page and messages`,
  figma: msg`Read designs`,
  github: msg`Code and issues`,
  gitlab: msg`Code and issues`,
  gmail: msg`Read and draft email`,
  googlecalendar: msg`See and book appointments`,
  googledocs: msg`Write and edit documents`,
  googledrive: msg`Find and save files`,
  googlesheets: msg`Read and fill in spreadsheets`,
  googleslides: msg`Write and edit presentations`,
  hubspot: msg`Customers and deals`,
  instagram: msg`Posts and messages`,
  intercom: msg`Customer conversations`,
  linear: msg`Follow tasks and projects`,
  metaads: msg`Facebook and Instagram ads`,
  notion: msg`Notes and documents`,
  outlook: msg`Read and draft email`,
  shopify: msg`Orders and products`,
  slack: msg`Read and send messages`,
  ...Object.fromEntries(PAYMENT_APPS.map((name) => [name, msg`Payments and invoices`])),
  trello: msg`Follow tasks and projects`,
  whatsappbusiness: msg`Customer conversations`,
  metadevelopertools: msg`Manage Meta apps`,
  googlesearchconsole: msg`How your site does on Google Search`,
  googleanalytics: msg`Visitors to your website`,
  bigquery: msg`Ask questions of large data`,
  googlemaps: msg`Places and directions`,
  vercel: msg`Websites and releases`,
  mailchimp: msg`Email campaigns`,
  square: msg`Payments and orders`,
  atlassian: msg`Jira tasks and Confluence pages`,
  monday: msg`Follow tasks and projects`,
  clickup: msg`Follow tasks and projects`,
  todoist: msg`Your to-do list`,
  zapier: msg`Run tasks across thousands of apps`,
  sentry: msg`Find errors in software`,
  supabase: msg`Projects and databases`,
  posthog: msg`How people use your product`,
  attio: msg`Customers and deals`,
  close: msg`Customers and deals`,
  granola: msg`Meeting notes`,
  fireflies: msg`Meeting transcripts`,
  calendly: msg`Booking links and appointments`,
  cal: msg`Booking links and appointments`,
  basecamp: msg`Follow tasks and projects`,
  webflow: msg`Edit your website`,
  jotform: msg`Create forms and read replies`,
  klaviyo: msg`Email campaigns`,
  ramp: msg`Company spending and bills`,
  mercury: msg`Bank accounts and transactions`,
  amplitude: msg`How people use your product`,
  mixpanel: msg`How people use your product`,
  neon: msg`Projects and databases`,
  netlify: msg`Websites and releases`,
  prisma: msg`Projects and databases`,
  prismapostgres: msg`Projects and databases`,
  cloudflareworkers: msg`Apps running on Cloudflare`,
  cloudflareobservability: msg`Logs of apps on Cloudflare`,
  buildkite: msg`Software build results`,
  socket: msg`Check software packages for risk`,
  tavily: msg`Search the web`,
  apify: msg`Collect data from websites`,
  dataforseo: msg`Search rankings and keywords`,
  semrush: msg`Search rankings and keywords`,
  ahrefs: msg`Search rankings and keywords`,
  gong: msg`Sales calls and transcripts`,
  resend: msg`Send email to customers`,
  launchdarkly: msg`Turn software features on and off`,
  honeycomb: msg`Watch how software runs`,
  digitalocean: msg`Servers and databases`,
  inboxzero: msg`Tidy your inbox`,
  context7: msg`Guides for programming libraries`,
  deepwiki: msg`Ask about code on GitHub`,
  firecrawl: msg`Collect data from websites`,
  huggingface: msg`Find AI models and data`,
  microsoftlearn: msg`Microsoft guides`,
  awsknowledge: msg`AWS guides`,
  cloudflaredocs: msg`Cloudflare guides`,
  googletasks: msg`Your to-do list`,
  googlechat: msg`Read and send messages`,
  composio: msg`Hundreds of apps through one connection`,
  treg: msg`Look up paid data`,
  postiz: msg`Schedule and publish social posts`,
  postizapi: msg`Schedule and publish social posts`,
  executor: msg`Use tools on your Executor server`,
  t3code: msg`Coding work in T3 Code`,
};

export function appPurpose(app: { slug: string; name: string }): MessageDescriptor | undefined {
  const key = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, "");
  return PURPOSES[key(app.slug)] ?? PURPOSES[key(app.name)];
}

/** What an app is for in the person's language, or the catalog's own words where we have none. */
export function useAppPurpose() {
  const { i18n } = useLingui();
  return (slug: string, name: string, text?: string) => {
    const purpose = appPurpose({ slug, name });
    return purpose ? i18n._(purpose) : (text ?? "");
  };
}
