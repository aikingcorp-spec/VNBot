import { Trans } from "@lingui/react/macro";
import { VNBOT_HELP } from "@rakazo/core";
import { Button, Dialog, DialogContent, DialogTitle } from "@rakazo/ui-web";
import type { GuideLevel } from "./guided-onboarding";

function GuideChoices({
  onStart,
  onLater,
  pending,
}: {
  onStart: (level: GuideLevel) => void;
  onLater: () => void;
  pending?: boolean;
}) {
  return (
    <div className="flex flex-wrap gap-2">
      <Button size="sm" disabled={pending} onClick={() => onStart("basic")}>
        <Trans>Basic button guide</Trans>
      </Button>
      <Button size="sm" variant="outline" disabled={pending} onClick={() => onStart("advanced")}>
        <Trans>Advanced button guide</Trans>
      </Button>
      <Button size="sm" variant="ghost" disabled={pending} onClick={onLater}>
        <Trans>Maybe later</Trans>
      </Button>
    </div>
  );
}

export function GuideChooser({
  open,
  onOpenChange,
  onStart,
  onLater,
  pending,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onStart: (level: GuideLevel) => void;
  onLater: () => void;
  pending: boolean;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogTitle>
          <Trans>Button guide</Trans>
        </DialogTitle>
        <GuideChoices onStart={onStart} onLater={onLater} pending={pending} />
      </DialogContent>
    </Dialog>
  );
}

export function GuideCard({
  mode,
  pending,
  onStart,
  onLater,
}: {
  mode: "offer" | "basic" | "advanced";
  pending: boolean;
  onStart: (level: GuideLevel) => void;
  onLater: () => void;
}) {
  return (
    <div
      className="mx-auto mb-2 flex w-fit max-w-[calc(100%-1.5rem)] flex-wrap items-center gap-2 rounded-xl border bg-card p-2 text-card-foreground"
      data-testid="button-guide-offer"
      data-mode={mode}
    >
      {mode === "offer" ? (
        <>
          <p className="text-body">
            <Trans>Want me to show you the main buttons?</Trans>
          </p>
          <GuideChoices onStart={onStart} onLater={onLater} pending={pending} />
        </>
      ) : (
        <>
          {mode === "basic" ? (
            <Button size="sm" variant="outline" onClick={() => onStart("advanced")}>
              <Trans>Explore the advanced guide</Trans>
            </Button>
          ) : (
            <a
              href={VNBOT_HELP.index}
              target="_blank"
              rel="noreferrer"
              className="rounded-sm text-body underline underline-offset-4"
            >
              <Trans>Read the VNBot handbook</Trans>
            </a>
          )}
          <Button size="sm" variant="ghost" onClick={onLater}>
            <Trans>Dismiss</Trans>
          </Button>
        </>
      )}
    </div>
  );
}
