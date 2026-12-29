import { Trans, useLingui } from "@lingui/react/macro";
import type { Bot } from "@rakazo/contracts";
import { BotAvatar, Button } from "@rakazo/ui-web";

/** Whether this person was offered the walk on this device; `answered` records that they were. */
export function tourOffered(userId: string | null | undefined, answered = false): boolean {
  const key = `rakazo:tour-offered:${userId}`;
  try {
    if (answered) localStorage.setItem(key, "1");
    return localStorage.getItem(key) !== null;
  } catch {
    // Without storage it would come back on every visit.
    return true;
  }
}

/** Once the first piece of work is done, the bot offers to show the rest. */
export function TourInvite({
  guide,
  onAnswer,
}: {
  guide: Pick<Bot, "id" | "color" | "avatarSet"> | undefined;
  onAnswer: (accepted: boolean) => void;
}) {
  const { t } = useLingui();
  return (
    <div className="px-3 pb-2 md:px-[max(1.5rem,calc((100%_-_60rem)/2))]">
      <section
        aria-label={t`A look around`}
        className="flex flex-wrap items-center gap-2.5 rounded-2xl border bg-card px-3.5 py-2.5 text-card-foreground shadow-xs"
      >
        <BotAvatar
          identity={guide?.id ?? "guide"}
          color={guide?.color ?? ""}
          avatarSet={guide?.avatarSet}
          size={32}
        />
        <p className="min-w-40 flex-1 text-body">
          <Trans>Shall I show you around? Five buttons, about a minute.</Trans>
        </p>
        <div className="ms-auto flex items-center gap-1.5">
          <Button size="sm" onClick={() => onAnswer(true)}>
            <Trans>Show me around</Trans>
          </Button>
          <Button size="sm" variant="ghost" onClick={() => onAnswer(false)}>
            <Trans>Maybe later</Trans>
          </Button>
        </div>
      </section>
    </div>
  );
}
