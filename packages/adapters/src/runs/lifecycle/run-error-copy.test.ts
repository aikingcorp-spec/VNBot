import { PREPAID_COMPUTER_EXPIRED } from "@rakazo/contracts";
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
  ["an error already written in Vietnamese", PREPAID_COMPUTER_EXPIRED, PREPAID_COMPUTER_EXPIRED],
  ["an unknown fault", "Cannot read properties of undefined", "Đã có lỗi xảy ra. Hãy thử lại."],
])("explains %s in Vietnamese and leaves other languages the original", (_kind, error, body) => {
  expect(runErrorNotificationBody("vi", error)).toBe(body);
  expect(runErrorNotificationBody("en", error)).toBe(error);
});
