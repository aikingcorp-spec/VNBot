import { Trans, useLingui } from "@lingui/react/macro";
import { useTimeout } from "@rakazo/chat-ui/hooks";
import { BOT_COLOR_LIST } from "@rakazo/contracts";
import {
  BotAvatar,
  Button,
  DEFAULT_BOT_AVATAR_COLOR,
  defaultVnbotAvatarValue,
  SectionHeading,
} from "@rakazo/ui-web";
import { useLayoutEffect, useRef, useState } from "react";

type Stage = "asleep" | "example" | "account" | "no-account" | "connected";

function hasSeenExample(userId: string) {
  try {
    return localStorage.getItem(`rakazo:wake-example:${userId}`) === "seen";
  } catch {
    return false;
  }
}

export function WakeYourBot({
  userId,
  connected,
  subscription,
  onSubscription,
  onProviders,
  onContinue,
}: {
  userId: string;
  connected: boolean;
  subscription?: string;
  onSubscription: () => void;
  onProviders: () => void;
  onContinue: () => void;
}) {
  const { t } = useLingui();
  const [current, setStage] = useState<Stage>(() =>
    hasSeenExample(userId) ? "account" : "asleep",
  );
  const [scene, setScene] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null);
  const stage = connected ? "connected" : current;
  useLayoutEffect(() => heading.current?.focus(), [stage]);
  const story = [
    t`My family is coming over on Sunday. Can you help me get ready?`,
    t`Sure. How many people are coming?`,
    t`Six, and one person is vegetarian.`,
    t`Here’s a shopping list for six. I’ve grouped the vegetarian dishes so they’re easy to find.`,
  ];
  function finishExample() {
    try {
      localStorage.setItem(`rakazo:wake-example:${userId}`, "seen");
    } catch {
      // The example can still be skipped if storage is unavailable.
    }
    setStage("account");
  }
  useTimeout(
    () => {
      if (scene === story.length - 1) finishExample();
      else setScene(scene + 1);
    },
    stage === "example" ? 5200 : null,
    scene,
  );

  const face = (
    <BotAvatar
      identity="chief"
      avatarSet="vnbot"
      color={defaultVnbotAvatarValue(
        BOT_COLOR_LIST.find((color) => color.id === "orange")?.hex ?? DEFAULT_BOT_AVATAR_COLOR,
      )}
      size={stage === "asleep" ? 188 : 104}
      activity={stage === "example" && scene > 0 ? "writing" : "idle"}
      className={
        stage === "asleep"
          ? "motion-safe:animate-[logo-avatar-breathe_4s_ease-in-out_infinite] [&_[data-avatar-gaze=eyes]]:origin-center [&_[data-avatar-gaze=eyes]]:[transform-box:fill-box] [&_[data-avatar-gaze=eyes]]:scale-y-[0.08]"
          : connected
            ? ""
            : "[&_[data-avatar-gaze=eyes]]:origin-center [&_[data-avatar-gaze=eyes]]:[transform-box:fill-box] [&_[data-avatar-gaze=eyes]]:scale-y-[0.48]"
      }
    />
  );
  const titles: Record<Stage, string> = {
    asleep: t`Wake your bot`,
    example: t`Example: getting ready for Sunday`,
    account: t`Give your bot an AI account`,
    "no-account": t`Get an AI account`,
    connected: t`Your bot is awake!`,
  };
  return (
    <section className="mx-auto flex min-h-[65dvh] max-w-[440px] flex-col items-center justify-center gap-5 text-center">
      {stage === "asleep" ? (
        <button
          type="button"
          aria-label={titles.asleep}
          className="rounded-3xl focus-visible:ring-2 focus-visible:ring-ring"
          onClick={() => setStage("example")}
        >
          {face}
        </button>
      ) : (
        face
      )}
      <SectionHeading as="h1" variant="heading" ref={heading} tabIndex={-1}>
        {titles[stage]}
      </SectionHeading>
      {stage === "asleep" ? (
        <Button variant="ghost" onClick={finishExample}>
          <Trans>Skip the example</Trans>
        </Button>
      ) : null}
      {stage === "example" ? (
        <>
          <ol className="grid min-h-52 w-full gap-2 text-left" aria-live="polite">
            {story.slice(0, scene + 1).map((line, index) => (
              <li
                key={line}
                className={`w-fit max-w-[90%] rounded-xl px-3 py-2 text-body ${index % 2 ? "bg-card" : "ms-auto bg-muted"}`}
              >
                <span className="sr-only">
                  {index % 2 ? <Trans>Bot</Trans> : <Trans>You</Trans>}.
                </span>
                {line}
              </li>
            ))}
          </ol>
          <Button variant="ghost" onClick={finishExample}>
            <Trans>Skip the example</Trans>
          </Button>
        </>
      ) : null}
      {stage === "account" ? (
        <>
          <p className="text-body text-muted-foreground">
            <Trans>
              VNBot gives your bot a desk, a computer and a memory. Your AI account is its brain.
            </Trans>
          </p>
          <div className="grid w-full gap-2">
            {subscription ? (
              <Button onClick={onSubscription}>
                <Trans>I pay for {subscription}</Trans>
              </Button>
            ) : null}
            <Button variant="outline" onClick={onProviders}>
              <Trans>I have another AI account or key</Trans>
            </Button>
            <Button variant="ghost" onClick={() => setStage("no-account")}>
              <Trans>I don’t have an AI account yet</Trans>
            </Button>
          </div>
        </>
      ) : null}
      {stage === "no-account" ? (
        <>
          <p className="text-body text-muted-foreground">
            <Trans>
              Open the list to find an AI service and create an account on its website. Some offer
              free access with limits. Paid subscriptions charge monthly, and keys usually charge
              based on use.
            </Trans>
          </p>
          <p className="text-body text-muted-foreground">
            <Trans>
              You pay the AI service directly. VNBot doesn’t charge for your AI account.
            </Trans>
          </p>
          <Button onClick={onProviders}>
            <Trans>See AI services</Trans>
          </Button>
          <Button variant="ghost" onClick={() => setStage("account")}>
            <Trans>Back</Trans>
          </Button>
        </>
      ) : null}
      {connected ? (
        <Button onClick={onContinue}>
          <Trans>Continue</Trans>
        </Button>
      ) : null}
    </section>
  );
}
