import { Trans, useLingui } from "@lingui/react/macro";
import type { Bot } from "@rakazo/contracts";
import { Button } from "@rakazo/ui-web";
import { useEffect, useEffectEvent, useState } from "react";
import { offerComposerText } from "../../../lib/composer/composer-draft";
import { usePlaces } from "../../settings/places/use-places";
import type { ShowMeContext } from "../show-me";
import { targetFor } from "../show-me";
import { firstWalk, guideSeenKey, markSeen } from "./guide-seen";
import type { TourStep } from "./tour";
import { Tour } from "./tour";

export type TourChapter = "basic" | "advanced";

const CHAPTERS: Record<TourChapter, readonly string[]> = {
  basic: ["message", "model", "bot", "app", "routine"],
  advanced: ["skills", "mcp", "memory", "confirmations", "group", "bot-computer"],
};

const NAV = "[data-navigation-trigger]";
const BOT = '[data-testid="bot-settings-trigger"]';
const CREATE = '[data-testid="create-menu-trigger"]';
const MENU = '[data-testid="user-menu-trigger"]';
const APPS = 'button[data-onboarding-target="app"]';
const SETTINGS = '[data-onboarding-target="settings"]';

/** The buttons a person presses to reach each place, as anyone does who was never shown it. */
const WAYS: Record<string, readonly string[]> = {
  model: [BOT, '[data-onboarding-target="bot-settings"]'],
  bot: [NAV, CREATE, '[data-testid="create-new-bot"]'],
  app: [NAV, MENU, APPS],
  routine: [BOT],
  skills: [NAV, MENU, '[data-onboarding-target="skills"]'],
  mcp: [
    NAV,
    MENU,
    APPS,
    '[data-onboarding-target="add-source"]',
    '[role="menuitem"][data-onboarding-target="mcp"]',
  ],
  memory: [NAV, MENU, SETTINGS, '[data-testid="settings-nav-memory"]'],
  confirmations: [NAV, MENU, SETTINGS, '[data-testid="settings-nav-confirmations"]'],
  group: [NAV, CREATE, '[data-testid="create-new-group"]'],
  "bot-computer": [BOT],
};
const at = (selector: string) => document.querySelector<HTMLElement>(selector);
const COMPOSER = '[data-testid="composer-bar"]';

/** How the person's first piece of work is going. */
type FirstTask = { sent: boolean; settled: boolean };

/** What each button is for, and one thing it could do for the person. */
function useWords(): Record<string, Pick<TourStep, "title" | "about" | "example">> {
  const { t } = useLingui();
  return {
    message: {
      title: t`Give me work here`,
      about: t`Say the result you want, the way you would tell a person. The + adds pictures and files.`,
      example: t`Try: “Read this file and list what I have to do this week.”`,
    },
    model: {
      title: t`My brain`,
      about: t`Each bot thinks with an AI you choose. A light one is cheaper, a strong one handles hard work better.`,
      example: t`Leave it as it is if you are not sure. You can change it at any time.`,
    },
    bot: {
      title: t`A bot for each kind of work`,
      about: t`Each bot keeps its own chat, memory and way of working, so work does not get mixed up.`,
      example: t`For example one that answers customers and one that writes posts.`,
    },
    app: {
      title: t`Connect your apps`,
      about: t`Once an app is connected I work in it for you. Until then I can only give advice.`,
      example: t`For example read Gmail, add to your calendar, or answer customers on Zalo.`,
    },
    routine: {
      title: t`Work that repeats by itself`,
      about: t`Set it once and I do it on time, then tell you.`,
      example: t`For example every morning at 8, a summary of new mail.`,
    },
    skills: {
      title: t`Teach me your way`,
      about: t`A skill is a way of working written down once. Every bot you allow uses it again and again.`,
      example: t`For example how your shop answers a complaint.`,
    },
    mcp: {
      title: t`Tools outside the app list`,
      about: t`MCP connects a tool its maker or your technician gives you an address for. Skip it if you have none.`,
    },
    memory: {
      title: t`What I remember`,
      about: t`What you told me to remember is here. Read it, correct it or make me forget it.`,
      example: t`In a chat, just say “remember that I close on Sundays”.`,
    },
    confirmations: {
      title: t`When I have to ask you first`,
      about: t`Choose what I may do by myself and what waits for your yes.`,
      example: t`For example sending mail, spending money or deleting files.`,
    },
    group: {
      title: t`Several bots in one chat`,
      about: t`Put bots together and they hand work to each other, while you watch and step in.`,
      example: t`For example one finds the news, one writes, one checks.`,
    },
    "bot-computer": {
      title: t`My own computer`,
      about: t`Watch what I am clicking here, and take the mouse back whenever you want.`,
    },
  };
}

