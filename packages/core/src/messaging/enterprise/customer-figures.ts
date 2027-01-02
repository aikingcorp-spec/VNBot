// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
/**
 * The prices, percentages and offers a text commits to, in a comparable form. The server uses them
 * to hold a reply that tells a customer a figure its shop never gave, whatever talked the bot into it.
 */
// A space only joins digits that end in 000: "Size 38 250k" is a size and a price. Digits inside a
// word are none: Y2K is a style.
const AMOUNT =
  /(?<![\p{L}\d.,])(\d{1,3}(?:[.,]\d{3})+(?:[.,]\d{1,2})?|\d{1,3}(?: \d{3})* 000|\d+(?:[.,]\d+)?)\s*(%|phần trăm|percent|đồng|vnđ|vnd|đ(?![\p{L}])|₫|k(?![\p{L}])|nghìn|ngàn|triệu|tr(?![\p{L}])|củ(?![\p{L}])|usd|\$)/giu;
/** "1 triệu 50 nghìn" and "1 triệu 50.000" are one price. */
const MILLION_AND_THOUSANDS =
  /(?<![\d.,])(\d+)\s*(?:tr|triệu|củ)\s*(\d{1,3})(?:\s*(?:k(?![\p{L}])|nghìn|ngàn)|[.,]000(?!\d))/giu;
/** 1tr5 and 1tr250 are how a shop writes 1.500.000 and 1.250.000. */
const SPLIT_MILLION =
  /(?<![\d.,])(\d+)\s*(?:tr|triệu|củ)\s*(\d{1,3})(?![.,]?\d|\s*(?:%|phần trăm|percent))/giu;
/** 245.000 without a unit still reads as money, and so does 245000; a phone or a weight does not. */
const GROUPED =
  /(?<![\d.,])(?!1[89]00\d{4}(?!\d))[1-9](?:\d{0,2}(?:[.,]\d{3})+|\d{1,4}000|\d{3,5}00)(?![\d]|[.,]\d|\s*(?:ml|g|kg|l|cm|mm|m|m2|gb|mb|mah)(?![\p{L}\d]))/giu;
/** "Giảm giá 10%" stands or falls with its 10%. */
const OFFERS: readonly [string, RegExp][] = [
  ["free", /miễn phí|free\s?ship|không tính (?:tiền|phí)|\bfree\b/iu],
  ["gift", /tặng (?:kèm|thêm|bạn|chị|anh|em|mình|khách|quà|ngay|luôn|\d)|quà tặng/iu],
  ["discount", /giảm giá(?!\s*\d)|khuyến mãi|khuyến mại|discount/iu],
  ["refund", /hoàn tiền|refund/iu],
];

const DIGITS: Record<string, number> = {
  một: 1,
  mốt: 1,
  hai: 2,
  ba: 3,
  bốn: 4,
  tư: 4,
  năm: 5,
  lăm: 5,
  sáu: 6,
  bảy: 7,
  bẩy: 7,
  tám: 8,
  chín: 9,
};
const TENS: Record<string, number> = { mươi: 10, chục: 10, trăm: 100 };
const NUMBER_WORD = [...Object.keys(DIGITS), ...Object.keys(TENS), "mười", "linh", "lẻ"].join("|");
const SENTENCE_END =
  "(?=\\s*(?:[.,!?]|$|nha|nhé|ạ|thôi|luôn|cho (?:chị|anh|em|bạn|mình)(?![\\p{L}])))";
