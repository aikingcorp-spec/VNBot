// Puts the configured trial and plan terms into the page copy.
import { planCredits } from "./pricing-showcase.mjs";

export function applyPlanTerms(languages, prepaid) {
  const {trial} = prepaid;
  for (const t of languages) {
    const isVi = t.lang === "vi";
    const price = amount => amount.toLocaleString(isVi ? "vi-VN" : "en-US") + "đ";
    const pr = t.pages.pricing;
    t.hero.startNote = isVi ? `${trial.days} ngày miễn phí · Không cần thẻ` : `${trial.days} days free · No card needed`;
    t.closing.sub = t.pages.ctaBand.sub = t.closing.sub.replace("7", trial.days);
    pr.yearlyNote = isVi ? "tặng 2 tháng" : "2 months free";
    pr.trial.items[0] = t.hero.startNote;
    pr.trial.items[2] = isVi
      ? `${planCredits(prepaid, trial) ?? ""} credits máy bot và ${trial.storageGB} GB lưu trữ`.trim()
      : `${planCredits(prepaid, trial) ?? ""} bot computer credits and ${trial.storageGB} GB of storage`.trim();
    for (const item of pr.faq) item.a = item.a.replace(/7(?= ngày|-day)/, trial.days);
    for (const plan of pr.plans) {
      if (plan.key !== "starter" && plan.key !== "team") continue;
      const tier = plan.key === "starter" ? "standard" : "pro";
      const terms = prepaid[tier];
      plan.name = tier === "standard" ? "Standard" : "Pro";
      plan.monthlyVnd = terms.monthlyVnd;
      plan.price = price(terms.monthlyVnd);
      plan.priceYear = price(terms.monthlyVnd * 10);
      plan.ctaLabel = (isVi ? "Chọn " : "Choose ") + plan.name;
      plan.points = [
        ...(planCredits(prepaid, terms) === undefined ? [] : [isVi ? `${planCredits(prepaid, terms).toLocaleString("vi-VN")} credits máy bot mỗi tháng` : `${planCredits(prepaid, terms).toLocaleString("en-US")} bot computer credits per month`]),
        isVi ? `${terms.storageGB} GB lưu trữ tệp` : `${terms.storageGB} GB file storage`,
      ];
    }
  }
}
