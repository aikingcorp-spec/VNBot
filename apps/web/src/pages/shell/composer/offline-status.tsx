import { Trans } from "@lingui/react/macro";
import type { ThreadMessage } from "@rakazo/contracts";
import { Button } from "@rakazo/ui-web";
import type { PendingSend } from "../../../lib/composer/pending-send";

export function OfflineStatus({
  message,
}: {
  message: ThreadMessage & Pick<PendingSend, "offline">;
}) {
  const actions = message.offline;
  return (
    <div
      data-testid="message-waiting-network"
      className="mt-1 flex flex-wrap items-center justify-end gap-1 text-label text-muted-foreground"
    >
      {!actions?.signInRequired
        ? (actions?.error ??
          (actions?.sending ? <Trans>Sending…</Trans> : <Trans>Waiting for network</Trans>))
        : null}
      {actions && !actions.sending ? (
        <>
          {actions.signInRequired ? (
            <a
              className="underline"
              href={`/sign-in?next=${encodeURIComponent(window.location.pathname + window.location.search)}`}
            >
              <Trans>Sign in again</Trans>
            </a>
          ) : (
            <Button type="button" size="sm" variant="ghost" onClick={actions.retry}>
              <Trans>Send again</Trans>
            </Button>
          )}
          <Button type="button" size="sm" variant="ghost" onClick={actions.discard}>
            <Trans>Discard message</Trans>
          </Button>
        </>
      ) : null}
    </div>
  );
}
