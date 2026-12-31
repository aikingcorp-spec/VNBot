// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import { Trans, useLingui } from "@lingui/react/macro";
import { useNow } from "@rakazo/chat-ui/hooks";
import type { BillingStatus } from "@rakazo/contracts";
import { TRIAL_START_UNAVAILABLE } from "@rakazo/contracts";
import { isBillingUnavailable } from "@rakazo/i18n/user-error";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Input,
} from "@rakazo/ui-web";
import { Phone } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { formatCredits } from "../../../lib/billing/enterprise/credits";
import { startTrialDeviceCheck } from "../../../lib/billing/enterprise/trial-device";
import { useSave } from "../../../lib/query/query";
import { useSpaceRpc } from "../../../lib/query/space-rpc";
import { errorCode, errorText } from "../../../lib/query/user-error";
import { VNBOT_SUPPORT_URL } from "../../../lib/vnbot-links";

function retryAfterSeconds(error: Error | null) {
  const data = error && "data" in error && error.data;
  return data &&
    typeof data === "object" &&
    "retryAfterSeconds" in data &&
    typeof data.retryAfterSeconds === "number"
    ? data.retryAfterSeconds
    : 0;
}

function remainingVerificationChecks(error: Error | null) {
  const data = error && "data" in error && error.data;
  if (
    data &&
    typeof data === "object" &&
    "remainingChecks" in data &&
    typeof data.remainingChecks === "number"
  )
    return data.remainingChecks;
}

function trialLimitReference(error: Error | null) {
  if (errorCode(error) !== "TRIAL_START_LIMIT") return;
  const data = error && "data" in error && error.data;
  if (data && typeof data === "object" && "reference" in data && typeof data.reference === "string")
    return data.reference;
}

type TrialTerms = { trialDays: number; cloudPricing?: BillingStatus["cloudPricing"] };
export function PhoneTrialTerms({ trialDays, cloudPricing }: TrialTerms) {
  const { i18n } = useLingui();
  if (cloudPricing?.trialCredits !== undefined)
    return (
      <>
        Dùng thử {trialDays} ngày với {formatCredits(cloudPricing.trialCredits, i18n.locale)}{" "}
        credits cho máy bot và {cloudPricing.trialStorageGB} GB lưu trữ tệp. Xác minh số điện thoại
        qua Zalo. Không cần thẻ.
      </>
    );
  if (cloudPricing)
    return (
      <>
        Dùng thử {trialDays} ngày với {cloudPricing.trialHours} giờ máy tính 2 vCPU, 4 GB RAM và{" "}
        {cloudPricing.trialStorageGB} GB lưu trữ tệp. Xác minh số điện thoại qua Zalo. Không cần
        thẻ.
      </>
    );
  return (
    <Trans>
      The {trialDays}-day Standard trial includes about 10 hours of bot work on a small bot
      computer. Verify your phone number through Zalo. No card needed.
    </Trans>
  );
}

