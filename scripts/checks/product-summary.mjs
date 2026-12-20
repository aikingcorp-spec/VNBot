// Match integration announcements, leaving technical terms such as "upstream proxy" alone.
export function checkProductSummary(text) {
  const words = text
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replaceAll("đ", "d")
    .replace(/[^a-z0-9]+/g, " ");
  const imported =
    /\b(?:pull(?:ed|ing)?|merg(?:ed?|ing)|sync(?:ed|ing)?|import(?:ed|ing)?|port(?:ed|ing)?|(?:upgrad|updat|rebas|integrat)(?:ed?|ing)|keo|nhap|dong bo|cap nhat|nang cap)\b(?: \w+){0,8} (?:upstream(?! (?:proxy|api|server|response|request)\b)|rakazo)\b/;
  if (
    imported.test(words) ||
    /\bupstream (?:adapted|sync|merge|pull|upgrade|update|import|v?\d+)\b/.test(words)
  )
    return "Describe the VNBot behavior or fix in the commit and pull request. Keep source revisions in the maintenance ledger.";
}
