import { i18n } from "@lingui/core";
import { ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { computerHoursOut, creditsExhausted, spendableCredits } from "@rakazo/contracts";
import {
  HOSTED_MODEL_CREDITS_REQUIRED_ERROR,
  isModelRequiredSendError,
  MODEL_ACCESS_REQUIRED_RUN_ERROR,
  MODEL_CREDITS_EXHAUSTED_ERROR,
  normalizeRunError,
  runErrorDisplay,
  runErrorFixBy,
  runErrorOffersModelFallback,
  runErrorOffersRetry,
} from "@rakazo/core";
import { translateRunError } from "@rakazo/i18n/run-error";
import { Button, Disclosure } from "@rakazo/ui-web";
import { FileIcon, RotateCw, X } from "lucide-react";
import type { RefObject } from "react";
import { Suspense, useEffect, useId, useRef, useState } from "react";
import { useBilling } from "../../../components/billing/SubscriptionGate";
import { lazyComponent } from "../../../lib/platform/preload-recovery";
import type { ModelFallbackTarget } from "./composer-model-picker";

const ModelFallbackButton = lazyComponent(() =>
  import("./composer-model-picker").then((module) => module.ModelFallbackButton),
);

export type ModelSignInRecovery = {
  name: string | null;
  /** Signed in again since the failure, so the reply can run. */
  renewed: boolean;
  onSignIn: () => void;
  /** Active subscription sign-in nearing expiry, shown calmly when no error is active. */
  expiring?: {
    name: string;
    days: number;
    onSignIn: () => void;
    onDismiss: () => void;
  } | null;
};

export type ComposerErrorProps = {
  sendError: string | null;
  /** A recoverable image/model mismatch: a warning with its two ways forward. */
  imageConfirmation?: boolean;
  onSendAsFile?: () => void;
  runError: string | null;
  runErrorId: string | null;
  runFailedAt?: string | null;
  /** The viewer's connection behind an expired sign-in, once known. */
  modelSignIn?: ModelSignInRecovery | null;
  /** Bot target for one-click backup switch+retry when the composer model picker is on. */
  modelFallback?: ModelFallbackTarget | null;
  /** Opens the composer model picker directly, when shown in this chat. */
  onSwitchModel?: () => void;
  creditsNotice?: ReturnType<typeof useComposerCreditsNotice>;
  onRunErrorPresented: (runId: string) => void;
  onOpenModels: () => void;
  onOpenConnections: () => void;
  onOpenBilling: () => void;
  onDismissError: () => void;
  /** Present while the failed reply on screen can run again. */
  onRetryRun?: () => void;
  textareaRef: RefObject<HTMLTextAreaElement | null>;
};

export function useComposerCreditsNotice() {
  const { status, spaceId } = useBilling();
  const prepaidOut = status?.computerCredits
    ? spendableCredits(status.computerCredits) === 0
    : (status?.computerUsagePercent ?? 0) >= 100;
  const kind = status?.prepaid
    ? status.access && prepaidOut
      ? "prepaid"
      : null
    : creditsExhausted(status);
  const [dismissed, setDismissed] = useState(false);
  useEffect(() => setDismissed(false), [kind, spaceId]);
  return kind && !dismissed ? { kind, dismiss: () => setDismissed(true) } : null;
}

export function ComposerError({
  sendError,
  imageConfirmation = false,
  onSendAsFile,
  runError,
  runErrorId,
  runFailedAt,
  modelSignIn,
  modelFallback,
  onSwitchModel,
  creditsNotice,
  onRunErrorPresented,
  onOpenModels,
  onOpenConnections,
  onOpenBilling,
  onDismissError,
  onRetryRun,
  textareaRef,
}: ComposerErrorProps) {
  const { t } = useLingui();
  const { status: billing, refresh: refreshBilling } = useBilling();
  const refreshBillingRef = useRef(refreshBilling);
  refreshBillingRef.current = refreshBilling;
  const refreshedCreditRunIdRef = useRef<string | null>(null);
  const canPay = billing ? (billing.canPay ?? billing.canManage) : false;
  const runErrorRef = useRef<HTMLDivElement>(null);
  const fileNoteId = useId();
  const presentedRunErrorIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (!runError || !runErrorId) return;
    const currentRunErrorId = runErrorId;
    if (presentedRunErrorIdRef.current === currentRunErrorId) return;
    let intersecting = false;
    let frame: number | undefined;
    let mutations: MutationObserver | undefined;
    function stopRechecking() {
      mutations?.disconnect();
      mutations = undefined;
      document.removeEventListener("transitionend", scheduleCheck);
      if (frame !== undefined) cancelAnimationFrame(frame);
      frame = undefined;
    }
    function cleanup() {
      stopRechecking();
      observer?.disconnect();
      document.removeEventListener("visibilitychange", recordIfPresented);
    }
    function scheduleCheck() {
      if (frame !== undefined) return;
      frame = requestAnimationFrame(() => {
        frame = undefined;
        recordIfPresented();
      });
    }
    function recordIfPresented() {
      const element = runErrorRef.current;
      if (!intersecting || !element || document.visibilityState !== "visible") return;
      if (presentedRunErrorIdRef.current === currentRunErrorId) return;
      const rect = element.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) return;
      // Without hit testing (older engines, test DOMs) an element with a box is
      // on screen, which is all this check can know.
      if (typeof document.elementFromPoint !== "function") {
        presentedRunErrorIdRef.current = currentRunErrorId;
        cleanup();
        onRunErrorPresented(currentRunErrorId);
        return;
      }
      const topElement = document.elementFromPoint(
        (Math.max(0, rect.left) + Math.min(window.innerWidth, rect.right)) / 2,
        (Math.max(0, rect.top) + Math.min(window.innerHeight, rect.bottom)) / 2,
      );
      if (topElement && (topElement === element || element.contains(topElement))) {
        presentedRunErrorIdRef.current = currentRunErrorId;
        cleanup();
        onRunErrorPresented(currentRunErrorId);
        return;
      }
      // Only watch for an occluder to move while an unseen card is in view.
      if (!mutations) {
        mutations = new MutationObserver(scheduleCheck);
        mutations.observe(document.body, { attributes: true, childList: true, subtree: true });
        document.addEventListener("transitionend", scheduleCheck);
      }
    }
    const element = runErrorRef.current;
    const observer =
      element && typeof IntersectionObserver !== "undefined"
        ? new IntersectionObserver((entries) => {
            const entry = entries.filter((entry) => entry.target === element).at(-1);
            if (!entry) return;
            intersecting = entry.isIntersecting;
            if (intersecting) recordIfPresented();
            else stopRechecking();
          })
        : null;
    document.addEventListener("visibilitychange", recordIfPresented);
    if (observer && element) observer.observe(element);
    else {
      intersecting = true;
      recordIfPresented();
    }
    return cleanup;
  }, [onRunErrorPresented, runError, runErrorId]);
  const normalizedRunError = runError
    ? normalizeRunError(runError, translateRunError, i18n.locale || "en", Date.now(), runFailedAt)
    : null;
  const rawFixBy = normalizedRunError ? runErrorFixBy(normalizedRunError) : undefined;
  const sharedFunding =
    runError === HOSTED_MODEL_CREDITS_REQUIRED_ERROR ||
    runError === MODEL_CREDITS_EXHAUSTED_ERROR ||
    runError === MODEL_ACCESS_REQUIRED_RUN_ERROR;
  const effectiveFixBy = sharedFunding && billing && !canPay ? "spaceOwner" : rawFixBy;
  const fixByLabel =
    !sendError && effectiveFixBy
      ? effectiveFixBy === "provider"
        ? t`Who can fix it: the AI provider.`
        : effectiveFixBy === "spaceOwner"
          ? t`Who can fix it: the Space owner.`
          : t`Who can fix it: you.`
      : null;
  const creditFailureRunId =
    !sendError &&
    runErrorId &&
    (normalizedRunError?.kind === "credit" ||
      normalizedRunError?.kind === "spending" ||
      normalizedRunError?.recovery === "plan")
      ? runErrorId
      : null;
  useEffect(() => {
    if (!creditFailureRunId || refreshedCreditRunIdRef.current === creditFailureRunId) return;
    refreshedCreditRunIdRef.current = creditFailureRunId;
    refreshBillingRef.current?.();
  }, [creditFailureRunId]);
  // The one action that fixes the failure; a transient one already says to try again.
  const recovery = sendError ? undefined : normalizedRunError?.recovery;
  const signIn = recovery === "signIn" ? modelSignIn : null;
  const signInSummary = signIn?.renewed
    ? t`You're signed in again.`
    : signIn?.name
      ? t`Your ${ph({ name: signIn.name })} sign-in expired.`
      : null;
  const hoursOut = recovery === "plan" && billing ? computerHoursOut(billing) : null;
  const hoursOutSummary =
    hoursOut && billing?.computerCredits
      ? t`Bạn đã dùng hết credits.`
      : hoursOut === "trial"
        ? t`Your trial's computer hours are used up.`
        : hoursOut === "cancelled_trial"
          ? t`Cancelled trials have no computer hours.`
          : hoursOut === "plan"
            ? t`This month's computer hours are used up.`
            : null;
  const canSwitchModelOnError = Boolean(
    !sendError &&
      normalizedRunError &&
      onSwitchModel &&
      runErrorOffersModelFallback(normalizedRunError),
  );
  const recoveryAction =
    recovery === "model"
      ? normalizedRunError?.kind === "credit" || normalizedRunError?.kind === "spending"
        ? canSwitchModelOnError && onSwitchModel
          ? { label: t`Switch AI`, onClick: onSwitchModel }
          : { label: t`Add a backup AI`, onClick: onOpenConnections }
        : {
            label: canSwitchModelOnError ? t`Switch model` : t`Choose a model`,
            onClick: canSwitchModelOnError && onSwitchModel ? onSwitchModel : onOpenModels,
          }
      : recovery === "connection"
        ? {
            label: normalizedRunError?.kind === "auth" ? t`Replace key` : t`Connect a model`,
            onClick: onOpenConnections,
          }
        : recovery === "signIn"
          ? signIn?.renewed
            ? null
            : { label: t`Sign in again`, onClick: signIn?.onSignIn ?? onOpenConnections }
          : hoursOut && canPay
            ? {
                label: billing?.prepaid
                  ? billing.topUp
                    ? t`Nạp thêm credits`
                    : t`Manage billing`
                  : billing?.storeManaged
                    ? t`Manage billing`
                    : hoursOut === "trial"
                      ? t`Start plan now`
                      : hoursOut === "cancelled_trial"
                        ? t`Renew plan`
                        : t`Upgrade`,
                onClick: onOpenBilling,
              }
            : canSwitchModelOnError && onSwitchModel
              ? { label: t`Switch model`, onClick: onSwitchModel }
              : null;

  const secondarySwitchAction =
    canSwitchModelOnError &&
    onSwitchModel &&
    recoveryAction &&
    recoveryAction.onClick !== onSwitchModel
      ? { label: t`Switch model`, onClick: onSwitchModel }
      : null;

  const expiring = !sendError && !runError ? modelSignIn?.expiring : null;
  const expiringSummary = expiring
    ? expiring.days <= 0
      ? t`Your ${ph({ name: expiring.name })} sign-in ends today.`
      : expiring.days === 1
        ? t`Your ${ph({ name: expiring.name })} sign-in ends tomorrow.`
        : t`Your ${ph({ name: expiring.name })} sign-in ends in ${ph({ days: expiring.days })} days.`
    : null;
  const creditsOut = !sendError && !runError && !expiring ? creditsNotice : null;
  const creditsOutSummary =
    creditsOut?.kind === "prepaid"
      ? billing?.computerCredits
        ? t`Bạn đã dùng hết credits.`
        : t`Bạn đã hết hạn mức máy Cloud.`
      : creditsOut?.kind === "plan"
        ? t`You're out of this month's included AI usage.`
        : creditsOut?.kind === "credits"
          ? t`You're out of VNBot credits.`
          : null;
  const creditsOutAction =
    creditsOut && canPay
      ? {
          label:
            creditsOut.kind === "prepaid" && billing?.topUp
              ? t`Nạp thêm credits`
              : creditsOut.kind === "credits" &&
                  billing?.canManage &&
                  billing.creditPurchasesEnabled
                ? t`Add credits`
                : t`Manage billing`,
          onClick: onOpenBilling,
        }
      : null;
  const creditsOutSwitchAction =
    creditsOut && creditsOut.kind !== "prepaid" && onSwitchModel
      ? { label: t`Switch model`, onClick: onSwitchModel }
      : null;
  const action = expiring
    ? { label: t`Sign in again`, onClick: expiring.onSignIn }
    : creditsOut
      ? (creditsOutAction ?? creditsOutSwitchAction)
      : recoveryAction;
  const secondaryAction = creditsOut
    ? creditsOutAction
      ? creditsOutSwitchAction
      : null
    : secondarySwitchAction;
  const fallbackTarget = canSwitchModelOnError ? (modelFallback ?? null) : null;
  const retryButton =
    !sendError &&
    normalizedRunError &&
    (signIn?.renewed || runErrorOffersRetry(normalizedRunError)) &&
    onRetryRun ? (
      <Button
        type="button"
        variant="outline"
        size="sm"
        data-testid="composer-error-retry"
        onClick={onRetryRun}
      >
        <RotateCw data-icon="inline-start" aria-hidden="true" />
        {t`Try again`}
      </Button>
    ) : null;
  const notice = Boolean(expiring) || Boolean(creditsOut);
  const warning = notice || (Boolean(sendError) && imageConfirmation);
  const displayRunError = !sendError ? runErrorDisplay(normalizedRunError) : null;
  const showRunErrorDetails = Boolean(
    !sendError &&
      runError &&
      !signInSummary &&
      !expiringSummary &&
      !creditsOutSummary &&
      !hoursOutSummary &&
      displayRunError?.hasMoreDetails,
  );
  return sendError || runError || notice ? (
    <div
      ref={runErrorRef}
      role={notice ? "status" : "alert"}
      data-testid={
        expiring
          ? "composer-sign-in-expiring"
          : creditsOut
            ? "composer-credits-exhausted"
            : "composer-error"
      }
      className={`mb-3 grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2 rounded-[14px] border px-4 py-2 text-body-sm animate-in fade-in-0 slide-in-from-bottom-1 duration-150 @lg/composer:flex @lg/composer:items-center motion-reduce:animate-none ${warning ? "border-warning/40 bg-warning/10 text-warning" : "border-destructive/40 bg-destructive/10 text-destructive"}`}
    >
      <div className="min-w-0 flex-1">
        {isModelRequiredSendError(sendError) ? (
          <Button
            type="button"
            variant="link"
            data-testid="composer-error-open-models"
            onClick={onOpenConnections}
            className="h-auto whitespace-normal p-0 text-left font-normal text-inherit underline underline-offset-2 hover:text-foreground"
          >
            {t`Connect a model to start a run.`}
          </Button>
        ) : (
          (sendError ??
          signInSummary ??
          expiringSummary ??
          creditsOutSummary ??
          hoursOutSummary ??
          displayRunError?.headline ??
          null)
        )}
        {hoursOut && !canPay && <> {t`Ask your organization owner or an admin.`}</>}
        {fixByLabel ? (
          <span data-testid="composer-error-owner" className="ms-1 text-muted-foreground">
            {fixByLabel}
          </span>
        ) : null}
        {warning && onSendAsFile ? (
          <div className="mt-2 flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              aria-describedby={fileNoteId}
              onClick={onSendAsFile}
            >
              <FileIcon data-icon="inline-start" aria-hidden="true" />
              {t`Send as file`}
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={onOpenModels}>
              {t`Change model`}
            </Button>
            <p id={fileNoteId} className="basis-full text-label text-muted-foreground">
              {t`The bot can use the file but won't see the picture.`}
            </p>
          </div>
        ) : null}
        {action ? (
          <>
            {" "}
            <Button
              type="button"
              variant="link"
              data-testid={
                expiring
                  ? "composer-sign-in-expiring-action"
                  : creditsOut
                    ? "composer-credits-exhausted-action"
                    : "composer-error-action"
              }
              onClick={action.onClick}
              className="h-auto whitespace-normal p-0 text-start font-medium text-inherit underline underline-offset-2 hover:text-foreground"
            >
              {action.label}
            </Button>
          </>
        ) : null}
        {secondaryAction ? (
          <Button
            type="button"
            variant="link"
            data-testid={
              creditsOut ? "composer-credits-exhausted-switch" : "composer-error-switch-model"
            }
            onClick={secondaryAction.onClick}
            className="ms-2 h-auto whitespace-normal p-0 text-start font-medium text-inherit underline underline-offset-2 hover:text-foreground"
          >
            {secondaryAction.label}
          </Button>
        ) : null}
        {showRunErrorDetails && normalizedRunError ? (
          <RunErrorDetails key={runErrorId ?? runError} details={normalizedRunError.details} />
        ) : null}
      </div>
      {fallbackTarget || retryButton ? (
        <div className="col-start-1 row-start-2 min-w-0">
          {fallbackTarget ? (
            <Suspense fallback={retryButton}>
              <ModelFallbackButton {...fallbackTarget} fallback={retryButton} />
            </Suspense>
          ) : (
            retryButton
          )}
        </div>
      ) : null}
      <Button
        type="button"
        variant="ghost"
        size="icon-xs"
        aria-label={notice ? t`Dismiss notice` : t`Dismiss error`}
        data-testid={
          expiring
            ? "composer-sign-in-expiring-dismiss"
            : creditsOut
              ? "composer-credits-exhausted-dismiss"
              : "composer-error-dismiss"
        }
        onClick={() => {
          if (expiring) {
            expiring.onDismiss();
            return;
          }
          if (creditsOut) {
            creditsOut.dismiss();
            return;
          }
          onDismissError();
          window.requestAnimationFrame(() => textareaRef.current?.focus());
        }}
        className={`col-start-2 row-start-1 shrink-0 hover:text-foreground ${warning ? "text-warning" : "text-destructive"}`}
      >
        <X size={13} strokeWidth={2} />
      </Button>
    </div>
  ) : null;
}

function RunErrorDetails({ details }: { details: string }) {
  const { t } = useLingui();
  const [open, setOpen] = useState(false);
  return (
    <Disclosure className="mt-1" summary={t`Details`} open={open} onOpenChange={setOpen}>
      {open ? (
        <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap wrap-anywhere text-label">
          {details}
        </pre>
      ) : null}
    </Disclosure>
  );
}
