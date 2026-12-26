import { Trans, useLingui } from "@lingui/react/macro";
import { useTimeout } from "@rakazo/chat-ui/hooks";
import { BOT_COLOR_LIST } from "@rakazo/contracts";
import { BotAvatar, Button, defaultVnbotAvatarValue, SectionHeading } from "@rakazo/ui-web";
import {
  Brain,
  Check,
  ExternalLink,
  Laptop,
  LayoutGrid,
  NotebookPen,
  Sparkles,
} from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import "./wake-your-bot.css";

type Stage = "asleep" | "example" | "account" | "no-account" | "connected";

type RecommendedAiOption = {
  value: string;
  name: string;
  signupUrl: string;
  costNote: string;
};

/** One bot identity from the very first screen to Chief's chat: Forge Orange with Nón. */
export const FIRST_BOT_ONBOARDING_COLOR = defaultVnbotAvatarValue(
  BOT_COLOR_LIST.find((color) => color.id === "orange")?.hex ?? "orange",
);

function hasSeenExample(userId: string) {
  try {
    return localStorage.getItem(`rakazo:wake-example:${userId}`) === "seen";
  } catch {
    return false;
  }
}

export function WakeYourBot({
  userId,
  visible,
  connected,
  subscription,
  recommended,
  onSubscription,
  onRecommended,
  onProviders,
  onContinue,
}: {
  userId: string;
  visible: boolean;
  connected: boolean;
  /** Short service name for the user's paid plan (e.g. "ChatGPT"), never with double "gói". */
  subscription?: string;
  recommended?: RecommendedAiOption;
  onSubscription: () => void;
  onRecommended?: () => void;
  onProviders: () => void;
  onContinue: () => void;
}) {
  const { t } = useLingui();
  const [current, setStage] = useState<Stage>(() =>
    hasSeenExample(userId) ? "account" : "asleep",
  );
  const [scene, setScene] = useState(0);
  const [checkedCount, setCheckedCount] = useState(0);
  const [stirred, setStirred] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const wakeButton = useRef<HTMLButtonElement>(null);
  const stage = connected ? "connected" : current;

  useLayoutEffect(() => {
    if (!visible) return;
    if (stage === "asleep") wakeButton.current?.focus({ preventScroll: true });
    else heading.current?.focus({ preventScroll: true });
  }, [stage, visible]);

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
      if (scene >= 3) finishExample();
      else setScene((value) => value + 1);
    },
    stage === "example" ? 5000 : null,
    scene,
  );

  useTimeout(
    () => setCheckedCount((count) => count + 1),
    stage === "example" && scene === 3 && checkedCount < 4 ? 750 : null,
    `${scene}:${checkedCount}`,
  );

  const titles: Record<Stage, string> = {
    asleep: t`Wake your bot`,
    example: t`Example: getting ready for Sunday`,
    account: t`Give your bot an AI account`,
    "no-account": t`Get an AI account`,
    connected: t`Your bot is awake!`,
  };

  if (stage === "asleep") {
    return (
      <section className="mx-auto flex min-h-[72dvh] max-w-[460px] flex-col items-center justify-center gap-6 text-center">
        <SectionHeading
          as="h1"
          variant="heading"
          ref={heading}
          tabIndex={-1}
          className="sr-only outline-none"
        >
          {titles.asleep}
        </SectionHeading>
        <button
          ref={wakeButton}
          type="button"
          aria-label={titles.asleep}
          data-stir={stirred || undefined}
          onPointerEnter={() => setStirred(true)}
          onPointerLeave={() => setStirred(false)}
          onFocus={() => setStirred(true)}
          onBlur={() => setStirred(false)}
          onTouchStart={() => setStirred(true)}
          onClick={() => {
            setScene(0);
            setCheckedCount(0);
            setStage("example");
          }}
          className={`group relative flex w-full max-w-[360px] cursor-pointer flex-col items-center overflow-hidden rounded-[2rem] border border-border/70 bg-card/70 px-6 pb-8 pt-10 shadow-sm outline-none transition-colors hover:border-border focus-visible:ring-2 focus-visible:ring-ring ${stirred ? "wyb-stir" : ""}`}
        >
          {/* Dim desk vignette drawn with theme-aware shapes, no stock art. */}
          <svg
            aria-hidden="true"
            viewBox="0 0 360 280"
            className="pointer-events-none absolute inset-0 size-full"
          >
            <defs>
              <radialGradient id="wyb-desk-glow" cx="50%" cy="46%" r="54%">
                <stop offset="0%" stopColor="var(--warning)" stopOpacity="0.22" />
                <stop offset="65%" stopColor="var(--warning)" stopOpacity="0.04" />
                <stop offset="100%" stopColor="var(--warning)" stopOpacity="0" />
              </radialGradient>
            </defs>
            <rect width="360" height="280" fill="url(#wyb-desk-glow)" className="wyb-lamp-glow" />
            {/* Quiet desk lamp silhouette on the left */}
            <g className="text-muted-foreground/35">
              <path
                d="M52 204 L68 122 L92 104"
                fill="none"
                stroke="currentColor"
                strokeWidth="5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <path d="M84 96 L112 102 L104 118 L78 110 Z" fill="currentColor" />
              <rect x="38" y="202" width="32" height="7" rx="3.5" fill="currentColor" />
            </g>
            {/* Closed laptop & notepad silhouette on the right */}
            <g className="text-muted-foreground/30">
              <rect x="252" y="196" width="66" height="8" rx="4" fill="currentColor" />
              <rect x="266" y="186" width="44" height="8" rx="3" fill="currentColor" />
              <rect x="256" y="176" width="18" height="3" rx="1.5" fill="currentColor" />
            </g>
            {/* Desk surface */}
            <rect x="18" y="206" width="324" height="10" rx="5" className="fill-border/70" />
            <rect x="44" y="216" width="10" height="46" rx="4" className="fill-border/45" />
            <rect x="306" y="216" width="10" height="46" rx="4" className="fill-border/45" />
          </svg>

          {/* Floating "z" sleep puffs */}
          <span
            aria-hidden="true"
            className="pointer-events-none absolute right-[24%] top-8 select-none text-heading3 font-medium text-foreground/55 wyb-z wyb-z-1"
          >
            z
          </span>
          <span
            aria-hidden="true"
            className="pointer-events-none absolute right-[17%] top-5 select-none text-heading2 font-medium text-foreground/55 wyb-z wyb-z-2"
          >
            z
          </span>
          <span
            aria-hidden="true"
            className="pointer-events-none absolute right-[28%] top-14 select-none text-body-sm font-medium text-foreground/55 wyb-z wyb-z-3"
          >
            z
          </span>

          <div className="wyb-avatar wyb-asleep-avatar relative z-10 mt-1 mb-3">
            <BotAvatar
              identity="chief"
              avatarSet="vnbot"
              color={FIRST_BOT_ONBOARDING_COLOR}
              size={204}
              activity="idle"
            />
          </div>
          <span className="relative z-10 mt-2 text-body font-medium text-foreground/85">
            <Trans>Tap the bot to wake it up</Trans>
          </span>
        </button>

        <Button variant="ghost" size="sm" onClick={finishExample}>
          <Trans>Skip the example</Trans>
        </Button>
      </section>
    );
  }

  if (stage === "example") {
    const checklist = [
      t`Mushrooms and vegetables for the vegetarian dish`,
      t`Honey-glazed chicken and herbs`,
      t`Fresh dipping sauce and greens`,
      t`Fruit for dessert`,
    ];
    return (
      <section className="mx-auto flex min-h-[72dvh] max-w-[480px] flex-col items-center justify-center gap-4">
        <div className="flex flex-col items-center gap-1 text-center">
          <SectionHeading
            as="h1"
            variant="heading"
            ref={heading}
            tabIndex={-1}
            className="outline-none"
          >
            {titles.example}
          </SectionHeading>
          <p className="text-body-sm text-muted-foreground">
            <Trans>Short example, without using your AI account</Trans>
          </p>
        </div>

        <div className="w-full overflow-hidden rounded-3xl border border-border bg-card shadow-sm">
          {/* Mini VNBot chat header */}
          <div className="flex items-center justify-between border-b border-border/70 bg-background/60 px-4 py-2.5">
            <div className="flex items-center gap-2">
              <div className="wyb-avatar wyb-half-awake">
                <BotAvatar
                  identity="chief"
                  avatarSet="vnbot"
                  color={FIRST_BOT_ONBOARDING_COLOR}
                  size={30}
                  activity={scene === 1 ? "reading" : scene >= 2 ? "writing" : "idle"}
                />
              </div>
              <span className="text-body font-medium text-foreground">Chief</span>
            </div>
            <span className="rounded-full bg-muted px-2.5 py-0.5 text-caption font-medium text-muted-foreground">
              <Trans>Example</Trans>
            </span>
          </div>

          <ol
            aria-live="polite"
            className="flex min-h-[296px] flex-col gap-2.5 bg-background/40 p-4 text-left"
          >
            <li className="wyb-chat-in ms-auto max-w-[85%] rounded-2xl rounded-br-md bg-chat-user px-3.5 py-2 text-body text-chat-user-foreground">
              <span className="sr-only">
                <Trans>You</Trans>.{" "}
              </span>
              <Trans>My family is coming over on Sunday. Can you help me get ready?</Trans>
            </li>
            <li className="wyb-chat-in max-w-[85%] rounded-2xl rounded-bl-md bg-muted px-3.5 py-2 text-body text-foreground">
              <span className="sr-only">
                <Trans>Bot</Trans>.{" "}
              </span>
              <Trans>Sure. How many people are coming?</Trans>
            </li>

            {scene >= 1 ? (
              <li className="wyb-chat-in ms-auto max-w-[85%] rounded-2xl rounded-br-md bg-chat-user px-3.5 py-2 text-body text-chat-user-foreground">
                <span className="sr-only">
                  <Trans>You</Trans>.{" "}
                </span>
                <Trans>Six, and one person is vegetarian.</Trans>
              </li>
            ) : null}

            {scene === 1 ? (
              <li className="wyb-chat-in flex items-center gap-2 px-1 text-body-sm text-muted-foreground">
                <Sparkles aria-hidden="true" className="size-3.5 shrink-0 text-primary" />
                <span>
                  <Trans>Looking up simple dishes for six…</Trans>
                </span>
              </li>
            ) : null}

            {scene >= 2 ? (
              <li className="wyb-chat-in rounded-2xl border border-border bg-card p-3 shadow-xs">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <span className="text-body font-medium text-foreground">
                      <Trans>Sunday lunch</Trans>
                    </span>
                    <span className="ms-2 text-caption text-muted-foreground">
                      <Trans>6 guests</Trans>
                    </span>
                  </div>
                  <span className="text-caption text-muted-foreground">
                    {scene === 2 ? <Trans>Writing…</Trans> : <Trans>Ready</Trans>}
                  </span>
                </div>
                <ul className="space-y-1.5">
                  {checklist.map((item, idx) => {
                    const ticked = scene >= 3 && idx < checkedCount;
                    return (
                      <li
                        key={item}
                        className="wyb-check-row flex items-center gap-2 text-body-sm text-foreground"
                        style={{ animationDelay: `${idx * 90}ms` }}
                      >
                        <span
                          aria-hidden="true"
                          className={`grid size-4 shrink-0 place-items-center rounded-full border transition-colors ${
                            ticked
                              ? "border-transparent bg-success text-background"
                              : "border-muted-foreground/40"
                          }`}
                        >
                          {ticked ? <Check className="wyb-check-mark size-2.5 stroke-[3]" /> : null}
                        </span>
                        <span className={ticked ? "text-muted-foreground line-through" : ""}>
                          {item}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </li>
            ) : null}
          </ol>

          <div className="h-1 w-full bg-muted">
            <div
              className="h-full bg-primary transition-[width] duration-700 ease-out"
              style={{ width: `${Math.min(100, (scene + 1) * 25)}%` }}
            />
          </div>
        </div>

        <div className="flex items-center gap-2">
          {scene >= 3 ? (
            <Button onClick={finishExample}>
              <Trans>Continue</Trans>
            </Button>
          ) : (
            <Button variant="ghost" onClick={finishExample}>
              <Trans>Skip the example</Trans>
            </Button>
          )}
        </div>
      </section>
    );
  }

  return (
    <section className="mx-auto flex min-h-[72dvh] max-w-[480px] flex-col items-center justify-center gap-5 text-center">
      {/* The 4-part scene: desk, computer, memory lit; brain lights up on connect. */}
      <div className="relative flex w-full max-w-[468px] flex-col items-center rounded-[2rem] border border-border/70 bg-card/60 px-4 pb-5 pt-6">
        <div
          aria-hidden="true"
          className={`wyb-lamp-glow pointer-events-none absolute inset-x-10 top-6 h-36 rounded-full bg-warning/20 blur-2xl ${connected ? "wyb-wake-halo" : ""}`}
          data-lit={connected || undefined}
        />

        <div className="relative z-10 flex w-full flex-col items-center gap-3 sm:grid sm:grid-cols-[1fr_auto_1fr] sm:gap-2">
          {/* Connector lines from desk, computer, memory and brain into the bot on wider screens */}
          <svg
            aria-hidden="true"
            viewBox="0 0 432 144"
            className="pointer-events-none absolute inset-0 hidden size-full sm:block"
          >
            <path
              d="M126 42 L170 68"
              stroke="var(--primary)"
              strokeOpacity="0.45"
              strokeWidth="2"
              strokeLinecap="round"
              className="wyb-brain-wire"
            />
            <path
              d="M126 102 L170 78"
              stroke="var(--primary)"
              strokeOpacity="0.45"
              strokeWidth="2"
              strokeLinecap="round"
              className="wyb-brain-wire"
            />
            <path
              d="M306 42 L262 68"
              stroke={connected ? "var(--primary)" : "var(--border)"}
              strokeOpacity={connected ? "0.7" : "0.9"}
              strokeWidth="2"
              strokeDasharray={connected ? undefined : "4 4"}
              strokeLinecap="round"
              className="wyb-brain-wire"
            />
            <path
              d="M306 102 L262 78"
              stroke="var(--primary)"
              strokeOpacity="0.45"
              strokeWidth="2"
              strokeLinecap="round"
              className="wyb-brain-wire"
            />
          </svg>
          {/* Center on mobile, middle column on desktop */}
          <div className="relative flex flex-col items-center justify-center px-1 sm:order-2">
            {connected ? (
              <span
                aria-hidden="true"
                className="wyb-wake-pulse pointer-events-none absolute -right-3 top-2 size-3.5 rounded-full bg-primary"
              />
            ) : null}
            <div
              className={`wyb-avatar ${connected ? "wyb-connected-avatar" : "wyb-waiting-brain"}`}
            >
              <BotAvatar
                identity="chief"
                avatarSet="vnbot"
                color={FIRST_BOT_ONBOARDING_COLOR}
                size={124}
                activity="idle"
              />
            </div>
          </div>

          {/* Desk & Computer (always lit) */}
          <div className="flex w-full flex-wrap justify-center gap-2 sm:order-1 sm:w-auto sm:flex-col sm:items-end sm:gap-2.5">
            <div className="wyb-node wyb-node-lit wyb-node-lit-delayed-1 flex items-center gap-1.5 whitespace-nowrap rounded-xl border px-2.5 py-1.5 text-label font-medium">
              <LayoutGrid aria-hidden="true" className="size-3.5 shrink-0 text-primary" />
              <span>
                <Trans>Desk</Trans>
              </span>
            </div>
            <div className="wyb-node wyb-node-lit wyb-node-lit-delayed-2 flex items-center gap-1.5 whitespace-nowrap rounded-xl border px-2.5 py-1.5 text-label font-medium">
              <Laptop aria-hidden="true" className="size-3.5 shrink-0 text-primary" />
              <span>
                <Trans>Computer</Trans>
              </span>
            </div>
          </div>

          {/* Brain (dark until connected!) & Memory (lit) */}
          <div className="flex w-full flex-wrap justify-center gap-2 sm:order-3 sm:w-auto sm:flex-col sm:items-start sm:gap-2.5">
            <div
              data-testid="wake-brain-node"
              data-lit={connected || undefined}
              className={`wyb-node flex items-center gap-1.5 whitespace-nowrap rounded-xl border px-2.5 py-1.5 text-label font-medium ${
                connected ? "wyb-node-lit wyb-node-brain-awake" : "wyb-node-dark"
              }`}
            >
              <Brain
                aria-hidden="true"
                className={`size-3.5 shrink-0 ${connected ? "text-primary" : "text-muted-foreground"}`}
              />
              <span>
                <Trans>Your AI</Trans>
              </span>
            </div>
            <div className="wyb-node wyb-node-lit wyb-node-lit-delayed-3 flex items-center gap-1.5 whitespace-nowrap rounded-xl border px-2.5 py-1.5 text-label font-medium">
              <NotebookPen aria-hidden="true" className="size-3.5 shrink-0 text-primary" />
              <span>
                <Trans>Memory</Trans>
              </span>
            </div>
          </div>
        </div>
      </div>

      <SectionHeading
        as="h1"
        variant="heading"
        ref={heading}
        tabIndex={-1}
        className="outline-none"
      >
        {titles[stage]}
      </SectionHeading>

      {stage === "account" ? (
        <>
          <p className="max-w-[400px] text-body text-muted-foreground">
            <Trans>
              VNBot gives your bot a desk, a computer and a memory. Your AI account is its brain.
            </Trans>
          </p>
          <div className="grid w-full max-w-[380px] gap-2.5">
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
        <div className="flex w-full max-w-[400px] flex-col gap-4">
          {recommended ? (
            <div className="rounded-2xl border border-border bg-card p-4 text-left shadow-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="text-body-lg font-medium text-foreground">{recommended.name}</span>
                <span className="rounded-full border border-border/70 bg-background px-2.5 py-0.5 text-caption font-medium text-muted-foreground">
                  <Trans>Easiest start</Trans>
                </span>
              </div>
              <p className="mt-1.5 text-body-sm text-muted-foreground">{recommended.costNote}</p>
              <ol className="mt-3 space-y-2 text-body-sm text-foreground">
                <li className="flex gap-2">
                  <span className="font-medium text-muted-foreground">1.</span>
                  <span>
                    <Trans>Open the sign-up page and sign in to create a key.</Trans>
                  </span>
                </li>
                <li className="flex gap-2">
                  <span className="font-medium text-muted-foreground">2.</span>
                  <span>
                    <Trans>Copy that key and come back here to paste it in.</Trans>
                  </span>
                </li>
              </ol>
              <a
                href={recommended.signupUrl}
                target="_blank"
                rel="noreferrer"
                className="mt-3 inline-flex items-center gap-1.5 text-body-sm font-medium text-primary underline underline-offset-4"
              >
                <Trans>Open {recommended.name}</Trans>
                <ExternalLink aria-hidden="true" className="size-3.5" />
              </a>
            </div>
          ) : (
            <p className="text-body text-muted-foreground">
              <Trans>
                Pick an AI service to create an account on its website. Some offer limited free
                access to try first.
              </Trans>
            </p>
          )}
          <p className="text-body-sm text-muted-foreground">
            <Trans>
              You pay the AI service directly. VNBot doesn’t charge for your AI account.
            </Trans>
          </p>
          <div className="grid w-full gap-2">
            <Button onClick={recommended && onRecommended ? onRecommended : onProviders}>
              {recommended ? (
                <Trans>I copied my key, paste it now</Trans>
              ) : (
                <Trans>See AI services</Trans>
              )}
            </Button>
            {recommended ? (
              <Button variant="outline" onClick={onProviders}>
                <Trans>Other ways</Trans>
              </Button>
            ) : null}
            <Button variant="ghost" onClick={() => setStage("account")}>
              <Trans>Back</Trans>
            </Button>
          </div>
        </div>
      ) : null}

      {connected ? (
        <>
          <p className="max-w-[380px] text-body text-muted-foreground">
            <Trans>Desk, computer, memory and brain are all lit up. Ready when you are.</Trans>
          </p>
          <Button onClick={onContinue}>
            <Trans>Continue</Trans>
          </Button>
        </>
      ) : null}
    </section>
  );
}
