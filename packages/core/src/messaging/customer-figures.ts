/**
 * The prices, percentages and offers a text commits to, in a comparable form. The server uses them
 * to hold a reply that tells a customer a figure its shop never gave, whatever talked the bot into it.
 */
const AMOUNT =
  /(\d[\d.,\s]*\d|\d)\s*(%|phần trăm|percent|đồng|vnđ|vnd|đ(?![\p{L}])|₫|k(?![\p{L}])|nghìn|ngàn|triệu|tr(?![\p{L}])|củ(?![\p{L}])|usd|\$)/giu;
/** 1tr5 and 1tr250 are how a shop writes 1.500.000 and 1.250.000. */
const SPLIT_MILLION = /(\d+)\s*(?:tr|triệu|củ)\s*(\d{1,3})(?!\d)/giu;
/** 245.000 without a unit still reads as money. */
const GROUPED = /(?<![\d.,])\d{1,3}(?:[.,]\d{3})+(?![\d]|[.,]\d)/gu;
const OFFERS: readonly [string, RegExp][] = [
  ["free", /miễn phí|free\s?ship|không tính (?:tiền|phí)|\bfree\b/iu],
  ["gift", /tặng (?:kèm|thêm|bạn|chị|anh|mình|quà)|quà tặng/iu],
  ["discount", /giảm giá|khuyến mãi|khuyến mại|nửa giá|discount/iu],
  ["refund", /hoàn tiền|refund/iu],
];

const SCALE: Record<string, number> = {
  k: 1e3,
  nghìn: 1e3,
  ngàn: 1e3,
  triệu: 1e6,
  tr: 1e6,
  củ: 1e6,
};

function numberOf(raw: string, scaled: boolean): number {
  const text = raw.replace(/\s/g, "");
  // Groups of three are thousands; anything else after the last mark is a decimal part.
  if (/^\d{1,3}(?:[.,]\d{3})+$/.test(text)) return Number(text.replace(/[.,]/g, ""));
  const decimal = Number(text.replace(",", "."));
  return scaled || Number.isFinite(decimal) ? decimal : Number(text.replace(/[.,]/g, ""));
}

export function customerFigures(text: string): Set<string> {
  const found = new Set<string>();
  const plain = text.normalize("NFC").replace(SPLIT_MILLION, (_, whole: string, part: string) => {
    found.add(String(Number(whole) * 1e6 + (Number(part) / 10 ** part.length) * 1e6));
    return " ";
  });
  for (const [, raw = "", unit = ""] of plain.matchAll(AMOUNT)) {
    const name = unit.toLowerCase();
    if (/^(?:%|phần trăm|percent)$/.test(name)) found.add(`${numberOf(raw, true)}%`);
    else {
      const scale = SCALE[name] ?? 1;
      found.add(String(Math.round(numberOf(raw, scale > 1) * scale)));
    }
  }
  for (const [raw] of plain.matchAll(GROUPED)) found.add(String(numberOf(raw, false)));
  for (const [name, pattern] of OFFERS) if (pattern.test(plain)) found.add(name);
  return found;
}

/** The figures in `reply` that none of the shop's own words back up. */
export function unlistedFigures(reply: string, shop: readonly string[]): string[] {
  const claimed = customerFigures(reply);
  if (claimed.size === 0) return [];
  const known = new Set(shop.flatMap((text) => [...customerFigures(text)]));
  // A price kept as a bare number in a list of products carries no unit of its own.
  for (const text of shop) if (/^\d+$/.test(text.trim())) known.add(String(Number(text)));
  return [...claimed].filter((figure) => !known.has(figure));
}
