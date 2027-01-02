import { Trans, useLingui } from "@lingui/react/macro";
import type {
  AgentSkillCatalogEntry,
  Bot,
  Group,
  ThreadMessage,
  ThreadSnapshot,
} from "@rakazo/contracts";
import type { SlashActionId } from "@rakazo/core";
import {
  isDiagnoseCommand,
  lastAssistantReplyAt,
  messageAuthorName,
  sideChatQuestion,
} from "@rakazo/core";
import { Button, toast } from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import type { ComponentProps, ReactNode } from "react";
import { memo, Suspense, useCallback, useEffect, useState } from "react";
import { ErrorBoundary } from "../../../components/ErrorBoundary";
import {
  appendComposerDraftText,
  forwardComposerOffers,
} from "../../../lib/composer/composer-draft";
import type { ArtifactTarget } from "../../../lib/pages/artifact-open";
import { lazyComponent } from "../../../lib/platform/preload-recovery";
import { useSpaceQueries } from "../../../lib/query/query";
import { useMemberLimits } from "../../../lib/spaces/space-policy";
import type { Panel } from "../right-panel-state";
import type { SettingsSection } from "../shell-overlay-url";
import { chatComposerKeys } from "./chat-composer-key";
import type { ChatHistoryFailure } from "./chat-history-notice";
import { ChatHistoryNotice } from "./chat-history-notice";
import { Composer } from "./composer";
import { useComposerCreditsNotice } from "./composer-error";
import { DiagnoseReply } from "./diagnose-reply";
import type { useComposerActions } from "./use-composer-actions";
import { useModelSignInRecovery } from "./use-model-sign-in-recovery";

const ComposerModelPicker = lazyComponent(() =>
  import("./composer-model-picker").then((module) => module.ComposerModelPicker),
);

type ComposerProps = ComponentProps<typeof Composer>;

/** The side chat reads one bot's chat; a group has no single bot to ask yet. */
const GROUP_HIDDEN_SLASH_ACTIONS: readonly SlashActionId[] = ["side-chat"];
const POINT_HIDDEN_SLASH_ACTIONS: readonly SlashActionId[] = ["side-chat", "diagnose"];

