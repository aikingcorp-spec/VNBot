import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";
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
};

export function appPurpose(app: { slug: string; name: string }): MessageDescriptor | undefined {
  const key = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, "");
  return PURPOSES[key(app.slug)] ?? PURPOSES[key(app.name)];
}
