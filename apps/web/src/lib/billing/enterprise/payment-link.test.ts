// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import { expect, it } from "vitest";
import { paymentPath, paymentSpaceId } from "./payment-link";

it("names the Space and keeps only a safe place to return to", () => {
  expect(paymentPath("order 1", "space-1")).toBe("/billing/pay/order%201?space=space-1");
  expect(paymentPath("order-1", null)).toBe("/billing/pay/order-1");
  expect(paymentPath("order-1", "space-1", "https://example.test/")).toBe(
    "/billing/pay/order-1?space=space-1",
  );
  const [, query] = paymentPath("order-1", "space-1").split("?");
  expect(paymentSpaceId(new URLSearchParams(query))).toBe("space-1");
});
