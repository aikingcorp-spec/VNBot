import { Trans, useLingui } from "@lingui/react/macro";
import type { OnboardingChecklistStepId } from "@rakazo/contracts";
import { Button, SectionHeading } from "@rakazo/ui-web";
import { Check, ChevronDown, X } from "lucide-react";
import { useState } from "react";
import { usePlaces } from "../settings/places/use-places";
import type { ShowMeContext } from "./show-me";

const basic = ["message", "model", "bot", "app", "routine"];
const advanced = ["skills", "mcp", "memory", "confirmations", "group", "bot-computer", "install"];
const checklist: Record<string, OnboardingChecklistStepId> = {
  message: "first_message",
  bot: "second_bot",
  app: "connect_app",
  routine: "create_routine",
};

function readSeen(key: string) {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
    if (Array.isArray(value))
      return new Set<string>(value.filter((item) => typeof item === "string"));
  } catch {
    // Restricted storage keeps progress in this visit.
  }
  return new Set<string>();
}

export function GuideCard({
  nav,
  completed,
  stop,
  pending,
}: {
  nav: NonNullable<React.ContextType<typeof ShowMeContext>>;
  completed: Set<OnboardingChecklistStepId>;
  stop: () => void;
  pending: boolean;
}) {
  const { t } = useLingui();
  const places = usePlaces(nav.scope);
  const { userId, spaceId } = nav.scope.me;
  const key = `rakazo:guide-seen:${userId}:${spaceId}`;
  const [seen, setSeen] = useState(() => readSeen(key));
  const [expanded, setExpanded] = useState<boolean>();
  const done = (id: string) =>
    seen.has(id) || Boolean(checklist[id] && completed.has(checklist[id]));
  const showMore = expanded ?? (basic.filter(done).length >= 2 || advanced.some(done));
  function mark(id: string) {
    const next = new Set([...seen, ...readSeen(key), id]);
    setSeen(next);
    try {
      localStorage.setItem(key, JSON.stringify([...next]));
    } catch {
      // The guide also reads completed tasks from the account.
    }
  }
  function topics(ids: string[]) {
    return ids.flatMap((id) => {
      const place = places.find((p) => p.id === id && p.allowed);
      if (!place) return [];
      return (
        <Button
          key={id}
          size="sm"
          variant="outline"
          className="h-auto min-h-9 whitespace-normal max-w-full rounded-full px-3"
          data-topic={id}
          data-seen={done(id)}
          onClick={() => nav.open({ place, seen: () => mark(id) })}
        >
          {done(id) ? (
            <>
              <Check aria-hidden />
              <span className="sr-only">
                <Trans>Seen</Trans>
              </span>
            </>
          ) : null}
          {place.label}
        </Button>
      );
    });
  }
  if (!places.length) return null;
  return (
    <div className="px-3 pb-2 md:px-[max(1.5rem,calc((100%_-_60rem)/2))]">
      <section
        aria-label={t`Button guide`}
        data-testid="button-guide-offer"
        className="rk-scroll max-h-[38dvh] w-fit max-w-xl overflow-y-auto rounded-2xl bg-muted px-3 pb-3 text-foreground"
      >
        <div className="flex items-center justify-between gap-2">
          <SectionHeading as="h2">
            <Trans>What would you like to try?</Trans>
          </SectionHeading>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={t`Exit guide`}
            disabled={pending}
            onClick={stop}
          >
            <X />
          </Button>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {topics(basic)}
          <Button
            variant="ghost"
            size="sm"
            className="h-auto min-h-9 whitespace-normal"
            aria-expanded={showMore}
            onClick={() => setExpanded(!showMore)}
          >
            <Trans>Advanced</Trans>
            <ChevronDown className={showMore ? "rotate-180" : ""} />
          </Button>
        </div>
        {showMore ? (
          <div className="mt-2 flex flex-wrap gap-1.5 border-t border-border pt-2">
            {topics(advanced)}
          </div>
        ) : null}
      </section>
    </div>
  );
}
