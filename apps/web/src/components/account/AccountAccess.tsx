import { Trans, useLingui } from "@lingui/react/macro";
import type { AccountSecurity, SignInProvider } from "@rakazo/contracts";
import { deletionConfirmed, deletionProviders } from "@rakazo/contracts";
import { bestEffort } from "@rakazo/logging/best-effort";
import { Button, Field, FieldLabel, Input } from "@rakazo/ui-web";
import { Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { fetchAccountSecurity, requestAccountDeletionCode } from "../../lib/auth/account-security";
import { authClient } from "../../lib/auth/auth";
import { forgetSignedIn } from "../../lib/auth/returning-user";
import { signOut } from "../../lib/auth/sign-out";
import { holdSsoAutoStart } from "../../lib/auth/sso-auto-start";
import { runSessionSsoFlow } from "../../lib/auth/sso-flow";
import { clearComposerDrafts } from "../../lib/composer/composer-draft";
import { isInsideRemoteFrame, requestRemoteHostSwitch } from "../../lib/enterprise/remote-frame";
import { useSave } from "../../lib/query/query";
import { authErrorText, errorText } from "../../lib/query/user-error";
import { Notice } from "../Notice";
import { SettingsRow } from "../settings/SettingsRows";

export function AccountAccess({
  onSecurity,
  isMachineOwner = true,
  isHostedService = false,
}: {
  onSecurity?: (security: AccountSecurity) => void;
  isMachineOwner?: boolean;
  isHostedService?: boolean;
}) {
  const [open, setOpen] = useState(returnedToDelete);
  const inRemoteFrame = isInsideRemoteFrame();
  if (!isMachineOwner && !isHostedService) {
    return <LeaveHostAccess onSecurity={onSecurity} />;
  }
  if (inRemoteFrame) {
    return <RemoteOwnerAccess onSecurity={onSecurity} />;
  }
  return (
    <SettingsRow
      label={<Trans>Delete account</Trans>}
      control={
        <Button
          variant="destructive-secondary"
          size="sm"
          data-testid="delete-account"
          onClick={() => setOpen((value) => !value)}
        >
          <Trash2 data-icon="inline-start" />
          <Trans>Delete</Trans>
        </Button>
      }
    >
      <DeleteAccountForm open={open} onSecurity={onSecurity} />
    </SettingsRow>
  );
}

function useReportSecurity(onSecurity?: (security: AccountSecurity) => void) {
  useEffect(() => {
    if (!onSecurity) return;
    let active = true;
    void bestEffort(
      "refresh account security status",
      fetchAccountSecurity().then((value) => {
        if (active) onSecurity(value);
      }),
    );
    return () => {
      active = false;
    };
  }, [onSecurity]);
}

function RemoteOwnerAccess({ onSecurity }: { onSecurity?: (security: AccountSecurity) => void }) {
  useReportSecurity(onSecurity);
  return null;
}

function LeaveHostAccess({ onSecurity }: { onSecurity?: (security: AccountSecurity) => void }) {
  const { t } = useLingui();
  const [confirming, setConfirming] = useState(false);
  useReportSecurity(onSecurity);
  const leave = useSave({
    save: async (_, client) => {
      await client.spaces.leaveHost();
      if (await requestRemoteHostSwitch()) return;
      await signOut("/sign-in");
    },
  });
  return (
    <div className="space-y-3">
      <Button
        variant="outline"
        data-testid="leave-host"
        className="text-destructive hover:text-destructive"
        disabled={leave.pending}
        onClick={() => {
          leave.reset();
          setConfirming((value) => !value);
        }}
      >
        <Trans>Rời khỏi máy chủ này</Trans>
      </Button>
      {confirming ? (
        <div className="mt-3 space-y-3">
          <p className="text-body">
            <Trans>
              Bạn sẽ rời toàn bộ Không gian được mời trên máy chủ này. Tài khoản VNBot chính của bạn
              không bị xoá.
            </Trans>
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              disabled={leave.pending}
              onClick={() => {
                leave.reset();
                setConfirming(false);
              }}
            >
              <Trans>Hủy</Trans>
            </Button>
            <Button
              variant="destructive"
              data-testid="confirm-leave-host"
              disabled={leave.pending}
              onClick={() => leave.run(undefined)}
            >
              <Trans>Rời khỏi máy chủ này</Trans>
            </Button>
          </div>
          {leave.error ? (
            <p role="alert" className="text-body-sm text-destructive">
              {errorText(leave.error, t`Không thể rời khỏi máy chủ này`)}
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** A sign-in can reopen the confirmation. The user must still submit it. */
export function returnedToDelete(): boolean {
  const params = new URLSearchParams(window.location.search);
  return params.has("confirm-deletion") || redirectError("delete") !== null;
}

/**
 * Confirms it's the account owner, then deletes the account. Security is looked up while closed
 * too, so settings can report it, and a redirect's error shows either way.
 */
export function DeleteAccountForm({
  open,
  onSecurity,
}: {
  open: boolean;
  onSecurity?: (security: AccountSecurity) => void;
}) {
  const { t } = useLingui();
  const [security, setSecurity] = useState<AccountSecurity | null>(null);
  useEffect(() => {
    if (!open || !returnedToDelete()) return;
    const url = new URL(window.location.href);
    url.searchParams.delete("confirm-deletion");
    window.history.replaceState(window.history.state, "", url.href);
  }, [open]);
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [sent, setSent] = useState(false);
  const form = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (open && security) form.current?.scrollIntoView?.({ block: "nearest" });
  }, [open, security, sent]);
  const step = useSave({ save: (run: () => Promise<unknown>) => run() });
  const pending = step.pending;
  const [error, setError] = useState<string | null>(() => {
    const code = redirectError("delete");
    return code ? authErrorText({ code }, t`Could not continue`) : null;
  });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    void fetchAccountSecurity()
      .then((value) => {
        if (active) {
          setSecurity(value);
          onSecurity?.(value);
        }
      })
      .catch(() => {
        if (active) setError(t`Could not continue`);
      });
    return () => {
      active = false;
    };
  }, [attempt, onSecurity]);
  function action(run: () => Promise<unknown>) {
    setError(null);
    step.run(run);
  }
  // Signing in again leaves the page, so it never holds the controls.
  async function reauthenticate(run: () => Promise<unknown>) {
    setError(null);
    step.reset();
    try {
      await run();
    } catch (error) {
      setError(error instanceof Error ? error.message : t`Could not continue`);
    }
  }
  const shownError = step.error?.message ?? error;
  return (
    <>
      {open ? (
        <div ref={form} className="mt-3 scroll-mb-4 space-y-3">
          <p className="text-muted-foreground">
            <Trans>This permanently deletes your account and data.</Trans>
          </p>
          {!security ? (
            <Button variant="outline" onClick={() => setAttempt((value) => value + 1)}>
              <Trans>Retry</Trans>
            </Button>
          ) : deletionConfirmed(security) ? null : security.hasPassword ? (
            <Field>
              <FieldLabel htmlFor="delete-password">
                <Trans>Current password</Trans>
              </FieldLabel>
              <Input
                id="delete-password"
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
              />
            </Field>
          ) : (
            <>
              <div className="flex flex-wrap gap-2">
                {deletionProviders(security).map((provider) => (
                  <Button
                    key={provider.id}
                    variant="outline"
                    disabled={pending}
                    onClick={() =>
                      void reauthenticate(async () => {
                        const url = new URL(ssoReturnURL(false));
                        url.searchParams.set("confirm-deletion", "1");
                        const returnTo = url.href;
                        const result = await runSessionSsoFlow(
                          (disableRedirect, callbackURL) =>
                            authClient.signIn.social({
                              disableRedirect,
                              provider: provider.id,
                              additionalData: { reauthenticate: true },
                              callbackURL: callbackURL(returnTo),
                              errorCallbackURL: callbackURL(returnTo),
                            }),
                          [returnTo],
                        );
                        if (result.error)
                          throw new Error(authErrorText(result.error, t`Could not continue`));
                      })
                    }
                  >
                    {provider.id === "google" ? (
                      <Trans>Continue with Google</Trans>
                    ) : (
                      <Trans>Sign in again</Trans>
                    )}
                  </Button>
                ))}
                {security.emailDeletion ? (
                  <Button
                    variant="outline"
                    disabled={pending}
                    onClick={() =>
                      action(async () => {
                        await requestAccountDeletionCode();
                        setCode("");
                        setSent(true);
                      })
                    }
                  >
                    {sent ? <Trans>Resend code</Trans> : <Trans>Send deletion code</Trans>}
                  </Button>
                ) : null}
              </div>
              {sent ? (
                <Field>
                  <FieldLabel htmlFor="deletion-code">
                    <Trans>Check your email for the deletion code</Trans>
                  </FieldLabel>
                  <Input
                    id="deletion-code"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    value={code}
                    onChange={(event) => setCode(event.target.value)}
                  />
                </Field>
              ) : null}
            </>
          )}
          <Button
            variant="destructive"
            disabled={
              pending ||
              !security ||
              (!deletionConfirmed(security) && (security.hasPassword ? !password : !code.trim()))
            }
            onClick={() =>
              action(async () => {
                const current = await fetchAccountSecurity();
                setSecurity(current);
                onSecurity?.(current);
                if (current.hasPassword !== security?.hasPassword) {
                  setCode("");
                  setPassword("");
                  setSent(false);
                  return;
                }
                const confirmed = deletionConfirmed(current);
                if (!confirmed && !(current.hasPassword ? password : code.trim())) return;
                // Held before asking, as for sign-out: once the account is gone, the provider's
                // session would sign straight into a new one, even if this answer is lost.
                holdSsoAutoStart();
                const result = await authClient.deleteUser(
                  confirmed ? {} : current.hasPassword ? { password } : { token: code.trim() },
                );
                if (result.error)
                  throw new Error(authErrorText(result.error, t`Could not continue`));
                clearComposerDrafts();
                forgetSignedIn();
                window.location.assign("/sign-in");
              })
            }
          >
            <Trans>Delete account</Trans>
          </Button>
        </div>
      ) : null}
      {shownError ? (
        <Notice tone="error" className="mt-2">
          {shownError}
        </Notice>
      ) : null}
    </>
  );
}

/** Links the organization's SSO identity to an account that signed up another way. */
export function LinkSsoRow({
  provider: suppliedProvider,
  onSecurity,
}: {
  provider?: SignInProvider;
  onSecurity?: (security: AccountSecurity) => void;
}) {
  const { t } = useLingui();
  const provider = suppliedProvider ?? { id: "oidc", name: t`SSO` };
  const providerName = provider.id === "oidc" && provider.name === "SSO" ? t`SSO` : provider.name;
  const [error, setError] = useState<string | null>(() => {
    const code = redirectError("link", provider.id);
    return code ? authErrorText({ code }, t`Could not continue`) : null;
  });
  async function link() {
    setError(null);
    const returnTo = ssoReturnURL(false);
    const failed = ssoReturnURL(true, provider.id);
    try {
      const result = await runSessionSsoFlow(
        (disableRedirect, callbackURL) =>
          authClient.linkSocial({
            disableRedirect,
            provider: provider.id,
            callbackURL: callbackURL(returnTo),
            errorCallbackURL: callbackURL(failed),
          }),
        [returnTo, failed],
      );
      if (result.error) setError(authErrorText(result.error, t`Could not continue`));
      else if (onSecurity) onSecurity(await fetchAccountSecurity());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t`Could not continue`);
    }
  }
  return (
    <SettingsRow
      label={providerName}
      control={
        <Button variant="secondary" size="sm" onClick={() => void link()}>
          <Trans>Link {providerName}</Trans>
        </Button>
      }
    >
      {error ? (
        <Notice tone="error" className="mt-2">
          {error}
        </Notice>
      ) : null}
    </SettingsRow>
  );
}

const LINK_RETURN = "sso-link";

/** This page without an earlier redirect's result; a failed link's return is marked as one. */
function ssoReturnURL(failedLink: boolean, providerId = "oidc"): string {
  const url = new URL(window.location.href);
  url.searchParams.delete("error");
  url.searchParams.delete(LINK_RETURN);
  url.searchParams.delete("confirm-deletion");
  if (failedLink) url.searchParams.set(LINK_RETURN, providerId);
  return url.href;
}

/** The error an SSO redirect came back with, for the flow that started it. */
function redirectError(flow: "link" | "delete", providerId = "oidc"): string | null {
  const params = new URLSearchParams(window.location.search);
  const marker = params.get(LINK_RETURN);
  if (flow === "link" && marker !== providerId && !(marker === "1" && providerId === "oidc"))
    return null;
  return params.has(LINK_RETURN) === (flow === "link") ? params.get("error") : null;
}