/** The open chat's composer, under the transcript, with the teaching notice above it. */
export const ChatComposerArea = memo(function ChatComposerArea({
  above,
  historyFailure,
  composer,
  focusComposer,
  inGroup,
  groupId,
  active,
  activeGroup,
  activeSnapshot,
  meId,
  memberName,
  recordingSkill,
  running,
  enterToSend,
  sendColors,
  modelPicker,
  onBotSaved,
  phoneCallsEnabled,
  voiceCall,
  dictationTranscribe,
  artifactTarget,
  mentionTargets,
  agentSkills,
  onMentionOpen,
  onSlashOpen,
  openSettings,
  openChatSettings,
  startSideChat,
  chainTargetPending,
  setPanel,
  onDismissPanel,
  setModelFocusRequest,
}: {
  /** The one offer shown over the composer; it renders nothing while there is none. */
  above?: ReactNode;
  historyFailure?: ChatHistoryFailure;
  focusComposer: () => void;
  composer: ReturnType<typeof useComposerActions>;
  inGroup: boolean;
  groupId: string | undefined;
  active: Bot | undefined;
  activeGroup: Group | undefined;
  activeSnapshot: ThreadSnapshot | null;
  meId: string | undefined;
  memberName: (botId: string | undefined) => string | undefined;
  recordingSkill: boolean;
  running: boolean;
  enterToSend: boolean;
  sendColors: ComposerProps["sendColors"];
  /** The model picker's keyboard state, or null when the composer shows no model. */
  modelPicker: Omit<
    ComponentProps<typeof ComposerModelPicker>,
    "bot" | "disabled" | "lastReplyAt" | "onSaved" | "onConnect" | "onConnectProvider"
  > | null;
  onBotSaved: (bot: Bot) => void;
  phoneCallsEnabled: boolean;
  voiceCall: ComposerProps["voiceCall"];
  dictationTranscribe: boolean | undefined;
  artifactTarget: ArtifactTarget;
  mentionTargets: ComposerProps["mentionTargets"];
  agentSkills: AgentSkillCatalogEntry[];
  onMentionOpen?: () => void;
  onSlashOpen: () => void;
  openSettings: (
    section: SettingsSection,
    spaceId?: string | null,
    provider?: string | null,
  ) => void;
  openChatSettings: (kind: "bot" | "group", id: string) => void;
  chainTargetPending?: boolean;
  startSideChat?: (question: string, clientNonce?: string) => Promise<boolean>;
  setPanel: (panel: Panel) => void;
  onDismissPanel?: ComposerProps["onDismissPanel"];
  setModelFocusRequest: (request: number) => void;
}) {
  const { t } = useLingui();
  const [diagnosing, setDiagnosing] = useState(false);
  const creditsNotice = useComposerCreditsNotice();
  const lockedModel = useMemberLimits().model;
  const failedRun = activeSnapshot?.run;
  const openModelsProvider = useCallback(
    (provider: string) => openSettings("models", null, provider),
    [openSettings],
  );
  const modelSignIn = useModelSignInRecovery(
    composer.displayedRunError,
    // Only the run's owner can renew the sign-in it used.
    meId && failedRun?.userId === meId ? composer.displayedRunErrorId : null,
    openModelsProvider,
  );
  const showModelPicker = Boolean(
    modelPicker && active && !inGroup && !composer.pointAsk && !lockedModel,
  );
  const openComposerModelPicker =
    showModelPicker && active?.canEdit !== false && !recordingSkill
      ? () => modelPicker?.onOpenChange?.(true)
      : undefined;
  const modelFallback =
    openComposerModelPicker && active && meId && failedRun?.userId === meId && composer.retryRun
      ? { bot: active, onBotSaved, onRetryRun: composer.retryRun }
      : null;
  const point = composer.pointAsk;
  const { chatKey, draftKey } = chatComposerKeys(inGroup, groupId, active, activeSnapshot);
  const acceptsOffers = !point && !composer.sideThreadId;
  useEffect(
    () => (acceptsOffers ? forwardComposerOffers(chatKey, draftKey) : undefined),
    [chatKey, draftKey, acceptsOffers],
  );
  if (!active && !activeGroup) return null;
  const { replyTarget } = composer;
  const waitingForReply = Boolean(chainTargetPending && !replyTarget);
  const authorOf = (message: ThreadMessage) =>
    messageAuthorName(message, meId, (botId) => memberName(botId) ?? active?.name, {
      you: t`You`,
      bot: t`Bot`,
    });
  const replyTargetName = replyTarget ? authorOf(replyTarget) : undefined;
  const sendMessage: ComposerProps["onSend"] = async (text, ...rest) => {
    if (waitingForReply) return false;
    if (!point && isDiagnoseCommand(text) && !composer.activePendingAttachments.length) {
      setDiagnosing(true);
      return true;
    }
    const question = point || inGroup || !active ? null : sideChatQuestion(text);
    if (question === null) return composer.sendMessage(text, ...rest);
    if (!startSideChat) {
      toast.error(t`Send a message before starting a side chat.`);
      return false;
    }
    if (composer.activePendingAttachments.length || replyTarget || composer.replyQuotes.length) {
      toast.error(t`Open Side chat first to attach files or reply.`);
      return false;
    }
    return startSideChat(question, rest[1]);
  };
  const openModels = () => {
    // A group's failed run belongs to one member; change that bot's model.
    const failedBotId = inGroup && composer.displayedRunError ? activeSnapshot?.run?.botId : null;
    if (active && !inGroup) {
      setPanel("settings");
      setModelFocusRequest(Date.now());
    } else if (failedBotId) {
      openChatSettings("bot", failedBotId);
      setModelFocusRequest(Date.now());
    } else openSettings("models");
  };
  const pointProps = point?.composerProps?.(point.state, point.active, active, inGroup);
  const showTemplateTask = Boolean(
    !point &&
      active?.fromTemplate &&
      !composer.sideThreadId &&
      !inGroup &&
      activeSnapshot &&
      !activeSnapshot.messages.some((message) => message.role === "user"),
  );
  const shownCreditsNotice = !point && !composer.sideThreadId && !diagnosing ? creditsNotice : null;
  const hasTopStrip = showTemplateTask || recordingSkill;
  const composerNode = (
    <Composer
      key={draftKey}
      draftKey={point ? "" : draftKey}
      groupMembers={inGroup ? (activeSnapshot?.members ?? activeGroup?.members ?? []) : undefined}
      {...pointProps}
      enterToSend={enterToSend}
      sendColors={sendColors}
      modelPicker={
        modelPicker && active && !inGroup && !point && !lockedModel ? (
          <ErrorBoundary
            fallback={
              <Button
                type="button"
                variant="link"
                disabled={recordingSkill}
                onClick={openModels}
                className="h-auto p-0 text-label text-muted-foreground"
              >
                {t`Change model`}
              </Button>
            }
          >
            <Suspense fallback={null}>
              <ComposerModelPicker
                bot={active}
                disabled={recordingSkill}
                lastReplyAt={lastAssistantReplyAt(activeSnapshot)}
                {...modelPicker}
                onConnect={() => openSettings("models")}
                onConnectProvider={(provider) => openSettings("models", null, provider)}
                onSaved={onBotSaved}
              />
            </Suspense>
          </ErrorBoundary>
        ) : undefined
      }
      activeName={inGroup ? (activeGroup?.name ?? activeSnapshot?.groupName) : active?.name}
      running={running}
      disabled={recordingSkill || pointProps?.disabled}
      pendingAttachments={composer.activePendingAttachments}
      attachmentNotice={composer.attachmentNotice}
      sendError={composer.sendError}
      imageConfirmation={composer.imageConfirmation}
      onDraftEdited={composer.clearImageConfirmation}
      onOpenModels={openModels}
      onOpenConnections={() => openSettings("models")}
      onOpenBilling={() => openSettings("billing")}
      runError={composer.displayedRunError}
      runErrorId={composer.displayedRunErrorId}
      runFailedAt={activeSnapshot?.run?.completedAt}
      modelSignIn={modelSignIn}
      modelFallback={modelFallback}
      onSwitchModel={openComposerModelPicker}
      creditsNotice={shownCreditsNotice}
      onRunErrorPresented={composer.handleRunErrorPresented}
      onDismissError={composer.dismissComposerError}
      onRetryRun={composer.retryRun}
      sending={composer.sending || composer.stopping || waitingForReply}
      stopping={composer.stopping}
      fileInputRef={composer.fileInputRef}
      onAttachmentPick={composer.onAttachmentPick}
      onRemoveAttachment={composer.removeAttachment}
      onSend={sendMessage}
      onStop={composer.stopRun}
      onDismissPanel={onDismissPanel}
      phoneCallsEnabled={phoneCallsEnabled}
      voiceCall={point ? undefined : voiceCall}
      dictationTranscribe={dictationTranscribe}
      artifactTarget={artifactTarget}
      replyTarget={replyTarget}
      replyQuotes={composer.replyQuotes}
      quoteActions={{
        authorOf,
        remove: composer.removeQuote,
        comment: composer.setQuoteComment,
      }}
      replyTargetName={replyTargetName}
      onClearReply={composer.clearReply}
      mentionTargets={mentionTargets}
      agentSkills={agentSkills}
      onMentionOpen={onMentionOpen}
      onSlashOpen={onSlashOpen}
      hiddenSlashActions={
        point ? POINT_HIDDEN_SLASH_ACTIONS : !startSideChat ? GROUP_HIDDEN_SLASH_ACTIONS : undefined
      }
      onSlashAction={(action) => {
        if (action === "diagnose") {
          setDiagnosing(true);
          return;
        }
        if (action === "side-chat") {
          void startSideChat?.("");
          return;
        }
        if (action === "chat-settings") {
          setPanel(inGroup ? "group-settings" : "settings");
          return;
        }
        if (action === "settings-general") {
          openSettings("general");
          return;
        }
        if (action === "settings-usage") {
          openSettings("usage");
        }
      }}
    />
  );
  return (
    // Let messages continue behind the composer's rounded top corners when nothing sits above it.
    <div
      className={
        point
          ? "relative"
          : `pointer-events-none relative z-30 ${hasTopStrip ? "" : "-mt-7 has-[[data-reply-slot]:not(:empty)]:mt-0"}`
      }
    >
      <div data-reply-slot="" className="pointer-events-auto bg-background pt-2 empty:hidden">
        <ChatHistoryNotice failure={historyFailure} />
        {!diagnosing &&
        !shownCreditsNotice &&
        !modelSignIn?.expiring &&
        !composer.displayedRunError &&
        !composer.sendError
          ? above
          : null}
      </div>
      {showTemplateTask && active ? (
        <FirstTemplateTask botId={active.id} draftKey={draftKey} focusComposer={focusComposer} />
      ) : null}
      {diagnosing && (
        <DiagnoseReply
          target={{
            ...(inGroup
              ? { groupId }
              : { botId: active?.id, sideThreadId: composer.sideThreadId ?? undefined }),
            expectedThreadId: composer.sideThreadId ?? activeSnapshot?.threadId,
            messageId: replyTarget?.id,
          }}
          onClose={() => setDiagnosing(false)}
        />
      )}
      {recordingSkill ? (
        <div className="pointer-events-auto bg-background px-6 pb-2 text-center text-body-sm text-destructive">
          <Trans>Teaching in progress. Stop teaching before sending a new message.</Trans>
        </div>
      ) : null}
      {composerNode}
    </div>
  );
});

function FirstTemplateTask({
  botId,
  draftKey,
  focusComposer,
}: {
  botId: string;
  draftKey: string;
  focusComposer: () => void;
}) {
  const queries = useSpaceQueries();
  const catalog = useQuery({ ...queries.bots.templates.queryOptions(), staleTime: 60_000 });
  const firstTask = catalog.data?.find((item) => item.botId === botId)?.firstTasks?.[0];
  if (!firstTask) return null;
  return (
    <div className="mb-1 flex justify-center">
      <Button
        className="pointer-events-auto"
        variant="outline"
        size="sm"
        onClick={() => {
          appendComposerDraftText(draftKey, firstTask);
          focusComposer();
        }}
      >
        {firstTask}
      </Button>
    </div>
  );
}
