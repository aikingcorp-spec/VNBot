import { Trans, useLingui } from "@lingui/react/macro";
import type { OnboardingChecklistStepId } from "@rakazo/contracts";
import { Button, Dialog, DialogContent, DialogTitle, SectionHeading } from "@rakazo/ui-web";
import { Check, ChevronRight } from "lucide-react";
import { useState } from "react";
import { usePlaces } from "../settings/places/use-places";
import type { ShowMeContext } from "./show-me";
import { guideSeenKey, markSeen, readSeen } from "./tour/guide-seen";
import type { TourChapter } from "./tour/shell-tour";

const basic = ["message", "model", "bot", "app", "routine"];
const advanced = ["skills", "mcp", "memory", "confirmations", "group", "bot-computer", "install"];
const checklist: Record<string, OnboardingChecklistStepId> = {
  message: "first_message",
  bot: "second_bot",
  app: "connect_app",
  routine: "create_routine",
};

/** Every feature on a line of its own with what it is for. Picking one goes there and rings it. */
export function FeatureList({
  nav,
  completed,
  close,
  onTour,
  onShop,
}: {
  nav: NonNullable<React.ContextType<typeof ShowMeContext>>;
  completed: Set<OnboardingChecklistStepId>;
  close: () => void;
  /** The bot walks through a whole group, button by button. */
  onTour: (chapter: TourChapter) => void;
  /** The same through the shop, for someone who has one. */
  onShop?: () => void;
}) {
  const { t } = useLingui();
  const places = usePlaces(nav.scope);
  const { userId, spaceId } = nav.scope.me;
  const key = guideSeenKey(userId, spaceId);
  const [seen] = useState(() => readSeen(key));
  const done = (id: string) =>
    seen.has(id) || Boolean(checklist[id] && completed.has(checklist[id]));
  const rows = (ids: string[]) =>
    ids.flatMap((id) => {
      const place = places.find((p) => p.id === id && p.allowed);
      if (!place) return [];
      return (
        <li key={id}>
          <button
            type="button"
            data-topic={id}
            data-seen={done(id)}
            className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-start hover:bg-accent"
            onClick={() => {
              close();
              nav.open({ place, seen: () => markSeen(key, id) });
            }}
          >
            <span className="min-w-0 flex-1">
              <span className="block text-body text-foreground">{place.label}</span>
              {place.tip ? (
                <span className="block text-body-sm text-muted-foreground">{place.tip}</span>
              ) : null}
            </span>
            {done(id) ? (
              <>
                <Check aria-hidden className="size-4 shrink-0 text-success" />
                <span className="sr-only">
                  <Trans>Seen</Trans>
                </span>
              </>
            ) : (
              <ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground" />
            )}
          </button>
        </li>
      );
    });
  const groups = [
    { title: t`Basics`, items: rows(basic), walk: () => onTour("basic") },
    { title: t`Advanced`, items: rows(advanced), walk: () => onTour("advanced") },
  ].filter(({ items }) => items.length);
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : close())}>
      <DialogContent data-testid="feature-list" className="flex max-h-[85dvh] flex-col">
        <DialogTitle>
          <Trans>What VNBot can do</Trans>
        </DialogTitle>
        <div className="rk-scroll -mx-2 min-h-0 overflow-y-auto">
          {groups.map(({ title, items, walk }) => (
            <section key={title} className="mb-3 last:mb-0">
              <div className="flex items-center justify-between gap-2 px-2 pb-1">
                <SectionHeading as="h2" variant="label">
                  {title}
                </SectionHeading>
                <Button
                  size="sm"
                  variant="secondary"
                  aria-label={t`Show me around: ${title}`}
                  onClick={() => {
                    close();
                    walk();
                  }}
                >
                  <Trans>Show me around</Trans>
                </Button>
              </div>
              <ul>{items}</ul>
            </section>
          ))}
          {onShop ? (
            <section className="flex items-center justify-between gap-2 px-2 pb-1">
              <SectionHeading as="h2" variant="label">
                <Trans>Shop</Trans>
              </SectionHeading>
              <Button size="sm" variant="secondary" onClick={onShop}>
                <Trans>Show me around the shop</Trans>
              </Button>
            </section>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}