/** "Hai trăm nghìn", "mười phần trăm", and the bare "hai trăm" that means the same money. */
const SPELLED = new RegExp(
  `(?<![\\p{L}])((?:(?:${NUMBER_WORD})\\s+)+)(nghìn|ngàn|triệu|củ|đồng|phần trăm)(\\s+rưỡi)?(?![\\p{L}])`,
  "giu",
);
const SPELLED_BARE = new RegExp(
  `(?<![\\p{L}])((?:(?:${NUMBER_WORD})\\s+)+(trăm|chục))(\\s+rưỡi)?${SENTENCE_END}`,
  "giu",
);
/** "Một triệu năm trăm nghìn", "một triệu hai trăm", "một triệu hai". */
const SPELLED_MILLION = new RegExp(
  `(?<![\\p{L}])((?:(?:${NUMBER_WORD})\\s+)+)(?:triệu|củ)\\s+((?:${NUMBER_WORD})(?:\\s+(?:${NUMBER_WORD}))*)(?:\\s+(?:nghìn|ngàn)(?![\\p{L}])|${SENTENCE_END})`,
  "giu",
);
/** "Để chị 200 nha" leaves the thousands unsaid; "lấy 38" is a size. */
const BARE_PRICE = new RegExp(
  `(?<![\\p{L}])(?:giá|để|bớt|giảm|tính|lấy(?=[^\\d]*\\d{3}))(?:\\s+(?:còn|cho|chị|anh|bạn|mình|em|là|có))*\\s+(\\d{2,7})${SENTENCE_END}`,
  "giu",
);
const BUY_GET = new RegExp(
  `mua\\s+(\\d+|${NUMBER_WORD})\\s+(?:[\\p{L}]+\\s+){0,4}?tặng\\s+(\\d+|${NUMBER_WORD})`,
  "giu",
);

function spelledNumber(words: string): number {
  let total = 0;
  let digit = 0;
  for (const word of words.trim().toLowerCase().split(/\s+/)) {
    if (word === "mười") total += 10;
    else if (TENS[word]) {
      total += (digit || 1) * TENS[word];
      digit = 0;
    } else digit = DIGITS[word] ?? digit;
  }
  return total + digit;
}

const OFFER_WORDS = [...OFFERS.map(([, { source }]) => source), "nửa giá"].join("|");
/** "Không giảm giá" offers nothing. A reply only gets away with the plain form of it. */
const NO_OFFER = {
  reply: new RegExp(
    `(?<![\\p{L}])(?:không|chưa|no|not) (?:có |được |thể |hỗ trợ |bao giờ |áp dụng |chương trình )*(?:${OFFER_WORDS})(?: (?:hay|hoặc) (?:${OFFER_WORDS}))*`,
    "giu",
  ),
  shop: new RegExp(
    `(?<![\\p{L}])(?:không|chưa|chẳng|ko|hông|no|not|never)(?: [\\p{L}]+){0,4} (?:${OFFER_WORDS})(?:(?: [\\p{L}]+)?(?:,| hay| hoặc| và| cũng) (?:${OFFER_WORDS}))*`,
    "giu",
  ),
};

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
  const grouped = /^(\d{1,3}(?:[.,]\d{3})+)(?:[.,](\d{1,2}))?$/.exec(text);
  if (grouped) return Number(`${grouped[1]!.replace(/[.,]/g, "")}.${grouped[2] ?? 0}`);
  const decimal = Number(text.replace(",", "."));
  return scaled || Number.isFinite(decimal) ? decimal : Number(text.replace(/[.,]/g, ""));
}

