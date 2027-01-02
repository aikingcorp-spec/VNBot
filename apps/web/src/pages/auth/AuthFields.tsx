import { Trans } from "@lingui/react/macro";
import { IDENTITY_EXCHANGE_REJECTED } from "@rakazo/contracts";
import { errorCode, MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from "@rakazo/core";
import { Button, Input, Label } from "@rakazo/ui-web";
import { LanguageSwitch } from "../../components/LanguageSwitch";
import { VnbotWordmark } from "../../components/VnbotWordmark";
import { WindowChrome } from "../../components/WindowChrome";
import { desktopBridge, windowChromeKind } from "../../lib/platform/desktop";
import { authErrorText } from "../../lib/query/user-error";
import { VNBOT_COMMUNITY_URL, VNBOT_CONTACT_URL } from "../../lib/vnbot-links";

// off-scale: the approved sign-in form uses 16px input text to avoid mobile Safari focus zoom.
export const fieldClass = "mt-2 rounded-xl bg-muted px-4 text-[16px]/6";
export const linkClass =
  "font-medium text-link underline underline-offset-4 hover:decoration-2 rounded-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50";
// off-scale: the approved 0.3.9 sign-in button uses 16px type.
export const submitClass = "mt-3 w-full rounded-xl text-[16px]/6";

export function codeErrorStatus(error: unknown): unknown {
  return error && typeof error === "object" && "status" in error ? error.status : undefined;
}

export function codeErrorText(error: unknown, fallback: string): string {
  return authErrorText({ code: errorCode(error), status: codeErrorStatus(error) }, fallback);
}

/** Why the code was not sent. A refusal here is not a used-up code, so it never asks for a new one. */
export function sendCodeErrorText(error: unknown, fallback: string): string {
  return errorCode(error) === IDENTITY_EXCHANGE_REJECTED
    ? fallback
    : codeErrorText(error, fallback);
}

export function AuthFrame({
  title,
  subtitle,
  surface = false,
  leading,
  onSubmit,
  notInvited = false,
  children,
}: {
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  surface?: boolean;
  leading?: React.ReactNode;
  onSubmit: (event: React.FormEvent) => void;
  /** The invite list refused the address: point the person to where approval happens. */
  notInvited?: boolean;
  children: React.ReactNode;
}) {
  const desktop = desktopBridge();
  const server = desktop?.server;
  const hasWindowChrome = windowChromeKind(desktop) !== "none";
  return (
    <div
      className="relative flex min-h-full flex-col bg-background text-foreground"
      data-rakazo-surface="auth"
    >
      {hasWindowChrome ? (
        <div className="app-drag flex items-center gap-2 px-5 py-[18px]">
          <WindowChrome />
        </div>
      ) : null}
      <LanguageSwitch className="absolute end-5 top-4 max-sm:end-3 max-sm:top-3" />
      <div
        className={`mx-auto flex w-full flex-1 flex-col items-center justify-center px-6 py-16 ${surface ? "max-w-[568px]" : "max-w-[508px]"}`}
      >
        <form
          noValidate
          onSubmit={onSubmit}
          className={
            surface
              ? "flex w-full flex-col rounded-3xl border border-border bg-card px-8 pt-8 pb-9 shadow-sm"
              : "flex w-full flex-col items-center"
          }
        >
          {leading ? <div className="mb-4 self-start">{leading}</div> : null}
          <div className={surface ? "flex w-full flex-col items-center" : "contents"}>
            <VnbotWordmark variant="wordmark" className="h-8 w-auto sm:h-9" />
            <h1
              aria-live="polite"
              className={
                surface
                  ? // off-scale: the approved 0.3.9 title is 36px on desktop and 30px on phones.
                    "mt-5 mb-6 text-balance text-center text-[36px]/10 font-medium tracking-tight max-sm:text-[30px]/9"
                  : // off-scale: the approved 0.3.9 title is 36px on desktop and 30px on phones.
                    "mt-7 text-center text-[36px]/10 font-medium tracking-tight max-sm:text-[30px]/9"
              }
            >
              {title}
            </h1>
            {subtitle ? (
              <p className="mb-9 mt-3 text-center text-body text-pretty text-muted-foreground">
                {subtitle}
              </p>
            ) : surface ? null : (
              <div className="mb-9" />
            )}
          </div>
          {children}
        </form>
        {notInvited ? (
          <Button
            variant="outline"
            size="xl"
            className={submitClass}
            render={<a href={VNBOT_COMMUNITY_URL} target="_blank" rel="noopener noreferrer" />}
          >
            <Trans>VNBot community</Trans>
          </Button>
        ) : null}
        <p className="mt-8 flex gap-4 text-body text-muted-foreground">
          <a
            href={VNBOT_CONTACT_URL}
            target="_blank"
            rel="noopener noreferrer"
            className={`max-md:inline-flex max-md:min-h-11 max-md:items-center ${linkClass}`}
          >
            <Trans>Contact</Trans>
          </a>
        </p>
        {server ? (
          <Button type="button" variant="text" size="sm" onClick={() => void server.change()}>
            <Trans>Change server</Trans>
          </Button>
        ) : null}
      </div>
    </div>
  );
}
export function PasswordField({
  id,
  label,
  value,
  onChange,
  className = "",
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  className?: string;
}) {
  return (
    <div className={`w-full ${className}`}>
      <Label htmlFor={id} className="text-muted-foreground">
        {label}
      </Label>
      <Input
        id={id}
        name={id}
        autoComplete="new-password"
        type="password"
        required
        minLength={MIN_PASSWORD_LENGTH}
        maxLength={MAX_PASSWORD_LENGTH}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        size="xl"
        className={fieldClass}
      />
    </div>
  );
}
