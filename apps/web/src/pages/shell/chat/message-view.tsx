import { plural } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { useUserMarkdown } from "@rakazo/chat-ui/user-markdown";
import { ChatMarkdown, LinkifiedText, withBlockMentions } from "@rakazo/chat-ui/web";
import type {
  BotAvatarSet,
  CardAnswer,
  ComputerReleaseReason,
  LoginFieldInput,
  MessageBlock,
  MessageReaction,
  ThreadMessage,
} from "@rakazo/contracts";
import { consecutiveImageRun } from "@rakazo/contracts";
import type { ChildBotBlock, PeerExchange, UserMentionTarget } from "@rakazo/core";
import {
  accountDisplay,
  blocksWithoutQuoteComments,
  catalogRequirementAction,
  composerDraftKey,
  isPeerReceiptBlocks,
  isPendingSendMessage,
  isRunningHelperCard,
  isToolActivityBlock,
  messageAuthorName,
  otherAuthor,
  personColors,
  productOffset,
  splitMentionText,
  ZALO_CONNECTOR_ID,
} from "@rakazo/core";
import { skippedImageLabel } from "@rakazo/i18n/image-skip";
import { webTokensForAppearance } from "@rakazo/ui-tokens";
import { BotAvatar, buttonVariants, cn } from "@rakazo/ui-web";
import { memo, Suspense, use, useCallback, useEffect, useMemo } from "react";
import { CollaborationMarker } from "../../../components/ai/CollaborationMarker";
import { BuiCard } from "../../../components/ai/primitives";
import { ComputerCard } from "../../../components/computers/ComputerCard";
import { ErrorBoundary, SectionLoadFailed } from "../../../components/ErrorBoundary";
import { ArtifactFileCard } from "../../../components/messages/ArtifactFileCard";
import { AskCard } from "../../../components/messages/AskCard";
import { CloudAgentCard } from "../../../components/messages/CloudAgentCard";
import { LazyOutgoingDraftCard } from "../../../components/messages/LazyOutgoingDraftCard";
import { McpAppFrame } from "../../../components/messages/McpAppFrame";
import { SubagentCard } from "../../../components/messages/SubagentCard";
import {
  LIVE_TOOL_STEP_WINDOW,
  StandaloneThinkingActivity,
  StandaloneToolActivity,
  ThinkingDisclosure,
  ToolActivityDisclosure,
  ToolOnlyNarration,
  ToolSteps,
} from "../../../components/messages/ToolActivityDisclosure";
import { PageBlockCard } from "../../../components/pages/PageBlockCard";
import { useBotNameColor } from "../../../lib/bots/use-bot-name-color";
import {
  isToolOnlyNarration,
  renderableMessageBlocks,
  shouldRenderToolCard,
  toolStepCount,
} from "../../../lib/chat/tool-activity-view";
import { messageProviderLabel } from "../../../lib/integrations/messaging";
import type { ArtifactTarget } from "../../../lib/pages/artifact-open";
import type { PageBlock } from "../../../lib/pages/page-cards";
import { useAppTheme, useOpenPage } from "../../../lib/pages/pages";
import { lazyComponent } from "../../../lib/platform/preload-recovery";
import { replyRendered } from "../../../lib/platform/reply-timing";
import type { createSpaceRpc } from "../../../lib/query/rpc";
import { ZaloConnectCard } from "../../plugins/enterprise/zalo-connect-card";
import { AvatarDownloadMenu } from "../bots/avatar-download-menu";
import type { ImportSetupTarget } from "../bots/import-setup-card";
import { ImportSetupCard } from "../bots/import-setup-card";
import { OfflineStatus } from "../composer/offline-status";
import { PointSourceCard } from "../point-ask/point-ask-lazy";
import { PointPanelContext } from "../point-ask/point-panel-context";
import { PlaceReply } from "../show-me";
import { QuoteWells, ReplyLine } from "./chat-context";
import { FALLBACK_BOT_COLOR, previewMessageText } from "./chat-shared";
import { HandoffRow } from "./handoff-row";
import type { GalleryImage } from "./image-gallery";
import { MessageImageRow } from "./image-gallery";
import { UserMention } from "./mentions/user-mention";
import {
  AppConnectCard,
  ArtifactImage,
  BotMention,
  ChartBlockView,
  ChoiceCard,
  McpApprovalCard,
  SkillSavedCard,
} from "./message-cards";
import { MessageHoverActions } from "./message-hover-actions";
import { RoutineEventRow } from "./routine-event-row";

