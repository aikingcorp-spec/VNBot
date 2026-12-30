import type { CollectionField } from "@rakazo/contracts";
import { expect, it } from "vitest";
import { priceOrder } from "./customer-order.js";

const shown: CollectionField[] = [
  { id: "name", name: "Tên", primary: true, type: "text" },
  { id: "price", name: "Đơn giá", type: "text" },
];
const wish = {
  items: [
    { product: "A", quantity: 2 },
    { product: "B", quantity: 3 },
  ],
};
const rows = [
  { Tên: "A", "Đơn giá": "12.345 đ" },
  { Tên: "B", "Đơn giá": 7 },
];
it("quotes only a unique visible price for each exact product", () => {
  expect(priceOrder({ shown, rows }, wish)?.total).toBe(24711);
  expect(
    priceOrder({ shown: [...shown, { id: "other", name: "Giá sỉ", type: "number" }], rows }, wish),
  ).toBeUndefined();
  expect(priceOrder({ shown: shown.slice(0, 1), rows }, wish)).toBeUndefined();
  expect(priceOrder({ shown, rows: [...rows, rows[0]!] }, wish)).toBeUndefined();
  for (const price of ["1.5 đ", "2 hoặc 3", "3 USD", "0", "12k", 1.5, 500000000]) {
    expect(
      priceOrder({ shown, rows: [{ Tên: "A", "Đơn giá": price }, rows[1]!] }, wish),
    ).toBeUndefined();
  }
});
