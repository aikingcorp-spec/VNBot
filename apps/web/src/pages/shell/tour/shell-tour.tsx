import { Trans, useLingui } from "@lingui/react/macro";
import type { Bot } from "@rakazo/contracts";
import { Button } from "@rakazo/ui-web";
import { useEffect, useEffectEvent, useState } from "react";
import { usePlaces } from "../../settings/places/use-places";
import type { ShowMeContext } from "../show-me";
import { targetFor } from "../show-me";
import { guideSeenKey, markSeen } from "./guide-seen";
import type { TourStep } from "./tour";
import { Tour } from "./tour";

export type TourChapter = "basic" | "advanced";

const CHAPTERS: Record<TourChapter, readonly string[]> = {
  basic: ["message", "model", "bot", "app", "routine"],
  advanced: ["skills", "mcp", "memory", "confirmations", "group", "bot-computer"],
};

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
  onChapter,
  onShop,
  onClose,
}: {
  chapter: TourChapter;
  nav: NonNullable<React.ContextType<typeof ShowMeContext>>;
  guide: Bot | undefined;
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
  const steps = ids.map((id): TourStep => {
    const place = places.find((entry) => entry.id === id);
    return {
      id,
      ...words[id]!,
      show: () => place && nav.visit(place),
      find: () => place && targetFor({ place }),
    };
  });
  const close = () => {
    nav.leave();
    onClose();
  };
  const basic = chapter === "basic";
  return (
    <Tour
      steps={steps}
      guide={guide}
      onSeen={(id) => markSeen(guideSeenKey(userId, spaceId), id)}
      onEnd={nav.leave}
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