/** The walk through the chat's own buttons, a chapter at a time. */
export function ShellTour({
  chapter,
  nav,
  guide,
  first,
  onWalked,
  onChapter,
  onShop,
  onClose,
}: {
  chapter: TourChapter;
  nav: NonNullable<React.ContextType<typeof ShowMeContext>>;
  guide: Bot | undefined;
  /** Someone new begins with a real piece of work, and goes on from its answer. */
  first?: FirstTask;
  /** The first walk is finished or skipped. */
  onWalked: () => void;
  onChapter: (chapter: TourChapter) => void;
  onShop?: () => void;
  onClose: () => void;
}) {
  const { t } = useLingui();
  const places = usePlaces(nav.scope);
  const words = useWords();
  const { userId, spaceId } = nav.scope.me;
  // Fixed once known: what opens on the way may change what is allowed for a moment.
  const [ids, setIds] = useState<string[]>();
  const known = places.length > 0;
  const begin = useEffectEvent(() =>
    setIds(CHAPTERS[chapter].filter((id) => places.some((p) => p.id === id && p.allowed))),
  );
  useEffect(() => {
    if (known) begin();
  }, [known]);
  if (!ids) return null;
  const walk = ids.map((id): TourStep => {
    const place = places.find((entry) => entry.id === id);
    const way = WAYS[id];
    return {
      id,
      ...words[id]!,
      // Each step starts from the plain chat, where the person will be when they need it.
      begin: nav.leave,
      show: () => place && nav.visit(place),
      find: () => place && targetFor({ place }),
      ...(way && { way: () => way.map(at) }),
    };
  });
  const written = () => at(`${COMPOSER} textarea`) as HTMLTextAreaElement | null;
  const task: TourStep[] = first
    ? [
        {
          id: "task",
          title: t`Let's do something real first`,
          about: "",
          press: t`Pick something here, or write what you need. Then press Send.`,
          begin: () => {
            nav.leave();
            if (guide && !at('[data-onboarding-target="starters"]') && !written()?.value)
              offerComposerText(`bot:${guide.id}`, t`What can you help me with today?`);
          },
          find: () => null,
          way: () => [
            at(COMPOSER),
            written()?.value ? null : at('[data-onboarding-target="starters"]'),
          ],
          passed: first.sent,
        },
        {
          id: "result",
          title: first.settled ? t`Your first piece of work` : t`I am on it`,
          about: first.settled
            ? t`This is how it works: you ask, I do it and answer here. Now let me show you the buttons you will need.`
            : t`It takes a moment. You can wait for it here, or go on and come back to it.`,
          find: () =>
            [...document.querySelectorAll<HTMLElement>('[data-testid="message-bot-bubble"]')].at(
              -1,
            ) ?? at('[data-testid="transcript"]'),
          usable: true,
        },
      ]
    : [];
  const steps = first ? [...task, ...walk.filter(({ id }) => id !== "message")] : walk;
  const left = first ? firstWalk(userId) : null;
  const walked = () => {
    if (!first || firstWalk(userId) === "1") return;
    firstWalk(userId, "1");
    onWalked();
  };
  const close = () => {
    walked();
    nav.leave();
    onClose();
  };
  const basic = chapter === "basic";
  return (
    <Tour
      steps={steps}
      guide={guide}
      from={Math.max(
        0,
        steps.findIndex(({ id }) => id === left),
      )}
      onStep={first ? (id) => firstWalk(userId, id) : undefined}
      onSeen={(id) => markSeen(guideSeenKey(userId, spaceId), id)}
      onEnd={() => {
        walked();
        nav.leave();
      }}
      onClose={close}
      end={{
        title: basic ? t`That is all you need to begin` : t`Now you know every corner`,
        about: basic
          ? t`Give me something real to do. You find this walk again under your name, What VNBot can do.`
          : t`Ask me in the chat whenever you forget where something is.`,
        actions: (
          <>
            {onShop ? (
              <Button size="sm" variant="ghost" onClick={onShop}>
                <Trans>Shop</Trans>
              </Button>
            ) : null}
            {basic ? (
              <Button size="sm" onClick={() => onChapter("advanced")}>
                <Trans>Advanced</Trans>
              </Button>
            ) : null}
          </>
        ),
      }}
    />
  );
}
