// The plans as VNBot Cloud shows them: same settings, wording, layout and stylesheet as
// apps/web PricingShowcase.tsx. Three price states are rendered; app.js shows the current one.
import { readFileSync } from "node:fs";
import { esc } from "./html.mjs";

const root = new URL("../../../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");

const words = {
  vi: {
    trial: "Dùng thử miễn phí",
    start: "Dùng thử",
    choose: "Chọn gói",
    forDays: (n) => `trong ${n} ngày`,
    month: "/ tháng",
    year: "/ năm",
    daily: (x) => `≈ ${x}/ngày`,
    save: (x) => `Tiết kiệm ${x} so với 12 tháng theo giá niêm yết`,
    founding: (n) => `Giá Founding trong ${n} tháng đầu`,
    popular: "Phổ biến nhất",
    credits: "Credits máy bot",
    monthlyCredits: (n) => `${n} mỗi tháng`,
    yearly: "Ưu đãi gói năm",
    twoMonths: (extra) => (extra ? `Tặng 2 tháng + giảm thêm ${extra}%` : "Tặng 2 tháng"),
    members: "Thành viên",
    storage: "Lưu trữ",
    compare: "So sánh các gói",
    monthly: "Hằng tháng",
    annual: "Hằng năm",
    clock: ["Ngày", "Giờ", "Phút", "Giây"],
    clockLabel: "Đếm ngược ưu đãi Founding",
    lead: "Ưu đãi Founding",
    title: "Chọn gói VNBot",
    ends: "Kết thúc ngày",
    vat: (n) => `Giá chưa gồm VAT (+${n}%).`,
    fineFounding: (n) => `Giá Founding áp dụng cho ${n} tháng đầu của gói tháng, khi còn suất.`,
    fine: "Quét mã QR để chuyển khoản. VNBot không tự động trừ tiền. VNBot Cloud chạy bot bằng AI bạn kết nối. Gói Cloud không kèm mô hình AI.",
    yes: "Có",
    no: "Không có",
  },
  en: {
    trial: "Free trial",
    start: "Start trial",
    choose: "Choose",
    forDays: (n) => `for ${n} days`,
    month: "/ month",
    year: "/ year",
    daily: (x) => `≈ ${x} per day`,
    save: (x) => `Save ${x} compared with 12 monthly payments at list price`,
    founding: (n) => `Founding price for the first ${n} months`,
    popular: "Most popular",
    credits: "Bot computer credits",
    monthlyCredits: (n) => `${n} per month`,
    yearly: "Yearly offer",
    twoMonths: (extra) => (extra ? `2 months free + extra ${extra}% off` : "2 months free"),
    members: "Members",
    storage: "Storage",
    compare: "Compare plans",
    monthly: "Monthly",
    annual: "Yearly",
    clock: ["Days", "Hours", "Minutes", "Seconds"],
    clockLabel: "Founding offer countdown",
    lead: "Founding offer",
    title: "Choose your VNBot plan",
    ends: "Ends on",
    vat: (n) => `Prices exclude VAT (+${n}%).`,
    fineFounding: (n) =>
      `Founding price for the first ${n} months on monthly plans, while places last.`,
    fine: "Pay by QR bank transfer. No automatic charges. VNBot Cloud runs bots using the AI you connect. The plan does not include an AI model.",
    yes: "Included",
    no: "Excluded",
  },
};

const memberLimit = { standard: 5, pro: 20 };
const when = (state, now, body) =>
  `<pricing-state data-when="${state}"${state === now ? "" : " hidden"}>${body}</pricing-state>`;

/** Whole credits in an allowance, as the app counts them. */
export const planCredits = (prepaid, terms) =>
  prepaid.creditCents
    ? Math.floor((terms.computerAllowanceCents / prepaid.creditCents).toFixed(6))
    : undefined;

function offer(prepaid) {
  const founding = prepaid.founding;
  return founding && Date.parse(founding.endsAt) > Date.now() ? founding : undefined;
}

