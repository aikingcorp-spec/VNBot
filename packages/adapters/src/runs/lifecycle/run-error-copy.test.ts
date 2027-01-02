import { PREPAID_COMPUTER_EXHAUSTED, PREPAID_COMPUTER_EXPIRED } from "@rakazo/contracts";
import { MODEL_CREDIT_CAP_REACHED_ERROR } from "@rakazo/core";
import { expect, it } from "vitest";
import { runErrorNotificationBody } from "./run-error-copy.js";

it.each([
  [
    "a provider's answer",
    "429 Too Many Requests",
    "Nhà cung cấp mô hình của bạn đang giới hạn số yêu cầu. Bạn hãy thử lại sau một lát.",
  ],
  [
    "advice the classifier leaves in English",
    MODEL_CREDIT_CAP_REACHED_ERROR,
    "Đã hết hạn mức sử dụng. Hãy liên hệ hỗ trợ để dùng tiếp.",
  ],
  ["an unknown fault", "Cannot read properties of undefined", "Đã có lỗi xảy ra. Hãy thử lại."],
])("explains %s in Vietnamese and leaves other languages the original", (_kind, error, body) => {
  expect(runErrorNotificationBody("vi", error)).toBe(body);
  expect(runErrorNotificationBody("en", error)).toBe(error);
});

it.each([
  [PREPAID_COMPUTER_EXPIRED, "Your VNBot plan has expired. Open Billing to renew it."],
  [
    PREPAID_COMPUTER_EXHAUSTED,
    "You have used all the cloud computer time in your plan. Open Billing to upgrade.",
  ],
])("keeps the prepaid refusal %s in Vietnamese only for its readers", (error, english) => {
  expect(runErrorNotificationBody("vi", error)).toBe(error);
  expect(runErrorNotificationBody(null, error)).toBe(error);
  expect(runErrorNotificationBody("en", error)).toBe(english);
});
