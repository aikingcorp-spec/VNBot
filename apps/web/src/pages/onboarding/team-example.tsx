import { Trans, useLingui } from "@lingui/react/macro";
import { useTimeout } from "@rakazo/chat-ui/hooks";
import { BOT_COLOR_LIST } from "@rakazo/contracts";
import { BotAvatar, Button, defaultVnbotAvatarValue, SectionHeading } from "@rakazo/ui-web";
import { Check, ShieldCheck } from "lucide-react";
import type { ReactNode, Ref } from "react";
import { useState } from "react";

const color = (id: string) =>
  defaultVnbotAvatarValue(BOT_COLOR_LIST.find((item) => item.id === id)?.hex ?? id);

/** What happens while the person only watches; the owner's answer then moves it on. */
const ASK_STEP = 3;
const LAST_STEP = 6;

/**
 * A shop's morning with a team of bots, before any AI is connected: the bots talk to a customer and
 * to each other, and stop once for the owner. The person's one press is that answer.
 */
export function TeamExample({
  headingRef,
  onDone,
}: {
  headingRef: Ref<HTMLHeadingElement>;
  onDone: () => void;
}) {
  const { t } = useLingui();
  const [step, setStep] = useState(0);
  useTimeout(
    () => setStep((value) => value + 1),
    step !== ASK_STEP && step < LAST_STEP ? 1800 : null,
    step,
  );

  const chief = { name: "Chief", identity: "chief", color: color("orange") };
  const frontDesk = { name: t`Front desk`, identity: "front-desk", color: color("blue") };
  const writer = { name: t`Writer`, identity: "writer", color: color("green") };
  const lines: ReactNode[] = [
    <Line key="ask" from={t`Customer on Zalo`}>
      <Trans>Do you still have the oak table for four?</Trans>
    </Line>,
    <Line key="answer" bot={frontDesk}>
      <Trans>Yes, we do. Which day should we deliver it?</Trans>
    </Line>,
    <Line key="discount" from={t`Customer on Zalo`}>
      <Trans>Could you take 10% off?</Trans>
    </Line>,
    <li key="approval" className="wyb-chat-in rounded-2xl border border-border bg-card p-3">
      <p className="flex items-center gap-2 text-body font-medium text-foreground">
        <ShieldCheck aria-hidden="true" className="size-4 shrink-0 text-primary" />
        <Trans>Front desk is asking you: give this customer 10% off?</Trans>
      </p>
      {step === ASK_STEP ? (
        <div className="mt-2.5 flex gap-2">
          <Button size="sm" onClick={() => setStep(ASK_STEP + 1)}>
            <Trans>Agree</Trans>
          </Button>
          <span className="self-center text-body-sm text-muted-foreground">
            <Trans>Your turn, just one tap</Trans>
          </span>
        </div>
      ) : (
        <p className="mt-1.5 flex items-center gap-1.5 text-body-sm text-muted-foreground">
          <Check aria-hidden="true" className="size-3.5 text-success" />
          <Trans>You agreed</Trans>
        </p>
      )}
    </li>,
    <Line key="agreed" bot={frontDesk}>
      <Trans>The shop is happy to take 10% off for you. We will deliver on Saturday.</Trans>
    </Line>,
    <Line key="writer" bot={writer}>
      <Trans>Many people asked about the oak table. I drafted a post for you to look at.</Trans>
    </Line>,
    <Line key="chief" bot={chief}>
      <Trans>One customer helped, one post ready. You only had to answer once.</Trans>
    </Line>,
  ];

  return (
    <section className="mx-auto flex min-h-[72dvh] max-w-[480px] flex-col items-center justify-center gap-4">
      <div className="flex flex-col items-center gap-1 text-center">
        <SectionHeading
          as="h1"
          variant="heading"
          ref={headingRef}
          tabIndex={-1}
          className="outline-none"
        >
          {t`Example: a shop's bot team at work`}
        </SectionHeading>
        <p className="text-body-sm text-muted-foreground">
          <Trans>Short example, without using your AI account</Trans>
        </p>
      </div>

      <div className="w-full overflow-hidden rounded-3xl border border-border bg-card shadow-sm">
        <div className="flex items-center gap-4 border-b border-border/70 bg-background/60 px-4 py-2.5">
          {[chief, frontDesk, writer].map((bot) => (
            <span key={bot.identity} className="flex items-center gap-1.5 text-body-sm font-medium">
              <BotAvatar
                identity={bot.identity}
                avatarSet="vnbot"
                color={bot.color}
                size={26}
                activity="idle"
              />
              {bot.name}
            </span>
          ))}
        </div>
        <ol
          aria-live="polite"
          className="flex min-h-[420px] flex-col gap-2.5 bg-background/40 p-4 text-left"
        >
          {lines.slice(0, step + 1)}
        </ol>
      </div>

      <Button variant={step >= LAST_STEP ? "default" : "ghost"} onClick={onDone}>
        {step >= LAST_STEP ? <Trans>Build a team for me</Trans> : <Trans>Skip the example</Trans>}
      </Button>
    </section>
  );
}

function Line({
  from,
  bot,
  children,
}: {
  from?: string;
  bot?: { name: string; identity: string; color: string };
  children: ReactNode;
}) {
  return (
    <li className={`wyb-chat-in flex max-w-[88%] gap-2 ${bot ? "" : "ms-auto flex-row-reverse"}`}>
      {bot ? (
        <BotAvatar
          identity={bot.identity}
          avatarSet="vnbot"
          color={bot.color}
          size={26}
          activity="idle"
        />
      ) : null}
      <div>
        <p className={`text-caption text-muted-foreground ${bot ? "" : "text-end"}`}>
          {bot?.name ?? from}
        </p>
        <p
          className={`rounded-2xl px-3.5 py-2 text-body ${bot ? "rounded-tl-md bg-muted text-foreground" : "rounded-tr-md bg-chat-user text-chat-user-foreground"}`}
        >
          {children}
        </p>
      </div>
    </li>
  );
}
