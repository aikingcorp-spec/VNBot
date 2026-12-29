import { useLingui } from "@lingui/react/macro";
import type { Bot } from "@rakazo/contracts";
import type { TourStep } from "../../shell/tour/tour";
import { Tour } from "../../shell/tour/tour";

/** Whether this person has walked through the shop on this device; `done` records that they have. */
export function shopTourSeen(userId: string | null | undefined, done = false): boolean {
  const key = `rakazo:tour-shop:${userId}`;
  try {
    if (done) localStorage.setItem(key, "1");
    return localStorage.getItem(key) !== null;
  } catch {
    return true;
  }
}

/** The shop, explained by the bot that answers its customers. */
export function ShopTour({
  guide,
  onTab,
  onClose,
}: {
  guide: Bot | undefined;
  onTab: (tab: "today" | "chats" | "care" | "pages") => void;
  onClose: () => void;
}) {
  const { t } = useLingui();
  const tab = (id: "today" | "chats" | "care" | "pages") => ({
    id,
    show: () => onTab(id),
    find: () =>
      document.querySelector<HTMLElement>(
        '[data-testid="shop-tabs"] [role="tab"][aria-selected="true"]',
      ),
  });
  const steps: TourStep[] = [
    {
      ...tab("today"),
      title: t`What waits for you`,
      about: t`When I am not sure of a price or a promise, I hold the answer here until you say yes.`,
    },
    {
      ...tab("chats"),
      title: t`Every customer in one place`,
      about: t`All your accounts share this list. Open a chat to read it, answer yourself, or switch me off for that customer.`,
    },
    {
      ...tab("care"),
      title: t`What I may say`,
      about: t`Prices, delivery, files. You need not fill this in: tell me in our chat and I change it.`,
      example: t`For example “the blue jacket is 200.000 đ now”.`,
    },
    {
      ...tab("pages"),
      title: t`Pages of your shop`,
      about: t`Ask me for a page that keeps itself up to date, such as who is waiting today.`,
    },
    {
      id: "switch",
      title: t`The one switch`,
      about: t`Off, and I answer nobody on any account. On, and each goes back to how it was.`,
      show: () => onTab("today"),
      find: () => document.querySelector<HTMLElement>('[data-testid="shop-answering"]'),
    },
  ];
  return (
    <Tour
      steps={steps}
      guide={guide}
      onClose={onClose}
      end={{
        title: t`Your shop is ready`,
        about: t`Tell me about your shop in our chat, and I start from there.`,
      }}
    />
  );
}
