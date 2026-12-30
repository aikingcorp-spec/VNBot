// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import { Trans, useLingui } from "@lingui/react/macro";
import type { BillingStatus } from "@rakazo/contracts";
import { prepaidTotal, validTopUp } from "@rakazo/contracts";
import {
  Button,
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  FieldError,
  Input,
  Label,
  ToggleGroup,
  ToggleGroupItem,
} from "@rakazo/ui-web";
import { useId, useState } from "react";
import { formatCredits } from "../../../lib/billing/enterprise/credits";
import { usePaymentPath } from "../../../lib/billing/enterprise/payment-link";
import { useSave } from "../../../lib/query/query";
import { PrepaidPriceTerms } from "./PrepaidPriceTerms";

type Offer = NonNullable<BillingStatus["topUp"]>;

/** Buys computer credits beside the running plan, paid by bank transfer like a plan. */
export function CreditTopUp({ offer }: { offer: Offer }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        <Trans>Nạp thêm credits</Trans>
      </Button>
      {open ? <TopUpDialog offer={offer} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

function TopUpDialog({ offer, onClose }: { offer: Offer; onClose: () => void }) {
  const { t, i18n } = useLingui();
  const locale = i18n.locale || "vi";
  const id = useId();
  const { minCredits, maxCredits, stepCredits, vndPerCredit, vatRatePercent } = offer;
  const choices = [1, 2, 5, 10].map((times) => minCredits * times).filter((n) => n <= maxCredits);
  const [text, setText] = useState(String(minCredits));
  const credits = Number(text);
  const valid = validTopUp(offer, credits);
  const total = valid ? prepaidTotal(credits * vndPerCredit, vatRatePercent) : 0;
  const payAt = usePaymentPath();
  const order = useSave({
    save: async (amount: number, rpc) => {
      const { id: orderId } = await rpc.billing.createTopUpOrder({ credits: amount });
      window.location.assign(payAt(orderId));
    },
    failed: t`Chưa tạo được đơn nạp credits. Thử lại sau.`,
  });
  const least = formatCredits(minCredits, locale);
  const most = formatCredits(maxCredits, locale);
  const step = formatCredits(stepCredits, locale);
  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>
            <Trans>Nạp thêm credits</Trans>
          </DialogTitle>
        </DialogHeader>
        <form
          className="space-y-4"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            if (valid) order.run(credits);
          }}
        >
          <ToggleGroup
            aria-label={t`Chọn nhanh`}
            value={choices.includes(credits) ? [String(credits)] : []}
            onValueChange={([next]) => {
              if (next) setText(next);
            }}
            spacing={1}
            variant="segmented"
            className="w-full"
          >
            {choices.map((amount) => (
              <ToggleGroupItem key={amount} value={String(amount)} className="flex-1 tabular-nums">
                {formatCredits(amount, locale)}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          <div className="space-y-1">
            <Label htmlFor={id}>
              <Trans>Số credits</Trans>
            </Label>
            <Input
              id={id}
              type="number"
              inputMode="numeric"
              min={minCredits}
              max={maxCredits}
              step={stepCredits}
              value={text}
              aria-invalid={!valid}
              aria-describedby={valid ? undefined : `${id}-error`}
              onChange={(event) => setText(event.target.value)}
            />
            {valid ? null : (
              <FieldError id={`${id}-error`}>
                <Trans>
                  Nhập từ {least} đến {most}, mỗi nấc {step} credits.
                </Trans>
              </FieldError>
            )}
          </div>
          <div className="space-y-1 text-body-sm text-muted-foreground" aria-live="polite">
            {valid ? (
              <>
                <p className="text-heading2 font-medium text-foreground tabular-nums">
                  {total.toLocaleString("vi-VN")}đ
                </p>
                <PrepaidPriceTerms total={total} vatRatePercent={vatRatePercent} />
              </>
            ) : null}
            <p>
              <Trans>
                Credits đã mua không hết hạn, dùng sau khi hết credits của gói và credits được tặng.
                Cần đang có gói hoặc đang dùng thử để dùng.
              </Trans>
            </p>
          </div>
          <Button type="submit" className="w-full" disabled={!valid || order.pending}>
            <Trans>Tiếp tục thanh toán</Trans>
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
