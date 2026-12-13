import { Trans, useLingui } from "@lingui/react/macro";
import { useTimeout } from "@rakazo/chat-ui/hooks";
import { Button } from "@rakazo/ui-web";
import { useState } from "react";
import { LoadingState } from "./components/ai/primitives";
import { Notice } from "./components/Notice";
import { sessionRetryDelayMs } from "./lib/auth/session-gate";
import { useSignOut } from "./lib/auth/sign-out";

/**
 * A session lookup that never reached the server is not a sign-out, so the app
 * waits and retries here instead of routing to sign-in and stranding a signed-in
 * user. Better Auth only polls once a session exists, so the retry lives here.
 */
export function SessionUnavailable({ refetch }: { refetch: () => Promise<void> }) {
  const { t } = useLingui();
  const [logoutError, setLogoutError] = useState<string | null>(null);
  const { signingOut, logOut } = useSignOut("/sign-in", setLogoutError);
  // Each retry is a new object, so a lookup that answers after Retry now cannot advance it.
  const [retry, setRetry] = useState({ attempt: 0, delay: sessionRetryDelayMs(0) });
  useTimeout(
    () => {
      const started = retry;
      void refetch().finally(() =>
        setRetry((current) =>
          current === started
            ? { attempt: started.attempt + 1, delay: sessionRetryDelayMs(started.attempt + 1) }
            : current,
        ),
      );
    },
    retry.delay,
    retry,
  );

  return (
    <div className="grid h-full place-items-center bg-background px-6 text-center">
      <div className="flex flex-col items-center">
        <LoadingState label={t`Reconnecting`} />
        <p className="mt-3 text-body text-muted-foreground/80">
          <Trans>Can&apos;t reach the server.</Trans>
        </p>
        <div className="mt-4">
          <Button variant="secondary" onClick={() => setRetry({ attempt: 0, delay: 0 })}>
            <Trans>Retry now</Trans>
          </Button>
          <Button variant="ghost" disabled={signingOut} onClick={() => void logOut()}>
            <Trans>Log out</Trans>
          </Button>
        </div>
        {logoutError ? (
          <Notice tone="error" className="mt-3">
            {logoutError}
          </Notice>
        ) : null}
      </div>
    </div>
  );
}

/** Last resort for a render failure no inner boundary caught: offer a reload instead of a blank page. */
export function AppFailed() {
  const [logoutError, setLogoutError] = useState<string | null>(null);
  const { signingOut, logOut } = useSignOut("/sign-in", setLogoutError);
  return (
    <div
      className="grid h-full place-items-center bg-background px-6 text-center"
      data-rakazo-app-state="failed"
    >
      <div className="flex flex-col items-center">
        <p className="text-body text-muted-foreground/80">
          <Trans>Something went wrong. Try again.</Trans>
        </p>
        <div className="mt-4">
          <Button variant="secondary" onClick={() => window.location.reload()}>
            <Trans>Refresh</Trans>
          </Button>
          <Button variant="ghost" disabled={signingOut} onClick={() => void logOut()}>
            <Trans>Log out</Trans>
          </Button>
        </div>
        {logoutError ? (
          <Notice tone="error" className="mt-3">
            {logoutError}
          </Notice>
        ) : null}
      </div>
    </div>
  );
}