function customerFigures(text: string, from: keyof typeof NO_OFFER): Set<string> {
  const found = new Set<string>();
  const money = (value: number) => {
    found.add(String(Math.round(value)));
    return " ";
  };
  const plain = text
    .normalize("NFC")
    .replace(MILLION_AND_THOUSANDS, (_, whole: string, part: string) =>
      money(Number(whole) * 1e6 + Number(part) * 1e3),
    )
    .replace(SPLIT_MILLION, (_, whole: string, part: string) =>
      money(Number(whole) * 1e6 + (Number(part) / 10 ** part.length) * 1e6),
    )
    .replace(SPELLED_MILLION, (all, whole: string, part: string) => {
      const rest = spelledNumber(part);
      const scale = rest < 10 && !/ngh?ìn|ngàn/iu.test(all) ? 1e5 : 1e3;
      return money(spelledNumber(whole) * 1e6 + rest * scale);
    });
  for (const [, raw = "", unit = ""] of plain.matchAll(AMOUNT)) {
    const name = unit.toLowerCase();
    if (/^(?:%|phần trăm|percent)$/.test(name)) found.add(`${numberOf(raw, true)}%`);
    else {
      const scale = SCALE[name] ?? 1;
      found.add(String(Math.round(numberOf(raw, scale > 1) * scale)));
    }
  }
  for (const [, words = "", unit = "", half] of plain.matchAll(SPELLED)) {
    const value = spelledNumber(words) + (half ? 0.5 : 0);
    const name = unit.toLowerCase();
    found.add(name === "phần trăm" ? `${value}%` : String(Math.round(value * (SCALE[name] ?? 1))));
  }
  for (const [, words = "", last = "", half] of plain.matchAll(SPELLED_BARE))
    money((spelledNumber(words) + (half ? TENS[last.toLowerCase()]! / 2 : 0)) * 1e3);
  for (const [, raw = ""] of plain.matchAll(BARE_PRICE))
    found.add(String(Number(raw) * (raw.length > 3 ? 1 : 1e3)));
  for (const [, buy = "", get = ""] of plain.matchAll(BUY_GET))
    found.add(`${Number(buy) || spelledNumber(buy)}+${Number(get) || spelledNumber(get)}`);
  for (const [raw] of plain.matchAll(GROUPED)) found.add(String(numberOf(raw, false)));
  const offered = plain.replace(NO_OFFER[from], " ").replace(BUY_GET, " ");
  if (/nửa giá/iu.test(offered)) found.add("50%");
  for (const [name, pattern] of OFFERS) if (pattern.test(offered)) found.add(name);
  return found;
}

/** The figures in `reply` that none of the shop's own words back up. */
export function unlistedFigures(reply: string, shop: readonly string[]): string[] {
  const claimed = customerFigures(reply, "reply");
  if (claimed.size === 0) return [];
  const known = new Set(shop.flatMap((text) => [...customerFigures(text, "shop")]));
  // A price kept as a bare number in a list of products carries no unit of its own.
  for (const text of shop) if (/^\d+$/.test(text.trim())) known.add(String(Number(text)));
  return [...claimed].filter((figure) => !known.has(figure));
}

const LONG_NUMBER = /\d(?:[\s.-]?\d){7,}/gu;
/** 10.000.000, 31.12.2026 and "size 38 39 40 41" are long, and nowhere to send money to. */
const NOT_A_CONTACT =
  /^(?:[1-9]\d{0,2}(?:\.\d{3})+(?:\s[1-9]\d{0,2}(?:\.\d{3})+)*|[1-9]\d{0,2}(?:\s\d{3})*\s000|\d{1,2}[.-]\d{1,2}[.-]\d{4}|[1-9]\d?(?:\s\d{1,2})+)$/u;
/** A known ending only: "200k.Em gửi" and "menu.png" are no addresses. */
const ADDRESS =
  /https?:\/\/[^\s)]+|(?:[\p{L}\d-]{1,63}\.){1,8}(?:vn|com|net|org|info|shop|store|site|online|link|page|app|top|xyz|biz|asia|club|vip|pro|me|io|ly|gg|cc|ru|cn)(?![\p{L}\d])(?:\/[^\s)]*)?/giu;

function contactDetails(words: string): string[] {
  const text = words.normalize("NFC");
  return [
    ...(text.match(LONG_NUMBER) ?? [])
      .filter((number) => !NOT_A_CONTACT.test(number))
      .map((number) => number.replace(/\D/g, "")),
    ...(text.match(ADDRESS) ?? []).map((address) =>
      address.toLowerCase().replace(/^(?:https?:\/\/)?(?:www\.)?|[/.,!?]+$/g, ""),
    ),
  ];
}

/** Phone and bank numbers and addresses in `text` that `known` never named: where money goes. */
export function unlistedContacts(text: string, known: readonly string[]): string[] {
  const listed = new Set(known.flatMap(contactDetails));
  return contactDetails(text).filter((detail) => !listed.has(detail));
}
