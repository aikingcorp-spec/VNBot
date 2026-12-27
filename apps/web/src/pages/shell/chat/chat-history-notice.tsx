import { useLingui } from "@lingui/react/macro";
import { Button } from "@rakazo/ui-web";

export function ChatHistoryNotice({
  failure,
}: {
  failure?: { older?: boolean; busy: boolean; retry: () => Promise<unknown> };
}) {
  const { t } = useLingui();
  if (!failure) return null;
  const message =
    failure.older === undefined
      ? t`Couldn’t load side chats.`
      : failure.older
        ? t`Couldn’t load older replies.`
        : t`Couldn’t load the latest replies.`;
  return (
    <div className="pointer-events-auto flex flex-wrap items-center justify-center gap-x-2 bg-background px-3 pb-1 text-body-sm">
      <p role="status" className="text-muted-foreground">
        {message}
      </p>
      <Button variant="link" size="sm" disabled={failure.busy} onClick={() => void failure.retry()}>
        {t`Try again`}
      </Button>
    </div>
  );
}
