import { expect, it } from "vitest";
import {
  VNBOT_CATALOG_URL,
  VNBOT_DOWNLOAD_EN_URL,
  VNBOT_DOWNLOAD_URL,
  VNBOT_PRICING_URL,
  VNBOT_PRIVACY_URL,
  VNBOT_SUPPORT_URL,
  VNBOT_TERMS_URL,
  vnbotDownloadUrl,
} from "./vnbot-links";

it("preserves the public catalog, support, legal, download, and pricing destinations", () => {
  expect(VNBOT_CATALOG_URL).toBe("https://vnbot.run/kho-bot");
  expect(VNBOT_PRICING_URL).toBe("https://vnbot.run/pricing/");
  expect(VNBOT_SUPPORT_URL).toBe("https://vnbot.run/support/");
  expect(VNBOT_TERMS_URL).toBe("https://vnbot.run/dieu-khoan");
  expect(VNBOT_PRIVACY_URL).toBe("https://vnbot.run/quyen-rieng-tu");
  expect(VNBOT_DOWNLOAD_URL).toBe("https://app.vnbot.run/tai-app");
  expect(VNBOT_DOWNLOAD_EN_URL).toBe("https://app.vnbot.run/tai-app");
  expect(vnbotDownloadUrl("vi")).toBe("https://app.vnbot.run/tai-app");
  expect(vnbotDownloadUrl("en")).toBe("https://app.vnbot.run/tai-app");
});
