// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import { vatBreakdown } from "@rakazo/contracts";

function vnd(amount: number) {
  return `${amount.toLocaleString("vi-VN")}đ`;
}

export function PrepaidPriceTerms({
  total,
  vatRatePercent,
  foundingMonths,
}: {
  total: number;
  vatRatePercent?: number;
  foundingMonths?: number;
}) {
  const tax = vatRatePercent && vatBreakdown(total, vatRatePercent);
  return (
    <>
      {tax && (
        <p>
          {vnd(tax.base)} + VAT {vatRatePercent}% ({vnd(tax.vatMinor)}) = {vnd(total)}
        </p>
      )}
      {foundingMonths && <p>Founding có giá ưu đãi {foundingMonths} tháng đầu, chỉ gói tháng</p>}
    </>
  );
}