export function pricingBanner(t, prepaid, copy) {
  const w = words[t.lang];
  const banner = copy?.banner ?? {};
  const founding = offer(prepaid);
  const date = founding
    ? new Date(founding.endsAt).toLocaleDateString(t.lang === "vi" ? "vi-VN" : "en-GB", {
        timeZone: "Asia/Ho_Chi_Minh",
      })
    : "";
  return `<header class="pricing-banner"><div>
    ${founding ? `<p class="pricing-lead" data-founding="${esc(founding.endsAt)}">${esc(banner.lead ?? w.lead)}</p>` : ""}
    <h1>${esc(banner.title ?? w.title)}</h1>
    ${banner.subtitle ? `<p class="pricing-subtitle">${esc(banner.subtitle)}</p>` : ""}
  </div>${
    founding
      ? `<div role="timer" aria-label="${esc(w.clockLabel)}" class="pricing-clock" data-founding="${esc(founding.endsAt)}">${w.clock.map((label) => `<div><strong data-clock>--</strong><span>${esc(label)}</span></div>`).join("")}<p>${esc(banner.endsLabel ?? w.ends)} ${esc(date)}</p></div>`
      : ""
  }</header>`;
}

export function pricingPlans(t, prepaid, copy, { start, planUrl, heading = "h2", title }) {
  const w = words[t.lang];
  const founding = offer(prepaid);
  const state = founding ? "founding" : "month";
  const vnd = (n) => `${n.toLocaleString("vi-VN")}đ`;
  const count = (n) => n.toLocaleString(t.lang === "vi" ? "vi-VN" : "en-US");
  const daily = (monthly) => {
    const day = Math.floor(monthly / 30);
    return vnd(
      day >= 5000 ? Math.round(day / 1000) * 1000 : day >= 100 ? Math.round(day / 100) * 100 : day,
    );
  };
  const plans = ["standard", "pro"].map((tier) => {
    const terms = prepaid[tier];
    const extra = terms.annualExtraDiscountPercent ?? 0;
    const list = terms.monthlyVnd;
    const yearly = Math.round((list * 10 * (100 - extra)) / 100);
    const states = [
      ["month", list, list],
      ["year", yearly, list * 12],
      ...(founding ? [["founding", founding.monthlyVnd[tier], list]] : []),
    ];
    return { tier, terms, extra, states };
  });
  const rows = [
    {
      label: w.yearly,
      values: Object.fromEntries(plans.map((p) => [p.tier, w.twoMonths(p.extra)])),
      accent: ["standard", "pro"],
    },
    ...(copy?.rows ?? []),
    {
      label: w.members,
      values: {
        trial: count(memberLimit.standard),
        standard: count(memberLimit.standard),
        pro: count(memberLimit.pro),
      },
      accent: ["pro"],
    },
    {
      label: w.storage,
      values: Object.fromEntries(
        ["trial", "standard", "pro"].map((tier) => [tier, `${count(prepaid[tier].storageGB)} GB`]),
      ),
      accent: ["standard", "pro"],
    },
  ];
  const starts = rows.map((row, i) => row.group && row.group !== rows[i - 1]?.group);
  const span = 7 + rows.length + starts.filter(Boolean).length;
  const value = (v) =>
    typeof v === "boolean"
      ? `<span class="pricing-chip" data-included="${v}"><svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${v ? "M20 6 9 17l-5-5" : "M18 6 6 18M6 6l12 12"}"/></svg><span class="sr-only">${v ? w.yes : w.no}</span></span>`
      : null;

  function card(tier, name, body, credits) {
    const text = copy?.tiers?.[tier] ?? {};
    const badge = text.badge ?? (tier === "standard" ? w.popular : "");
    const id = { trial: "plan-trial", standard: "plan-starter", pro: "plan-team" }[tier];
    return `<article class="pricing-card" id="${id}" data-tier="${tier}" style="--plan-row-count:${span}">
      <div class="pricing-card-hero">
        <div class="pricing-name"><h3>${esc(name)}</h3>${badge ? `<span class="pricing-badge">${esc(badge)}</span>` : ""}</div>
        <p class="pricing-tag">${esc(text.tagline ?? "")}</p>
        ${body(text.note ? esc(text.note) : "")}
      </div>
      ${credits === undefined ? "" : `<div class="pricing-row pricing-usage"><span>${esc(w.credits)}</span><strong>${esc(credits)}</strong></div>`}
      ${rows
        .map((row, i) => {
          const v = row.values[tier];
          return `${starts[i] ? `<p class="pricing-group">${esc(row.group)}</p>` : ""}<div class="pricing-row"><span>${esc(row.label)}</span>${value(v) ?? `<strong data-accent="${tier !== "trial" && Boolean(row.accent?.includes(tier))}">${esc(v ?? "—")}</strong>`}</div>`;
        })
        .join("")}
    </article>`;
  }

  const trialCredits = planCredits(prepaid, prepaid.trial);
  const trial = card(
    "trial",
    w.trial,
    (note) => `<p class="pricing-old"></p>
        <p class="pricing-price"><strong>0đ</strong><span>${esc(w.forDays(prepaid.trial.days))}</span></p>
        <p class="pricing-note">${note}</p>
        <a class="pricing-action" href="${esc(start)}">${esc(w.start)}</a>`,
    trialCredits === undefined ? undefined : count(trialCredits),
  );
  const paid = plans.map(({ tier, terms, states }) => {
    const name = tier === "standard" ? "Standard" : "Pro";
    const credits = planCredits(prepaid, terms);
    const each = (body) => states.map(([s, price, list]) => when(s, state, body(s, price, list))).join("");
    return card(
      tier,
      name,
      (note) => `<p class="pricing-old">${each((_, price, list) => (list > price ? `<s>${vnd(list)}</s>` : ""))}</p>
        <p class="pricing-price">${each((s, price) => `<strong>${vnd(price)}</strong><span>${s === "year" ? w.year : w.month}</span>`)}</p>
        <p class="pricing-note">${each((s, price, list) =>
          [
            esc(w.daily(daily(s === "year" ? price / 12 : price))),
            s === "year" ? `<br>${esc(w.save(vnd(list - price)))}` : "",
            s === "founding" ? `<br>${esc(w.founding(founding.months))}` : "",
          ].join(""),
        )} ${note}</p>
        <a data-plan-cta class="pricing-action" href="${esc(planUrl(tier === "pro" ? "team" : "starter"))}">${esc(w.choose)} ${name}${each((_, price, list) => (list > price ? `<span class="pricing-discount">−${Math.min(99, Math.round((1 - price / list) * 100))}%</span>` : ""))}</a>`,
      credits === undefined ? undefined : w.monthlyCredits(count(credits)),
    );
  });
  const rates = prepaid.vatRates ?? [];
  const now = Date.now();
  const vat = rates
    .map((rate, i) => {
      const from = Date.parse(rate.effectiveAt);
      const until = rates[i + 1] ? Date.parse(rates[i + 1].effectiveAt) : Infinity;
      return `<span data-vat-from="${from}" data-vat-until="${until}"${now < from || now >= until ? " hidden" : ""}>${esc(w.vat(rate.ratePercent))}</span> `;
    })
    .join("");
  const comparison = copy?.comparison;
  return `<div class="pricing-heading"><${heading}>${esc(title ?? w.compare)}</${heading}>
    <div class="pricing-toggle" role="group" aria-label="${esc(w.monthly)} / ${esc(w.annual)}"><button type="button" data-billing="month" aria-pressed="true">${esc(w.monthly)}</button><button type="button" data-billing="year" aria-pressed="false">${esc(w.annual)} <span class="pricing-save">${esc(w.twoMonths(plans[0].extra))}</span></button></div></div>
  <div class="pricing-grid" data-pricing${founding ? ` data-pricing-founding="${esc(founding.endsAt)}"` : ""}>${trial}${paid.join("")}</div>
  ${comparison ? `<div class="pricing-comparison">${comparison.text ? `<span>${esc(comparison.text)}</span>` : ""}${comparison.highlight ? `<strong>${esc(comparison.highlight)}</strong>` : ""}</div>` : ""}
  <p class="pricing-fine">${vat}${founding ? `<span data-founding="${esc(founding.endsAt)}">${esc(w.fineFounding(founding.months))}</span> ` : ""}${esc(w.fine)}</p>`;
}

/** The app's own stylesheet and colors, with its light theme folded into light-dark(). */
export function pricingStyles() {
  const tokens = read("packages/ui-tokens/src/tokens.css");
  const block = (selector) => {
    const from = tokens.indexOf(`\n${selector} {`);
    if (from < 0) throw new Error(`Missing ${selector} in tokens.css`);
    const body = tokens.slice(tokens.indexOf("{", from) + 1, tokens.indexOf("}", from));
    return new Map([...body.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
  };
  const dark = block(".pricing-showcase");
  const light = block('[data-theme="light"] .pricing-showcase');
  const colors = [...dark]
    .map(([name, value]) => `${name}:${light.has(name) ? `light-dark(${light.get(name)},${value})` : value}`)
    .join(";");
  return `.pricing-showcase{display:grid;${colors}}
:where(.pricing-showcase) p{margin:0}:where(.pricing-showcase) h1{margin:0}:where(.pricing-showcase) h2{margin:0}:where(.pricing-showcase) h3{margin:0}
${read("apps/web/src/components/billing/enterprise/pricing-showcase.css")}`;
}