export function PhoneTrialDialog({
  open,
  onOpenChange,
  trialDays,
  cloudPricing,
  onGranted,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  cloudPricing?: BillingStatus["cloudPricing"];
  trialDays: number;
  onGranted: () => void;
}) {
  const { t } = useLingui();
  const client = useSpaceRpc();
  const [step, setStep] = useState<"phone" | "code">("phone");
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [resendAt, setResendAt] = useState<number | null>(null);

  const [retryAt, setRetryAt] = useState(0);
  const now = useNow(open && Math.max(retryAt, resendAt ?? 0) > Date.now() ? 1000 : null);
  const secondsLeft = resendAt !== null ? Math.max(0, Math.ceil((resendAt - now) / 1000)) : 0;

  const retrySeconds = Math.max(0, Math.ceil((retryAt - now) / 1000));
  const deviceCheck = useRef<ReturnType<typeof startTrialDeviceCheck>>(undefined);
  const deviceEvent = useRef<string>(undefined);
  useEffect(() => {
    if (!open) return;
    const lifetime = new AbortController();
    deviceCheck.current = startTrialDeviceCheck(client, { open: lifetime.signal });
    return () => lifetime.abort();
  }, [open, client]);
  function waitForRetry(error: Error) {
    const seconds = retryAfterSeconds(error);
    if (seconds > 0) setRetryAt(Date.now() + seconds * 1000);
  }
  const verifySave = useSave({
    save: (input: { phone: string; code: string }, rpc) => {
      const event = deviceEvent.current;
      return rpc.billing.verifyTrialCode(event ? { ...input, deviceEvent: event } : input);
    },
    onFailed: waitForRetry,
    onSaved: () => {
      onOpenChange(false);
      onGranted();
    },
  });

  const requestSave = useSave({
    save: async (targetPhone: string, rpc) => {
      const event = await deviceCheck.current?.();
      const input = { phone: targetPhone };
      const result = await rpc.billing.requestTrialCode(
        event ? { ...input, deviceEvent: event } : input,
      );
      return { result, event };
    },
    onFailed: waitForRetry,
    onSaved: ({ result, event }) => {
      deviceEvent.current = event;
      setResendAt(Date.now() + result.resendAfterSeconds * 1000);
      setStep("code");
      setCode("");
      verifySave.reset();
    },
  });

  const reference = trialLimitReference(requestSave.error) ?? trialLimitReference(verifySave.error);
  const trialAlreadyUsed =
    errorCode(requestSave.error) === TRIAL_START_UNAVAILABLE ||
    errorCode(verifySave.error) === TRIAL_START_UNAVAILABLE;
  const pending = requestSave.pending || verifySave.pending;
  const unavailable =
    isBillingUnavailable(requestSave.error) || isBillingUnavailable(verifySave.error);
  const countdown = retrySeconds > 0 ? t`Try again in ${retrySeconds}s.` : null;
  const phoneError =
    countdown ??
    (requestSave.error && !retryAfterSeconds(requestSave.error)
      ? errorText(requestSave.error, t`Could not send verification code`)
      : null);
  const checksLeft = remainingVerificationChecks(verifySave.error);
  const codeError =
    countdown ??
    (verifySave.error && !retryAfterSeconds(verifySave.error)
      ? errorText(verifySave.error, t`Verification code is invalid or expired`)
      : phoneError);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Phone aria-hidden className="size-4 text-primary" />
            {unavailable ? (
              <Trans>Billing is not available yet</Trans>
            ) : (
              <Trans>Start {trialDays}-day free trial</Trans>
            )}
          </DialogTitle>
          <DialogDescription>
            {reference ? (
              <span role="alert">
                {t`A free trial has already been used here. Support reference: ${reference}.`}
              </span>
            ) : trialAlreadyUsed ? (
              <span role="alert">{t`This account or phone number may have already used a free trial.`}</span>
            ) : unavailable ? null : step === "phone" ? (
              <PhoneTrialTerms trialDays={trialDays} cloudPricing={cloudPricing} />
            ) : (
              <Trans>Enter the 6-digit code sent to {phone.trim()}.</Trans>
            )}
          </DialogDescription>
        </DialogHeader>

        {reference || trialAlreadyUsed ? (
          <div className="flex flex-wrap justify-end gap-2">
            <Button
              variant="outline"
              render={<a href={VNBOT_SUPPORT_URL} target="_blank" rel="noreferrer" />}
            >
              {t`Contact support`}
            </Button>
            <Button
              onClick={() => {
                requestSave.reset();
                verifySave.reset();
                onOpenChange(false);
              }}
            >
              {t`Choose a plan`}
            </Button>
          </div>
        ) : unavailable ? null : step === "phone" ? (
          <form
            className="space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              if (!retrySeconds) requestSave.run(phone.trim());
            }}
          >
            <div className="space-y-1.5">
              <label
                htmlFor="trial-phone-input"
                className="text-body-sm font-medium text-foreground"
              >
                <Trans>Phone number</Trans>
              </label>
              <Input
                id="trial-phone-input"
                type="tel"
                inputMode="tel"
                autoComplete="tel"
                placeholder="0912 345 678"
                value={phone}
                disabled={pending}
                onChange={(event) => {
                  setPhone(event.target.value);
                  setRetryAt(0);
                  requestSave.reset();
                }}
                required
              />
            </div>
            {phoneError ? (
              <p role="alert" className="text-body-sm text-destructive">
                {phoneError}
              </p>
            ) : null}
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={pending}
                onClick={() => onOpenChange(false)}
              >
                <Trans>Cancel</Trans>
              </Button>
              <Button
                type="submit"
                disabled={pending || retrySeconds > 0 || phone.trim().length < 9}
              >
                {requestSave.pending ? <Trans>Sending…</Trans> : <Trans>Send code</Trans>}
              </Button>
            </div>
          </form>
        ) : (
          <form
            className="space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              if (!retrySeconds) verifySave.run({ phone: phone.trim(), code: code.trim() });
            }}
          >
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="trial-code-input"
                  className="text-body-sm font-medium text-foreground"
                >
                  <Trans>Verification code</Trans>
                </label>
                <button
                  type="button"
                  className="text-body-sm text-muted-foreground underline underline-offset-4 hover:text-foreground"
                  disabled={pending}
                  onClick={() => {
                    setStep("phone");
                    setRetryAt(0);
                    setResendAt(null);
                    requestSave.reset();
                    verifySave.reset();
                  }}
                >
                  <Trans>Change number</Trans>
                </button>
              </div>
              <Input
                id="trial-code-input"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                placeholder="000000"
                className="font-mono text-center tracking-widest"
                value={code}
                disabled={pending}
                onChange={(event) => {
                  setCode(event.target.value.replace(/\D/g, "").slice(0, 6));
                  verifySave.reset();
                }}
                required
              />
            </div>
            {codeError ? (
              <p role="alert" className="text-body-sm text-destructive">
                {codeError}
                {checksLeft !== undefined && <> {t`Verification attempts left (${checksLeft}).`}</>}
              </p>
            ) : null}
            <div className="flex items-center justify-between gap-2">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={pending || retrySeconds > 0 || secondsLeft > 0}
                onClick={() => requestSave.run(phone.trim())}
              >
                {secondsLeft > 0 ? (
                  <Trans>Resend in {secondsLeft}s</Trans>
                ) : (
                  <Trans>Resend code</Trans>
                )}
              </Button>
              <Button
                type="submit"
                disabled={pending || retrySeconds > 0 || code.trim().length !== 6}
              >
                {verifySave.pending ? <Trans>Verifying…</Trans> : <Trans>Activate trial</Trans>}
              </Button>
            </div>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
