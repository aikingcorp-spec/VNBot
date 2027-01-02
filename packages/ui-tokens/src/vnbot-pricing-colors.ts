const pricingColors = {
  "banner-start": "#1a0b14",
  "banner-middle": "#2a0c1d",
  "banner-end": "#3a0f12",
  "banner-lead": "#ffd38a",
  "banner-subtitle": "#f1e6ea",
  "banner-detail": "#ffc2d3",
  white: "#ffffff",
  "near-black": "#111111",
  gold: "#ffc83d",
  orange: "#ff7a1a",
  pink: "#ff2d6f",
  "pink-start": "#ff4f9a",
  "pink-button": "#c4124f",
  green: "#24d172",
  lime: "#d8ff5c",
  mint: "#7cf29a",
  "green-button": "#0a1f12",
};
const pricingDarkColors = {
  background: "#08090a",
  ink: "#f3f5f2",
  muted: "#9aa39e",
  card: "#111413",
  surface: "#181c1a",
  "green-ink": "#3be487",
  "pink-ink": "#ff5c8f",
};
const pricingLightColors = {
  background: "#f6f7f4",
  ink: "#0f1411",
  muted: "#5b6560",
  card: "#ffffff",
  surface: "#f3f5f1",
  "green-ink": "#0e783d",
  "pink-ink": "#c4124f",
} satisfies typeof pricingDarkColors;

function renderPricingColors(selector: string, colors: Record<string, string>) {
  const lines = Object.entries(colors).map(([name, color]) => `  --pricing-${name}: ${color};`);
  return `${selector} {\n${lines.join("\n")}\n}`;
}

export function renderVnbotPricingCss(): string[] {
  return [
    renderPricingColors(".pricing-showcase", { ...pricingColors, ...pricingDarkColors }),
    renderPricingColors('[data-theme="light"] .pricing-showcase', pricingLightColors),
  ];
}