const ProductMessage = lazyComponent(() =>
  import("./product-message").then((module) => module.ProductMessage),
);
const McpAppCard = lazyComponent(() =>
  import("../../../components/messages/McpAppCard").then((module) => module.McpAppCard),
);
const ToolQuestionCard = lazyComponent(() =>
  import("../../../components/messages/ToolQuestionCard").then((module) => module.ToolQuestionCard),
);
const SkillDraftCard = lazyComponent(() =>
  import("../../../components/teach/SkillDraftCard").then((module) => module.SkillDraftCard),
);
const PhoneCallCard = lazyComponent(() =>
  import("../../../components/phone-calls/PhoneCallCard").then((module) => module.PhoneCallCard),
);

export const MessageView = memo(function MessageView({
  artifactTarget,
  canAnswer,
  separateAnswers,
  canDismiss,
  message,
  meId,
  mentions,
  pages,
  isPageSuperseded,
  onAnswer,
  onOpenBot,
  onOpenPeerMessages,
  peerExchange,
  hideSenderLabel,
  speakerName,
  memberName,
  mentionTargets,
  peerBot,
  replyParent,
  onViewReplies,
  onJumpToMessage,
  onRefresh,
  onBotChanged,
  onAddRoutine,
  voiceReady,
  speaking,
  callHoldsSpeaker,
  onSpeak,
  onOpenComputer,
  onReleaseComputer,
  onOpenImportSetup,
  onOpenAgentImport,
  onOpenApprovalSettings,
  rpc,
  showToolActivity,
  onReply,
  onMarkUnread,
  markedUnread = false,
  onReact,
}: {
  artifactTarget: ArtifactTarget;
  canAnswer: boolean;
  separateAnswers?: ReadonlySet<MessageBlock>;
  canDismiss: boolean;
  message: ThreadMessage;
  /** The signed-in person; anyone else's message is named and set apart. */
  meId?: string;
  /** Bots this reply announces, named inline in its text. */
  mentions?: readonly ChildBotBlock[];
  /** Pages saved just before this reply, drawn under its text. */
  pages?: readonly PageBlock[];
  /** Whether a later card in the chat shows the same page. */
  isPageSuperseded?: (messageId: string, block: PageBlock) => boolean;
  onAnswer: (
    message: ThreadMessage,
    text: CardAnswer["answer"],
    fields?: LoginFieldInput[],
    dismiss?: boolean,
    remember?: false,
    revoke?: true,
  ) => Promise<void>;
  onOpenBot: (botId: string) => void;
  onOpenPeerMessages: (peer: { peerBotId: string; peerBotName: string }) => void;
  /** The adjacent receipts represented by this peer line. */
  peerExchange?: PeerExchange;
  hideSenderLabel?: boolean;
  speakerName?: string;
  mentionTargets?: (text: string) => UserMentionTarget[];
  memberName?: (botId: string | undefined) => string | undefined;
  peerBot: (
    botId: string,
  ) => { name?: string; color: string; status?: string; avatarSet?: BotAvatarSet } | undefined;
  replyParent?: ThreadMessage;
  onViewReplies?: (id: string) => void;
  onJumpToMessage?: (messageId: string) => void;
  onRefresh: () => Promise<void>;
  onBotChanged: () => Promise<void>;
  onAddRoutine: (name: string, prompt: string) => void;
  voiceReady: boolean;
  speaking: boolean;
  /** An active call owns the speaker, so new reads wait until it ends. */
  callHoldsSpeaker: boolean;
  onSpeak: (message: ThreadMessage) => void;
  onOpenComputer: (botId?: string, takeControl?: boolean) => void;
  onReleaseComputer: (
    botId: string,
    runId: string | undefined,
    reason: ComputerReleaseReason,
  ) => Promise<void>;
  /** Opens where an imported item's setup is finished. */
  onOpenImportSetup?: (target: ImportSetupTarget) => void;
  /** Opens the agent import, for the option a first bot's opening question offers. */
  onOpenAgentImport?: () => void;
  onOpenApprovalSettings?: () => void;
  rpc: ReturnType<typeof createSpaceRpc>;
  showToolActivity: boolean;
  onReply: (message: ThreadMessage) => void;
  onMarkUnread?: (message: ThreadMessage) => void;
  markedUnread?: boolean;
  onReact: (message: ThreadMessage, reaction: MessageReaction) => Promise<void>;
}) {
  const { t } = useLingui();
  const surface = webTokensForAppearance(useAppTheme());
  useEffect(() => replyRendered(message), [message]);
  const isNarration =
    message.role === "bot" &&
    message.blocks.length > 0 &&
    message.blocks.every(
      (block) =>
        block.kind === "text" ||
        block.kind === "progress" ||
        block.kind === "steps" ||
        block.kind === "thinking",
    );
  const isLive = message.id.startsWith("progress:");
  const quoteMessageId = message.id.includes(":") ? undefined : message.id;

  const pointPanel = use(PointPanelContext);
  // Only what is drawn names the mentioned bots; copy, quote, and speech keep the original text.
  // A reply's quote comments show under their quotes, not again in its text.
  const blocks = useMemo(() => {
    const quoted = blocksWithoutQuoteComments(message.blocks, message.replyQuotes);
    const own = pointPanel ? pointPanel.withoutCaptures(quoted) : quoted;
    return mentions?.length
      ? withBlockMentions(
          own,
          mentions.map((bot) => ({ id: bot.botId, name: bot.name })),
        )
      : own;
  }, [message.blocks, message.replyQuotes, mentions, pointPanel]);
  const openPage = useOpenPage();
  const pageCards = pages?.length ? (
    <div className="mt-3 flex flex-col gap-3">
      {pages.map((page) => (
        <PageBlockCard
          key={`${page.pageId}:${page.version}`}
          block={page}
          updated={isPageSuperseded?.(message.id, page) ?? false}
        />
      ))}
    </div>
  ) : null;
  const visibleNarrationBlocks = renderableMessageBlocks(blocks, showToolActivity);
  const renderMention = useCallback(
    (id: string) => {
      const block = mentions?.find((bot) => bot.botId === id);
      return block ? (
        <BotMention
          block={block}
          avatarSet={peerBot(id)?.avatarSet}
          color={peerBot(id)?.color}
          onOpenBot={onOpenBot}
        />
      ) : undefined;
    },
    [mentions, onOpenBot, peerBot],
  );
  const author = message.role === "user" ? otherAuthor(message.author, meId) : undefined;
  const own = message.role === "user" && !author;
  const person = author ? personColors(author.id, surface) : undefined;
  const speakerBot = message.botId ? peerBot?.(message.botId) : undefined;
  const quoteWells = message.replyQuotes?.length ? (
    <QuoteWells quotes={message.replyQuotes} onJump={onJumpToMessage} />
  ) : null;
  const firstTextIndex = blocks.findIndex((block) => block.kind === "text");
  const pointMark = pointPanel ? <pointPanel.Mark blocks={blocks} /> : null;
  const quotesOnly = Boolean(quoteWells) && firstTextIndex === -1;
  const nameColor = useBotNameColor();
  // Anchored below the speaker and reply line so the rail centers on the bubble itself.
  // A message with text and attachments anchors it on its first text bubble.
  const canReadAloud =
    firstTextIndex !== -1 ||
    message.blocks.some((block) => block.kind === "feedback_receipt" || block.kind === "products");
  const hoverAnchorIndex =
    firstTextIndex === -1
      ? blocks.findIndex((block) => block.kind === "ask")
      : blocks.findLastIndex((block) => block.kind === "text");
  const peerReceipt = isPeerReceiptBlocks(message.blocks);
  const markdown = useUserMarkdown(message.role === "user" && !pointPanel ? blocks : undefined);
  const hoverActions =
    peerReceipt || pointPanel ? null : (
      <MessageHoverActions
        markdown={markdown}
        message={message}
        side={own ? "start" : "end"}
        speakerName={speakerName ?? author?.name}
        onReply={onReply}
        onMarkUnread={onMarkUnread}
        markedUnread={markedUnread}
        pageTarget={isLive ? undefined : artifactTarget}
        skipImageTarget={meId && message.author?.id === meId ? artifactTarget : undefined}
        onReact={onReact}
        speech={
          voiceReady && !isLive && canReadAloud && message.role !== "user"
            ? { speaking, disabled: callHoldsSpeaker && !speaking, onSpeak: () => onSpeak(message) }
            : undefined
        }
      />
    );
  const messageContext = (
    <>
      {hideSenderLabel ? null : speakerName ? (
        <div
          className="mb-1.5 flex items-center gap-2 text-body-sm font-semibold tracking-tight"
          dir="auto"
          style={{ color: nameColor(message.botId ?? "bot", speakerBot?.color) }}
        >
          <AvatarDownloadMenu name={speakerName}>
            <BotAvatar
              color={speakerBot?.color ?? FALLBACK_BOT_COLOR}
              avatarSet={speakerBot?.avatarSet}
              identity={message.botId}
              size={22}
            />
          </AvatarDownloadMenu>
          {/* The outer span keeps wrapped lines on the side of the avatar. */}
          <span className="wrap-anywhere">
            <span dir="auto">{speakerName}</span>
          </span>
        </div>
      ) : author && person ? (
        <div
          className="mb-1.5 flex items-center gap-2 text-body-sm font-semibold tracking-tight"
          style={{ color: person.name }}
        >
          <span
            aria-hidden
            className="grid size-[22px] shrink-0 place-items-center rounded-full text-label"
            style={{ backgroundColor: person.avatar, color: person.avatarText }}
          >
            {accountDisplay(author, author.name).initial}
          </span>
          <span className="wrap-anywhere">
            <span dir="auto">{author.name}</span>
          </span>
        </div>
      ) : null}
      {quotesOnly ? (
        <div className={cn("flex", own && "justify-end")}>
          <div className="relative flex w-fit max-w-full [@media(hover:none)]:w-full [@media(hover:none)]:flex-wrap">
            <div
              data-testid="message-user-bubble"
              className={cn(
                "max-w-full rounded-2xl px-4 py-2.5 text-body-lg",
                author ? "bg-muted text-foreground" : "bg-chat-user text-chat-user-foreground",
              )}
              style={person ? { backgroundColor: person.bubble } : undefined}
            >
              {quoteWells}
            </div>
            {hoverActions}
          </div>
        </div>
      ) : null}
      {onViewReplies && message.role === "user" && !isPendingSendMessage(message) ? (
        <ReplyLine
          target={artifactTarget}
          message={message}
          meId={meId}
          fallbackText={replyParent ? previewMessageText(replyParent) : undefined}
          author={messageAuthorName(
            {
              role: message.replyPreview?.role ?? replyParent?.role,
              botId: message.replyPreview?.botId ?? replyParent?.botId,
              author: message.replyPreview?.author ?? replyParent?.author,
            },
            meId,
            (botId) => (botId ? peerBot(botId)?.name : undefined) ?? memberName?.(botId),
            { you: t`You`, bot: t`Bot` },
          )}
          onViewReplies={onViewReplies}
        />
      ) : null}
    </>
  );
  const renderMarkdown = (text: string) => (
    <ChatMarkdown renderMention={renderMention} onOpenPage={openPage}>
      {text}
    </ChatMarkdown>
  );
  if (isNarration) {
    if (visibleNarrationBlocks.length === 0) return null;
    if (isToolOnlyNarration(message.blocks, showToolActivity)) {
      return (
        <>
          {messageContext}
          <div className="relative">
            <ToolOnlyNarration blocks={visibleNarrationBlocks} live={isLive} message={message} />
            {hoverActions}
          </div>
        </>
      );
    }
    return (
      <>
        {messageContext}
        <div className="relative w-fit max-w-full [@media(hover:none)]:w-full">
          <div className="flex w-fit max-w-full justify-start [@media(hover:none)]:w-full">
            <div
              data-testid="message-bot-bubble"
              className="max-w-full space-y-2.5 rounded-2xl bg-muted px-4 py-2.5 text-body-lg text-foreground"
              dir="auto"
            >
              {visibleNarrationBlocks.map((block, i) => {
                if (block.kind === "thinking") {
                  return (
                    <ThinkingDisclosure
                      key={i}
                      text={block.text}
                      live={isLive && i === visibleNarrationBlocks.length - 1}
                    />
                  );
                }
                if (block.kind === "steps") {
                  return (
                    <ToolActivityDisclosure
                      key={i}
                      live={isLive}
                      stepCount={toolStepCount(block.steps)}
                      durationMs={block.durationMs}
                    >
                      <ToolSteps
                        steps={block.steps}
                        currentIndex={isLive ? block.steps.length - 1 : undefined}
                        limit={isLive ? LIVE_TOOL_STEP_WINDOW : undefined}
                        message={isLive ? undefined : message}
                      />
                    </ToolActivityDisclosure>
                  );
                }
                if (block.kind === "text" || block.kind === "progress") {
                  return (
                    <div
                      key={i}
                      data-quote-message-id={block.kind === "text" ? quoteMessageId : undefined}
                    >
                      {block.kind === "text" && !isLive ? (
                        <PlaceReply text={block.text}>{renderMarkdown}</PlaceReply>
                      ) : (
                        <ChatMarkdown
                          streaming={block.kind === "progress"}
                          renderMention={renderMention}
                          onOpenPage={openPage}
                        >
                          {block.text}
                        </ChatMarkdown>
                      )}
                    </div>
                  );
                }
                return null;
              })}
            </div>
          </div>
          {hoverActions}
        </div>
        {pageCards}
      </>
    );
  }
  return (
    <>
      {messageContext}
      <div className={cn("relative flex flex-col gap-2", own && !peerReceipt && "items-end")}>
        {blocks.map((block, i) => {
          if (block.kind === "thinking" && shouldRenderToolCard(block, showToolActivity)) {
            const trailingOnlyActivity = blocks
              .slice(i + 1)
              .every((later) => later.kind === "progress" && later.activity === true);
            return (
              <StandaloneThinkingActivity
                key={i}
                text={block.text}
                live={isLive && trailingOnlyActivity}
              />
            );
          }
          if (block.kind === "steps" && shouldRenderToolCard(block, showToolActivity)) {
            return (
              <StandaloneToolActivity
                key={i}
                live={isLive}
                steps={block.steps}
                stepCount={toolStepCount(block.steps)}
                durationMs={block.durationMs}
              />
            );
          }
          if (isToolActivityBlock(block)) return null;
          if (block.kind === "handoff") {
            const from = memberName?.(block.fromBotId) ?? t`bot`;
            const to = memberName?.(block.toBotId) ?? t`bot`;
            return <HandoffRow key={i} from={from} to={to} text={block.text} />;
          }
          if (block.kind === "bot_message_sent" || block.kind === "bot_message_received") {
            const sent = block.kind === "bot_message_sent";
            if (
              i !==
              blocks.findIndex(
                (b) => b.kind === "bot_message_sent" || b.kind === "bot_message_received",
              )
            )
              return null;
            const peerBotId = sent ? block.toBotId : block.fromBotId;
            const peer =
              peerBot(peerBotId)?.name ??
              memberName?.(peerBotId) ??
              peerExchange?.peerBotName ??
              (sent ? block.toBotName : block.fromBotName);
            const count = peerExchange?.count ?? 1;
            const label =
              count > 1
                ? plural(count, { one: `# message with ${peer}`, other: `# messages with ${peer}` })
                : sent
                  ? t`Messaged ${peer}`
                  : t`Message from ${peer}`;
            return (
              <CollaborationMarker
                key={i}
                peerName={peer}
                color={peerBot(peerBotId)?.color ?? FALLBACK_BOT_COLOR}
                avatarSet={peerBot(peerBotId)?.avatarSet}
                identity={peerBotId}
                label={label}
                onClick={() => onOpenPeerMessages({ peerBotId, peerBotName: peer })}
              />
            );
          }
          if (block.kind === "channel_message") {
            return (
              <div
                key={i}
                className="flex items-center justify-center gap-2 py-1 text-body text-muted-foreground"
              >
                <span className="shrink-0">
                  {messageProviderLabel(block.provider, block.transport)}
                </span>
                <span>
                  {block.fromLabel}: {block.text}
                </span>
              </div>
            );
          }
          if (block.kind === "routine_event") {
            return <RoutineEventRow key={i} block={block} botId={message.botId} rpc={rpc} />;
          }
          if (block.kind === "meta") {
            return (
              <div
                key={i}
                className="flex items-center justify-center gap-2 py-1 text-body text-muted-foreground"
              >
                <span className="text-warning">◷</span>
                <span>{block.text}</span>
              </div>
            );
          }
          if (block.kind === "progress") {
            return (
              <div
                key={i}
                className="flex w-fit max-w-full justify-start [@media(hover:none)]:w-full"
              >
                <div
                  data-testid="message-bot-bubble"
                  className="max-w-full rounded-2xl bg-muted px-4 py-2.5 text-body-lg text-foreground"
                  dir="auto"
                >
                  <ChatMarkdown streaming renderMention={renderMention} onOpenPage={openPage}>
                    {block.text}
                  </ChatMarkdown>
                </div>
              </div>
            );
          }
          if (block.kind === "subagent") {
            const onStop =
              message.botId && isRunningHelperCard(message)
                ? () => rpc.threads.stopHelper({ ...artifactTarget, messageId: message.id })
                : undefined;
            return <SubagentCard key={i} message={message} block={block} onStop={onStop} />;
          }
          if (block.kind === "child_bot") {
            return (
              <div key={i} className="flex items-center gap-1.5 text-body-lg">
                <BotMention
                  block={block}
                  color={peerBot(block.botId)?.color}
                  avatarSet={peerBot(block.botId)?.avatarSet}
                  onOpenBot={onOpenBot}
                />
                {block.status === "created" ? null : (
                  <span className="text-muted-foreground">
                    {block.status === "archived" ? <Trans>archived</Trans> : <Trans>deleted</Trans>}
                  </span>
                )}
              </div>
            );
          }
          if (block.kind === "catalog_requirement") {
            const { message, action } = catalogRequirementAction(block);
            const href =
              block.target === "computer"
                ? "?settings=computer"
                : block.target === "model"
                  ? "?settings=models"
                  : "?integrations";
            return (
              <BuiCard
                key={i}
                className="flex max-w-md flex-wrap items-center justify-between gap-3"
                role="group"
                aria-label={message}
              >
                <p>{message}</p>
                <a className={buttonVariants({ variant: "outline", size: "sm" })} href={href}>
                  {action}
                </a>
              </BuiCard>
            );
          }
          if (block.kind === "skill_saved") return <SkillSavedCard block={block} key={i} />;
          if (block.kind === "choice") {
            const botId = "botId" in artifactTarget ? artifactTarget.botId : message.botId;
            if (!botId) return null;
            return (
              <ChoiceCard
                key={i}
                botId={botId}
                messageId={message.id}
                block={block}
                onBotChanged={onBotChanged}
                draftKey={composerDraftKey(artifactTarget)}
              />
            );
          }
          if (block.kind === "app_connect") {
            const botId = "botId" in artifactTarget ? artifactTarget.botId : message.botId;
            if (!botId) return null;
            if (block.connectorId === ZALO_CONNECTOR_ID) return <ZaloConnectCard key={i} />;
            return (
              <div key={i} className="flex justify-start">
                <AppConnectCard
                  botId={botId}
                  threadId={message.threadId}
                  messageId={message.id}
                  block={block}
                />
              </div>
            );
          }
          if (block.kind === "page") {
            return (
              <PageBlockCard
                key={i}
                block={block}
                updated={isPageSuperseded?.(message.id, block) ?? false}
              />
            );
          }
          if (block.kind === "products") {
            return (
              <ErrorBoundary key={i} fallback={<SectionLoadFailed />}>
                <Suspense fallback={null}>
                  <ProductMessage
                    messageId={message.id}
                    items={block.items}
                    offset={productOffset(blocks, i)}
                    target={artifactTarget}
                  />
                </Suspense>
              </ErrorBoundary>
            );
          }
          if (block.kind === "chart") {
            return (
              <div key={i} className="flex justify-start">
                <ChartBlockView name={block.name} spec={block.spec} data={block.data} />
              </div>
            );
          }
          if (block.kind === "app") {
            return (
              <div key={i} className="flex justify-start">
                <Suspense fallback={<McpAppFrame block={block} />}>
                  <McpAppCard block={block} target={artifactTarget} />
                </Suspense>
              </div>
            );
          }
          if (block.kind === "tool_question") {
            return (
              <div key={i} className="flex justify-start">
                <Suspense fallback={null}>
                  <ToolQuestionCard
                    block={block}
                    messageId={message.id}
                    target={artifactTarget}
                    canAnswer={canAnswer}
                  />
                </Suspense>
              </div>
            );
          }
          if (block.kind === "feedback_receipt") {
            return (
              <BuiCard
                key={i}
                data-testid="feedback-receipt"
                className="grid min-w-0 gap-1.5 px-4 py-3"
              >
                <div className="font-medium text-label">
                  {block.reportKind === "bug" ? (
                    <Trans>Bug report sent</Trans>
                  ) : (
                    <Trans>Feedback sent</Trans>
                  )}
                </div>
                <p dir="auto" className="whitespace-pre-wrap wrap-anywhere text-body">
                  {block.description}
                </p>
                <div className="wrap-anywhere text-caption text-muted-foreground">
                  <Trans>Receipt {block.reportId}</Trans>
                </div>
              </BuiCard>
            );
          }
          if (block.kind === "import_setup") {
            return (
              <div key={i} className="flex justify-start">
                <ImportSetupCard
                  botId={"botId" in artifactTarget ? artifactTarget.botId : message.botId}
                  block={block}
                  onOpen={onOpenImportSetup}
                />
              </div>
            );
          }
          if (block.kind === "mcp_approval") {
            const botId = "botId" in artifactTarget ? artifactTarget.botId : message.botId;
            if (!botId) return null;
            return (
              <div key={i} className="flex justify-start">
                <McpApprovalCard
                  botId={botId}
                  threadId={message.threadId}
                  messageId={message.id}
                  block={block}
                />
              </div>
            );
          }
          if (block.kind === "image") {
            // A message's pictures sit in one row, so only the first of a run draws it.
            const run = consecutiveImageRun(blocks, i);
            if (!run) return null;
            const pictures: GalleryImage[] = run.map((next) => ({
              artifactId: next.artifactId,
              name: next.name,
              mimeType: next.mimeType,
              target: artifactTarget,
              threadId: message.threadId,
              messageId: message.id,
            }));
            return (
              <div key={i} className={cn("flex flex-col gap-1", own ? "items-end" : "items-start")}>
                {pictures.length === 1 ? (
                  <ArtifactImage
                    target={artifactTarget}
                    artifactId={block.artifactId}
                    name={block.name}
                    threadId={message.threadId}
                    messageId={message.id}
                  />
                ) : (
                  <MessageImageRow images={pictures} />
                )}
                {run
                  .filter((image) => image.skipModel)
                  .map((image) => (
                    <span
                      key={image.artifactId}
                      className="max-w-full wrap-anywhere text-label text-muted-foreground"
                    >
                      {skippedImageLabel(image.name)}
                    </span>
                  ))}
              </div>
            );
          }
          if (block.kind === "point_source")
            return (
              <Suspense key={i} fallback={null}>
                <PointSourceCard block={block} />
              </Suspense>
            );
          if (block.kind === "file") {
            return (
              <div key={i} className={`flex ${own ? "justify-end" : "justify-start"}`}>
                <ArtifactFileCard
                  target={artifactTarget}
                  artifactId={block.artifactId}
                  name={block.name}
                  mimeType={block.mimeType}
                  size={block.size}
                />
              </div>
            );
          }
          if (block.kind === "text" && message.role === "user") {
            const targets = mentionTargets?.(block.text);
            return (
              <div key={i} className={cn("flex flex-col", own && "items-end")}>
                <div
                  className={cn(
                    "relative flex w-fit max-w-full items-end gap-1.5 [@media(hover:none)]:w-full [@media(hover:none)]:flex-wrap",
                    own && "justify-end",
                  )}
                >
                  {i === firstTextIndex ? pointMark : null}
                  <div
                    data-testid="message-user-bubble"
                    data-quote-message-id={quoteMessageId}
                    className={cn(
                      "max-w-full whitespace-pre-wrap wrap-anywhere rounded-2xl px-4 py-2.5 text-body-lg",
                      pointPanel && "point-bubble",
                      author
                        ? "bg-muted text-foreground/90"
                        : "bg-chat-user text-chat-user-foreground",
                    )}
                    dir="auto"
                    style={person ? { backgroundColor: person.bubble } : undefined}
                  >
                    {i === firstTextIndex ? quoteWells : null}
                    <LinkifiedText
                      parts={markdown?.parts(block.text)}
                      onOpenPage={openPage}
                      renderText={
                        targets?.length
                          ? (run) =>
                              splitMentionText(run, targets).map(({ text, target }, index) => {
                                if (!target) return text;
                                return (
                                  <UserMention
                                    key={index}
                                    target={target}
                                    text={text}
                                    onOpenBot={onOpenBot}
                                  />
                                );
                              })
                          : undefined
                      }
                    >
                      {block.text}
                    </LinkifiedText>
                  </div>
                  {i === hoverAnchorIndex ? hoverActions : null}
                </div>
                {message.id.startsWith("pending:offline:") && i === firstTextIndex ? (
                  <OfflineStatus message={message} />
                ) : null}
              </div>
            );
          }
          if (block.kind === "text") {
            return (
              <div
                key={i}
                className="relative flex w-fit max-w-full justify-start [@media(hover:none)]:w-full"
              >
                <div
                  data-testid="message-bot-bubble"
                  className="max-w-full rounded-2xl bg-muted px-4 py-2.5 text-body-lg text-foreground"
                  dir="auto"
                >
                  <div data-quote-message-id={quoteMessageId}>
                    {message.role === "bot" ? (
                      <PlaceReply text={block.text}>{renderMarkdown}</PlaceReply>
                    ) : (
                      renderMarkdown(block.text)
                    )}
                  </div>
                </div>
                {i === hoverAnchorIndex ? hoverActions : null}
              </div>
            );
          }
          if (block.kind === "card") {
            return (
              <div key={i} className="flex justify-start">
                <div className="flex flex-col gap-2 rounded-2xl bg-muted px-5 py-4">
                  {block.lines.map((line) => (
                    <div key={line.k} className="flex items-baseline gap-2.5 text-body-lg">
                      <span className="text-success">✓</span>
                      <span className="font-semibold text-foreground">{line.k}</span>
                      <span className="text-muted-foreground">→</span>
                      <span>{line.v}</span>
                    </div>
                  ))}
                </div>
              </div>
            );
          }
          if (block.kind === "ask") {
            return (
              <div
                key={i}
                className="relative w-fit min-w-0 max-w-full [@media(hover:none)]:w-full"
              >
                {block.outgoingDraft ? (
                  <LazyOutgoingDraftCard
                    block={block}
                    canAnswer={canAnswer && Boolean(message.runId)}
                    onAnswer={(answer, client) =>
                      client.threads.answer({
                        ...artifactTarget,
                        runId: message.runId!,
                        messageId: message.id,
                        answer,
                      })
                    }
                  />
                ) : (
                  <AskCard
                    block={block}
                    answerIsSeparate={separateAnswers?.has(block)}
                    canAnswer={canAnswer}
                    canDismiss={canDismiss}
                    onAnswer={(text, fields, remember) =>
                      onAnswer(message, text, fields, undefined, remember)
                    }
                    onDismiss={() => onAnswer(message, "", undefined, true)}
                    onRevoke={() => onAnswer(message, "", undefined, undefined, undefined, true)}
                    rpc={rpc}
                    onOpenAgentImport={onOpenAgentImport}
                    onOpenApprovalSettings={onOpenApprovalSettings}
                  />
                )}
                {i === hoverAnchorIndex ? hoverActions : null}
              </div>
            );
          }
          if (block.kind === "cloud_agent") return <CloudAgentCard key={i} block={block} />;
          if (block.kind === "skill_draft") {
            return (
              <div key={`${i}:${block.skillId}`} className="flex justify-start">
                <ErrorBoundary fallback={<SectionLoadFailed />}>
                  <Suspense fallback={null}>
                    <SkillDraftCard
                      block={block}
                      onRefresh={onRefresh}
                      onAddRoutine={onAddRoutine}
                    />
                  </Suspense>
                </ErrorBoundary>
              </div>
            );
          }
          if (block.kind === "phone_call")
            return (
              <Suspense key={block.callId} fallback={null}>
                <PhoneCallCard block={block} />
              </Suspense>
            );
          if (block.kind === "computer") {
            return (
              <ComputerCard
                key={i}
                block={block}
                botId={message.botId}
                canRelease={canAnswer}
                runId={message.runId}
                onOpen={onOpenComputer}
                onRelease={onReleaseComputer}
              />
            );
          }
          return null;
        })}
        {hoverAnchorIndex === -1 && !quotesOnly ? hoverActions : null}
      </div>
      {pageCards}
    </>
  );
});
