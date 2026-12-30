// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
/** Credits and credit rates as the screen's language writes them. */
export function formatCredits(credits: number, locale: string | undefined): string {
  return new Intl.NumberFormat(locale || "en", { maximumFractionDigits: 1 }).format(credits);
}
