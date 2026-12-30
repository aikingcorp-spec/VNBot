// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import { useLingui } from "@lingui/react/macro";
import type { Bot } from "@rakazo/contracts";
import type { TourStep } from "../../../shell/tour/tour";
import { Tour } from "../../../shell/tour/tour";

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

const tabButton = (id: string) =>
  document.querySelector<HTMLElement>(`[data-testid="shop-tabs"] [data-tab="${id}"]`);

/** The shop, explained by the bot that answers its customers. */
export function ShopTour({
  guide,
  canEditCare,
  onTab,
  onClose,
}: {
  guide: Bot | undefined;
  canEditCare: boolean;
  onTab: (tab: "today" | "chats" | "care" | "pages") => void;
  onClose: () => void;
}) {
  const { t } = useLingui();
  const tab = (id: "today" | "chats" | "care" | "pages") => ({
    id,
    show: () => onTab(id),
    way: () => [tabButton(id)],
    find: () => {
      const button = tabButton(id);
      return button?.getAttribute("aria-selected") === "true" ? button : null;
    },
  });
  const steps: TourStep[] = [
    {
      ...tab("today"),
      title: t`What waits for you`,
      about: t`What only you can decide waits here. If you chose to answer yourself, so does each reply I wrote for you to send.`,
    },
    {
      ...tab("chats"),
      title: t`Every customer in one place`,
      about: t`All your accounts share this list. Open a chat to read it, answer yourself, or switch me off for that customer.`,
    },
    {
      ...tab("care"),
      title: t`What I do here`,
      about: t`Whether I answer everyone by myself or you do, what my role is and what I should know.`,
      example: t`For example “you are the assistant of my English class”.`,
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
      find: () => document.querySelector<HTMLElement>('[data-testid="shop-answering"]'),
    },
  ];
  return (
    <Tour
      steps={
        canEditCare ? steps : steps.filter((step) => step.id !== "care" && step.id !== "switch")
      }
      guide={guide}
      onClose={onClose}
      end={{
        title: t`Your shop is ready`,
        about: t`Tell me about your shop in our chat, and I start from there.`,
      }}
    />
  );
}
