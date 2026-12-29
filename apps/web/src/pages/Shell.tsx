import type { Bot, Me } from "@rakazo/contracts";
import { shownBotThreadId } from "@rakazo/core";
import { bestEffort } from "@rakazo/logging/best-effort";
import { useIsMobile } from "@rakazo/ui-web/hooks/use-mobile";
import { useQuery } from "@tanstack/react-query";
import { Suspense, useCallback, useLayoutEffect, useRef, useState } from "react";
import { useParams } from "react-router-dom";
import { LazyCallCard } from "../components/call/LazyCallCard";
import { LazyIncomingCall } from "../components/call/LazyIncomingCall";
import { ComputerUpdateProgress } from "../components/computers/ComputerUpdateProgress";
import { PageLoading } from "../components/PageLoading";
import { PageViewHost } from "../components/pages/PageViewHost";
import { authClient } from "../lib/auth/auth";
import { chatWorkingState } from "../lib/chat/chat-activity-label";
import { toolActivityPreference } from "../lib/chat/tool-activity-preference";
import { composerEnterToSendPreference } from "../lib/composer/composer-enter-to-send-pref";
import { PagesProvider, usePagesForChat } from "../lib/pages/pages";
import { desktopBridge } from "../lib/platform/desktop";
import { useDesktopMacApps } from "../lib/platform/desktop-mac-apps";
import { lazyComponent, usePreloadRecoveryState } from "../lib/platform/preload-recovery";
import { botsSidebarDensityPreference } from "../lib/preferences/bots-sidebar-density-pref";
import { chatPreferencesQuery, useChatPreferences } from "../lib/preferences/chat-preferences";
import { queryClient, spaceQueries } from "../lib/query/query";
import type { RpcClient } from "../lib/query/rpc";
import { createSpaceRpc, rpcForSpace, selectedSpaceId } from "../lib/query/rpc";
import { SpaceRpcProvider } from "../lib/query/space-rpc";
import { InboundOriginProvider } from "../lib/routines/inbound-url";
import { useSpaceEpoch } from "../lib/spaces/space-epoch";
import { useRailSpaceSwitch } from "./shell/app-rail";
import type { CreateBotDialogInput } from "./shell/bots/create-bot-dialog";
import { createBotInSpace } from "./shell/bots/create-bot-in-space";
import { NewBotPrompt, showNewBotPromptFor } from "./shell/bots/new-bot-prompt";
import { useTeaching } from "./shell/bots/use-teaching";
import { ChatColumn } from "./shell/chat/chat-column";
import { useChatMenu } from "./shell/chat/chat-context-menu";
import { ChatHeader } from "./shell/chat/chat-header";
import { ChatReplySlot } from "./shell/chat/chat-reply-slot";
import { HelperDetailsContext, useHelperDetails } from "./shell/chat/helper-details";
import { Transcript } from "./shell/chat/transcript";
import { useChatRead } from "./shell/chat/use-chat-read";
import { useMessageActions } from "./shell/chat/use-message-actions";
import { useMessageJump } from "./shell/chat/use-message-jump";
import { useReadAloud } from "./shell/chat/use-read-aloud";
import { useThreadState } from "./shell/chat/use-thread-state";
import { useThreadSync } from "./shell/chat/use-thread-sync";
import { useTranscriptView } from "./shell/chat/use-transcript-view";
import { ChatComposerArea } from "./shell/composer/chat-composer-area";
import { useComposerActions } from "./shell/composer/use-composer-actions";
import { useComposerMentions } from "./shell/composer/use-composer-mentions";
import { useComposerModelShortcuts } from "./shell/composer/use-composer-model-shortcuts";
import { ShellComputerPanel } from "./shell/computers/shell-computer-panel";
import { useComputerControls, useComputerState } from "./shell/computers/use-computer";
import { useComputerChat, usePanelBehindComputer } from "./shell/computers/use-computer-chat";
import { LazyHostComputerPrompt } from "./shell/lazy-host-computer-prompt";
import { usePointAsk } from "./shell/point-ask/use-point-ask";
import { chatSettingsOpener } from "./shell/right-panel-state";
import { isApplePlatform } from "./shell/shell-shortcuts";
import { useSideChats } from "./shell/side-chat/use-side-chats";
import { ShellSidePanel } from "./shell/side-panel";
import { PutAwayChats } from "./shell/sidebar/put-away-chats";
import { ShellSidebar } from "./shell/sidebar/shell-sidebar";
import { BotsSidebarLayout } from "./shell/sidebar/sidebar-layout";
import { SidebarRoster } from "./shell/sidebar/sidebar-roster";
import { useRosterSnooze } from "./shell/sidebar/use-chat-snooze";
import { useMobileSidebar } from "./shell/sidebar/use-mobile-sidebar";
import { useSidebarExpansion } from "./shell/sidebar/use-sidebar-expansion";
import { useInboxNavigation } from "./shell/sidebar/use-sidebar-scroll";
import { useSidebarSearch } from "./shell/sidebar/use-sidebar-search";
import { useSidebarView } from "./shell/sidebar/use-sidebar-view";
import {
  useRosterDrop,
  useSpaceBootstrap,
  useSpaceRoster,
  useSpaceRosterSeed,
} from "./shell/sidebar/use-space-roster";
import { TimezonePrompt, withSavedTimezone } from "./shell/timezone-prompt";
import { useActiveChat } from "./shell/use-active-chat";
import { useBotCall } from "./shell/use-bot-call";
import { useBrowserNotifications } from "./shell/use-browser-notifications";
import { useOnboardingGuide } from "./shell/use-onboarding-guide";
import { usePaletteActions } from "./shell/use-palette-actions";
import { useReportedUiLocale } from "./shell/use-reported-ui-locale";
import { useRightPanel, useRightPanelRestore } from "./shell/use-right-panel";
import { useRoutineEditor } from "./shell/use-routine-editor";
import { useRoutineList } from "./shell/use-routine-list";
import { hasOpenShellDialog, KeyboardShortcuts, useShellDialogs } from "./shell/use-shell-dialogs";
import { chatAlertRoute, useShellNavigation } from "./shell/use-shell-navigation";
import { useShellReadyMarks } from "./shell/use-shell-ready-marks";
import { useShellSettings } from "./shell/use-shell-settings";
import { useShellShortcutActions } from "./shell/use-shell-shortcut-actions";
import { useShellStatus } from "./shell/use-shell-status";
import { useSpaceActions } from "./shell/use-space-actions";
import { useOpenSpaceChat } from "./shell/use-space-switch";

const ShellDialogs = lazyComponent(() =>
  import("./shell/shell-dialogs").then((module) => module.ShellDialogs),
);
const AppOverlays = lazyComponent(() =>
  import("./shell/shell-overlays").then((module) => module.AppOverlays),
);
const SettingsOverlays = lazyComponent(() =>
  import("./shell/shell-overlays").then((module) => module.SettingsOverlays),
);
const ComputerOverlay = lazyComponent(() =>
  import("./shell/shell-overlays").then((module) => module.ComputerOverlay),
);

export function ShellPage() {
  const spaceEpoch = useSpaceEpoch();
  const inbox = useInboxNavigation();
  return <SpaceShell key={spaceEpoch} inbox={inbox} />;
}
function SpaceShell({ inbox }: { inbox: ReturnType<typeof useInboxNavigation> }) {
  const { botId, groupId } = useParams();
  const [shellSpaceId] = useState(selectedSpaceId);
  const [landingRpc] = useState(() => createSpaceRpc(shellSpaceId));
  const session = authClient.useSession();
  const userId = session.data?.user.id;
  // Held from the first render, so Cmd/Ctrl+N works before the sidebar has data.
  const [createMenuOpen, setCreateMenuOpen] = useState(false);
  const { seed, startChat } = useSpaceRosterSeed(userId ?? null, shellSpaceId, botId, groupId);
  const {
    navigate,
    navigationRevision,
    overlayRevision,
    alive,
    searchParams,
    setSearchParams,
    searchParamsRef,
    redirectKeepingOverlay,
    overlay,
    setOverlay,
  } = useShellNavigation();
  const roster = useSpaceRoster({ rpc: landingRpc, seed, navigate, redirectKeepingOverlay });
  const { groups, bots, botsRef, spaces, initialBotsLoaded, bootstrapMe, refreshBots } = roster;
  const { setBots, setBootstrapMe } = roster;
  // Resuming a paused default must not redirect actions away from the visible chat.
  const openSpaceId = shellSpaceId ?? bootstrapMe?.spaceId ?? null;
  const rpc = openSpaceId ? rpcForSpace(openSpaceId) : landingRpc;
  const queries = spaceQueries(userId ?? null, openSpaceId);
  const { snoozeNow, snooze } = useRosterSnooze(rpc, roster);
  const { collapsedSidebarSections, toggleSidebarSection } = useSidebarExpansion(userId);
  const { data: me } = useQuery({
    ...chatPreferencesQuery(queries, userId),
    placeholderData: bootstrapMe && bootstrapMe.userId === userId ? bootstrapMe : undefined,
  });
  function updateComputerChoice(next: Me) {
    setBootstrapMe(next);
    queryClient.setQueryData(queries.me.queryOptions().queryKey, next);
  }
  const chatPreferences = useChatPreferences(me?.chatPreferences);
  const enterToSend = composerEnterToSendPreference.use();
  const showToolActivity = toolActivityPreference.use();
  const thread = useThreadState(chatPreferences.streamReplies);
  const { snapshot } = thread;
  const botsSidebarDensity = botsSidebarDensityPreference.use();
  const rightPanel = useRightPanel({ searchParams, setSearchParams });
  const { panel, modelFocusRequest, setModelFocusRequest } = rightPanel;
  const [peerConversation, setPeerConversation] = usePreloadRecoveryState<{
    peerBotId: string;
    peerBotName: string;
  } | null>("peerConversation", null);
  const {
    agentSkills,
    refreshAgentSkills,
    messagingEnabled: messagingSurfaceEnabled,
    routineMessaging,
    voiceStatus,
    realtimeVoice,
    retryAccountVoice,
  } = useShellStatus(queries, Boolean(session.data?.user));
  const { mobileSidebarOpen, setMobileSidebarOpen, swipeHandlers } = useMobileSidebar();
  const search = useSidebarSearch({ rpc, navigate, setMobileSidebarOpen });
  const isMobileSidebar = useIsMobile();
  const pages = usePagesForChat();
  const openSpaceChatRef = useRef<(spaceId: string, path: string) => void>(() => {});
  const sidebar = useSidebarView({
    filter: inbox.filter,
    roster,
    setFilter: inbox.setFilter,
    userId,
    isMobile: isMobileSidebar,
    bootstrapMe,
    spaces,
    bots,
    groups,
    botSections: roster.botSections,
    searchQuery: search.query,
    now: snoozeNow,
    openSpaceChat: openSpaceChatRef,
  });
  const { inGroup, routeChat, active, activeGroup, activeBotId, activeGroupId, userBubble } =
    useActiveChat({ botId, groupId, startChat, bots, groups, now: snoozeNow, openSpaceId });
  const { call, onCallBack, voiceCall, voice } = useBotCall({
    bot: inGroup ? undefined : active,
    phoneCallsEnabled: Boolean(bootstrapMe?.phoneCallsEnabled),
    voiceStatus,
    realtimeVoice,
    retryAccountVoice,
    openVoiceSettings: () => openAppliedVoiceSettings(),
    spaceId: openSpaceId,
  });
  const selectBot = useCallback(
    (id: string) => {
      setMobileSidebarOpen(false);
      navigate(`/app/${id}`);
    },
    [navigate, setMobileSidebarOpen],
  );
  const computerState = useComputerState({ rpc, panel, activeId: active?.id, activeBotId });
  const { computerOpen, commitComputer } = computerState;
  const { topPanel, setPanel } = usePanelBehindComputer(rightPanel, computerState);
  useReportedUiLocale(rpc, bootstrapMe?.locale);
  const dialogs = useShellDialogs();
  const rosterSignals = useSpaceBootstrap({
    roster,
    thread,
    commitComputer,
    userId,
    shellSpaceId,
    seed,
    startChat,
    botId,
    groupId,
    chat: groupId ? { groupId } : active ? { botId: active.id } : undefined,
    navigate,
    redirectKeepingOverlay,
    openSpaceChat: openSpaceChatRef,
  });
  const { notifyBrowserForEvent, flushPendingBrowserNotifications } = useBrowserNotifications(
    bots,
    botsRef,
    {
      rpc: landingRpc,
      activeBotId,
      activeGroupId,
      notificationSounds: me?.chatPreferences?.notificationSounds,
      openChat: (chat) => {
        setMobileSidebarOpen(false);
        if (chat.spaceId && chat.spaceId !== shellSpaceId)
          openSpaceChatRef.current(chat.spaceId, chatAlertRoute(chat));
        else navigate(chatAlertRoute(chat));
      },
      meId: userId,
      groupsRef: roster.groupsRef,
      roster: rosterSignals,
    },
  );
  useDesktopMacApps(rpc, shellSpaceId, inGroup ? undefined : active?.id);
  const point = { bots, activeBotId: active?.id, navigate, me: bootstrapMe, busy: Boolean(call) };
  const pointAsk = usePointAsk(point);
  const view = useTranscriptView({
    queries,
    snapshot,
    inGroup,
    groupId,
    active,
    activeGroup,
    bots,
    archivedBots: roster.archivedBots,
    meId: userId,
  });
  const read = useChatRead({
    snapshot: searchParams.get("m") ? null : snapshot,
    rpc,
    active,
    groupId,
    activeGroup,
    setBots,
    setGroups: roster.setGroups,
    snoozeNow,
    hidden: !!view.back || (pointAsk !== null && pointAsk.state.phase !== "panel"),
  });
  const {
    refreshThread,
    refreshGroupThread,
    refreshThreadRef,
    refreshGroupThreadRef,
    refreshActiveThread,
    paging,
    terminalRunReceipts,
  } = useThreadSync({
    rpc,
    queries,
    thread,
    computerState,
    seed,
    active,
    inGroup,
    groupId,
    activeGroup,
    activeBotId,
    activeGroupId,
    botsRef,
    searchParamsRef,
    refreshBots,
    notifyBrowserForEvent,
  });
  const {
    editorProps: routineEditorProps,
    deleteDialogProps: deleteRoutineDialogProps,
    editingRoutine,
    restoreRoutine,
    editRoutine,
    startRoutine,
    runFromList,
    resetRoutineTarget,
    leaveRoutine,
    addSkillRoutine,
  } = useRoutineEditor({
    rpc,
    active,
    activeBotId,
    timezone: bootstrapMe?.timezone,
    inboundOrigin: bootstrapMe?.inboundOrigin,
    setBots,
    refreshThread,
    openGroup: (id) => navigate(`/app/g/${id}`),
    setPanel,
    ...routineMessaging,
    selfHosted:
      (bootstrapMe?.serverAdminSetup !== undefined && bootstrapMe?.isMachineOwner === true) ||
      bootstrapMe?.computerHost === "this-mac",
    onConnectApps: () => setOverlay({ kind: "integrations" }),
  });
  // Until this visit's read lands, a bot shows the skills it had last time.
  const activeTaughtSkills = !active
    ? []
    : thread.taughtSkillsBotId === active.id
      ? thread.taughtSkills
      : (queryClient.getQueryData(queries.skills.list.queryKey({ input: { botId: active.id } })) ??
        []);
  const recordingSkill = activeTaughtSkills.find((skill) => skill.status === "recording") ?? null;
  const modelShortcuts = useComposerModelShortcuts({
    botId: inGroup ? undefined : active?.id,
    enabled: chatPreferences.composerModelPicker && !recordingSkill,
  });
  const {
    chatPanelOpen,
    toggleChatPanel,
    focusComposer,
    registerQuoteShortcut,
    shortcutsOpen,
    setShortcutsOpen,
    findOpen,
    closeFind,
    findInputRef,
  } = useShellShortcutActions({
    botId,
    groupId,
    active,
    activeGroup,
    bots,
    botSections: roster.botSections,
    snoozeNow,
    navigate,
    selectBot,
    setCommandPaletteOpen: dialogs.setCommandPaletteOpen,
    setCreateMenuOpen,
    setOverlay,
    panel: topPanel,
    setPanel,
    panelOverlays: rightPanel.panelOverlays,
    computerOpen,
    isMobileSidebar,
    mobileSidebarOpen,
    setMobileSidebarOpen,
    sidebarCollapsed: sidebar.collapsed,
    setSidebarCollapsed: sidebar.setCollapsedPref,
    openSidebarSearch: () => search.setSearchOpen(true),
    modelShortcuts,
    refreshThread,
  });
  const {
    settingsSpaceId,
    settingsSpace,
    openSettings,
    openSpaceSettings,
    openApprovalSettings,
    openAppliedVoiceSettings,
    openImportSetup,
    openAgentImport,
  } = useShellSettings({
    spaceOverrides: () => queryClient.fetchQuery(queries.spaceSettings.overrides.queryOptions()),
    overlay,
    setOverlay,
    searchParams,
    setSearchParams,
    spaces,
    currentSpaceId: selectedSpaceId() ?? bootstrapMe?.spaceId ?? null,
    rosterRefreshed: roster.rosterRefreshed,
    refreshActiveThread,
  });
  const openSpaceChat = useOpenSpaceChat({
    bootstrapSpaceId: bootstrapMe?.spaceId,
    userId,
    navigate,
    navigationRevision,
    overlayRevision,
    closeMobileSidebar: () => setMobileSidebarOpen(false),
    beginSpaceSwitch: roster.beginSpaceSwitch,
  });
  useLayoutEffect(() => {
    openSpaceChatRef.current = openSpaceChat;
  }, [openSpaceChat]);
  useRailSpaceSwitch(openSpaceChat);
  const { activeSnapshot, transcript, composerRunning } = view;
  const sideChats = useSideChats(rpc, userId, view, setPanel);
  const { composerMentionTargets, footerLogos, setFooterLogos } = useComposerMentions({
    activeBot: active ?? undefined,
    spaceId: openSpaceId,
    userId,
    rpc,
    queries,
    bots,
    groups,
    groupId,
    integrationsOpen: overlay?.kind === "integrations",
    initialBotsLoaded,
  });
  const showNewBotPrompt = showNewBotPromptFor(roster, Boolean(activeGroup || routeChat?.groupId));
  const shellReady =
    initialBotsLoaded &&
    (inGroup
      ? Boolean(activeGroup && activeSnapshot)
      : bots.length === 0 || Boolean(active && activeSnapshot));
  useShellReadyMarks({
    botsLoaded: initialBotsLoaded,
    active,
    snapshotBotId: snapshot?.botId,
    ready: shellReady,
  });
  const { scrollRequest, clearScrollRequest, jumpToReplyMessage } = useMessageJump({
    exitChain: view.back,
    rpc,
    queries,
    thread,
    commitComputer,
    transcript,
    active,
    inGroup,
    groupId,
    activeBotId,
    activeGroupId,
    searchParams,
    setSearchParams,
    setPanel,
    setPanelState: rightPanel.setPanelState,
    editRoutine,
    resetRoutineTarget,
  });
  const helper = useHelperDetails(activeSnapshot?.messages, topPanel, setPanel, jumpToReplyMessage);
  const computerControls = useComputerControls({
    rpc,
    state: computerState,
    panel,
    active,
    bots,
    botsRef,
    activeBotId,
    activeGroupId,
    runStatus: snapshot?.run?.status,
    sandboxProvider: bootstrapMe?.sandboxProvider,
    teamComputerConfigured:
      me?.teamComputerConfigured === true &&
      me.userId === userId &&
      me.spaceId === bootstrapMe?.spaceId &&
      me.spaceId === (selectedSpaceId() ?? bootstrapMe?.spaceId),
    refreshThread,
    refreshGroupThread: (id) => refreshGroupThreadRef.current(id),
    onUpgrade: () => openSettings("billing"),
    onSendError: (message) => composer.setSendError(message),
  });
  const { overlayProps } = computerControls;
  const computerChat = useComputerChat(
    overlayProps?.bot,
    inGroup ? undefined : active,
    !isMobileSidebar,
    Boolean(recordingSkill),
  );
  const composerOptions = {
    ...view.chainComposer,
    rpc,
    queries,
    spaceId: openSpaceId,
    pageSession: pages.session,
    activeId: active?.id,
    inGroup,
    groupId,
    activeBotId,
    activeGroupId,
    botsRef,
    bootstrapMe,
    pointAsk,
    activeSnapshot,
    navigate,
    refreshBots,
    refreshThreadRef,
    refreshGroupThreadRef,
    updateSnapshot: thread.updateSnapshot,
    terminalRunReceipts,
    computerRef: computerState.computerRef,
    commitComputer,
    clearReadBoundary: read.clearReadBoundary,
    flushPendingBrowserNotifications,
  };
  const composer = useComposerActions(composerOptions);
  const { speakingMessageId, speakMessage, callHoldsSpeaker } = useReadAloud({
    active,
    snapshot,
    callBotId: call?.botId,
    activeBotId,
    sentRunIds: composer.sentRunIds,
    pendingSendBotId: composer.pendingSendBotId,
    openVoiceSettings: () => openSettings("voice"),
    voice,
  });
  const routineList = useRoutineList({
    rpc,
    queries,
    thread,
    active,
    inGroup,
    activeBotId,
    refreshThread,
    startRoutine,
    runFromList,
    stopRun: composer.stopRun,
    setSendError: composer.setSendError,
  });
  const spaceId = bootstrapMe?.spaceId;
  const openChatSettings = chatSettingsOpener(userId, spaceId, rightPanel, openSpaceChat, navigate);
  useRightPanelRestore({
    rightPanel,
    userId,
    spaceId: bootstrapMe?.spaceId,
    inGroup,
    panelTarget: inGroup ? activeGroup?.id : active?.id,
    activeId: active?.id,
    routines: thread.routines,
    routinesBotId: thread.routinesBotId,
    searchParams,
    editingRoutineId: editingRoutine?.id,
    restoreRoutine,
    leaveRoutine,
  });
  const rosterDrop = useRosterDrop({
    rpc,
    bots,
    spaces,
    openSpaceId: bootstrapMe?.spaceId,
    reorderRosterBot: roster.reorderRosterBot,
    refreshBots,
    refreshGroupThread: (id) => refreshGroupThreadRef.current(id),
    activeGroupId,
    setSendError: composer.setSendError,
  });
  const openBot = useCallback((id: string) => navigate(`/app/${id}`), [navigate]);
  const { replyToMessage, quoteMessage, markMessageUnread } = useMessageActions({
    activeId: active?.id,
    groupId,
    replyToMessage: composer.replyToMessage,
    addQuote: composer.addQuote,
    focusComposer,
    quoteBlocked: computerChat.covered || mobileSidebarOpen || Boolean(isMobileSidebar && panel),
    markBotUnread: read.markBotUnread,
    markGroupUnreadFrom: read.markGroupUnreadFrom,
  });
  const { teachBusy, stopTeaching, refreshActiveTeaching } = useTeaching({
    activeId: active?.id,
    rpc,
    queries,
    thread,
    activeBotId,
    refreshThreadRef,
    closeComputer: computerControls.closeComputer,
  });
  const paletteActions = usePaletteActions({
    me: bootstrapMe,
    messagingEnabled: messagingSurfaceEnabled,
    onNewBot: () => dialogs.setCreateBotOpen(true),
    onNewGroup: () => setPanel("create-group"),
    onNewSection: () => dialogs.setNewSectionTarget({ kind: "empty" }),
    onNewSpace: () => dialogs.setNewSpaceOpen(true),
    onShortcuts: () => setShortcutsOpen(true),
    setOverlay,
    openSettings,
  });
  const { renameSpace, removeSpace, leftSpace } = useSpaceActions({
    alive,
    setSpaces: roster.setSpaces,
    refreshBots,
    bootstrapMe,
    closePanel: () => setPanel(null),
  });
  function openCreatedBot(bot: Bot) {
    roster.addCreatedBot(bot);
    navigate(`/app/${bot.id}`);
    setPanel(null);
  }
  function openAndRefreshBot(bot: Bot) {
    openCreatedBot(bot);
    void bestEffort("refresh bots after opening one", refreshBots());
  }
  const createBot = (input: CreateBotDialogInput, client: RpcClient) =>
    createBotInSpace(input, client, {
      navigationRevision,
      openSpaceChat,
      openCreatedBot,
      refreshBots,
      startFocusPrompt: composer.startFocusPrompt,
      closeDialog: () => dialogs.setCreateBotOpen(false),
    });
  const chatMenu = useChatMenu({
    bots,
    groups,
    spaces,
    rpc,
    sections: roster.botSections,
    spaceId: bootstrapMe?.spaceId,
    setSpaces: roster.setSpaces,
    refreshBots,
    read,
    snooze,
    dialogs,
    openChatSettings,
    openSpaceChat,
  });
  const guidePanel = { setPanel, setModelFocusRequest };
  const guide = useOnboardingGuide({
    botId,
    target: (!inGroup && active ? active : bots[0])?.id,
    me: me ?? bootstrapMe,
    queries,
    userId,
    snapshot: activeSnapshot,
    ready: shellReady && !inGroup && botId === active?.id,
    routing: { navigate, overlay, setOverlay, rightPanel: guidePanel, dialogs },
    shell: { isMobileSidebar, mobileSidebarOpen, messagingSurfaceEnabled, active, bots },
    computerOpen,
    running: composerRunning,
  });
  if (!initialBotsLoaded && !roster.initialLoadFailed) return <PageLoading />;
  const composerProps: React.ComponentProps<typeof ChatComposerArea> = {
    focusComposer,
    startSideChat: sideChats.start,
    chainTargetPending: view.chainComposer.chainTargetPending,
    historyFailure: view.back ? view.chainFailure : sideChats.failure,
    composer,
    inGroup,
    groupId,
    active,
    activeGroup,
    activeSnapshot,
    meId: userId,
    memberName: view.resolveMemberName,
    recordingSkill: Boolean(recordingSkill),
    running: composerRunning,
    enterToSend,
    sendColors: userBubble,
    modelPicker: chatPreferences.composerModelPicker ? modelShortcuts.pickerProps : null,
    onBotSaved: (updated) =>
      setBots((current) => current.map((bot) => (bot.id === updated.id ? updated : bot))),
    phoneCallsEnabled: bootstrapMe?.phoneCallsEnabled === true,
    voiceCall,
    dictationTranscribe: voiceStatus ? Boolean(voiceStatus.transcribe) : undefined,
    artifactTarget: view.artifactTarget,
    mentionTargets: composerMentionTargets,
    agentSkills,
    onSlashOpen: refreshAgentSkills,
    openSettings,
    openChatSettings,
    setPanel,
    onDismissPanel: () => rightPanel.dismissPanel(computerOpen, Boolean(helper.panel)),
    setModelFocusRequest,
  };
  const narrowComputerChat = computerChat.overlayProps.hiddenForChat;
  const chatCovered =
    computerChat.covered ||
    (rightPanel.panelCoversChat && !computerChat.beside && !narrowComputerChat);
  const headerActivityLabel =
    !inGroup && view.transcriptProps.running
      ? chatWorkingState(
          activeSnapshot?.messages ?? [],
          showToolActivity,
          view.transcriptProps.workingRoutine,
        ).workingLabel
      : undefined;
  const offersPaused = Boolean(chatCovered || searchParams.get("m") || call);
  const transcriptProps: React.ComponentProps<typeof Transcript> = {
    floatingHeader: !pointAsk,
    sideChats: sideChats.receipts,
    meId: userId,
    scrollRef: thread.messageScroll,
    besideComputer: computerChat.beside,
    scrollRequest,
    onScrollRequestHandled: clearScrollRequest,
    ...view.transcriptProps,
    ...composer.transcriptProps,
    markedUnreadMessageId: read.markedUnreadMessageId,
    showToolActivity,
    unreadAfterSeq: read.unreadAfterSeq,
    ...paging,
    ...view.chainPaging,
    userBubble,
    onCallBack,
    onOpenBot: openBot,
    onReply: replyToMessage,
    onMarkUnread: markMessageUnread,
    onQuote: quoteMessage,
    onQuoteShortcutChange: registerQuoteShortcut,
    onJumpToMessage: jumpToReplyMessage,
    onOpenPeerMessages: setPeerConversation,
    onRefresh: refreshActiveThread,
    onBotChanged: refreshBots,
    onAddRoutine: addSkillRoutine,
    voiceReady: voice.speaks,
    speakingMessageId,
    callHoldsSpeaker,
    onSpeak: speakMessage,
    onOpenComputer: computerControls.onOpenComputer,
    onReleaseComputer: computerControls.onReleaseComputer,
    onOpenImportSetup: openImportSetup,
    onOpenAgentImport: openAgentImport,
    onOpenApprovalSettings: openApprovalSettings,
  };
  const shell = (
    <BotsSidebarLayout
      userId={userId}
      collapsed={sidebar.collapsed}
      onCollapsedChange={sidebar.setCollapsedPref}
      onPreviewCollapsedChange={sidebar.setCollapsed}
      computerOpen={computerOpen}
      data-testid="shell-root"
      data-ready={shellReady}
      className="relative flex h-full min-h-0 min-w-0 overflow-hidden bg-background text-foreground/90 [&[data-resizing-sidebar]_*[data-slot=sidebar-gap]]:transition-none [&[data-resizing-sidebar]_*[data-slot=sidebar-container]]:transition-none"
      {...swipeHandlers}
    >
      <ComputerUpdateProgress
        onCompleted={() => {
          if (active) void refreshThread(active.id);
        }}
      />
      {bootstrapMe !== undefined ? (
        <LazyHostComputerPrompt
          initialMe={me ?? bootstrapMe ?? undefined}
          onMeUpdated={(update) => {
            setBootstrapMe(update);
            queryClient.setQueryData<Me | null>(queries.me.queryOptions().queryKey, update);
          }}
        />
      ) : null}
      {userId && bootstrapMe ? (
        <TimezonePrompt
          key={userId}
          userId={userId}
          timezone={bootstrapMe.timezone}
          onSaved={(me, adopted) => setBootstrapMe((prev) => withSavedTimezone(prev, me, adopted))}
        />
      ) : null}
      <ShellSidebar
        openSpaceChat={openSpaceChat}
        scrollRef={inbox.scrollRef}
        isMobile={isMobileSidebar}
        mobileOpen={mobileSidebarOpen}
        setMobileOpen={setMobileSidebarOpen}
        density={botsSidebarDensity}
        collapsed={sidebar.collapsed}
        mini={sidebar.mini}
        setCollapsedPref={sidebar.setCollapsedPref}
        createMenuOpen={createMenuOpen}
        setCreateMenuOpen={setCreateMenuOpen}
        search={search}
        bots={bots}
        groups={groups}
        collapsedSidebarSections={collapsedSidebarSections}
        toggleSidebarSection={toggleSidebarSection}
        setPanel={setPanel}
        navigate={navigate}
        openNewSection={() => dialogs.setNewSectionTarget({ kind: "empty" })}
        setNewSpaceOpen={dialogs.setNewSpaceOpen}
        setCreateBotOpen={dialogs.setCreateBotOpen}
        canCreateSpace={bootstrapMe?.canCreateSpace !== false}
        chatMenu={chatMenu}
        pins={{ rpc, queries, enabled: Boolean(bootstrapMe?.spaceId), onOpenPage: pages.open }}
        roster={
          <SidebarRoster
            mini={sidebar.mini}
            searching={Boolean(search.query.trim())}
            inbox={sidebar.inbox}
            setFilter={inbox.setFilter}
            sidebarGroups={sidebar.sidebarGroups}
            collapsedSidebarSections={collapsedSidebarSections}
            bootstrapMe={bootstrapMe}
            botSections={roster.botSections}
            spaces={spaces}
            rosterDropKey={rosterDrop.rosterDropKey}
            setRosterDropKey={rosterDrop.setRosterDropKey}
            rosterDropAction={rosterDrop.rosterDropAction}
            applyRosterDrop={rosterDrop.applyRosterDrop}
            openSpaceChat={openSpaceChat}
            openSpaceSettings={openSpaceSettings}
            setRenameSectionTarget={dialogs.setRenameSectionTarget}
            setDeleteSectionTarget={dialogs.setDeleteSectionTarget}
            toggleSidebarSection={toggleSidebarSection}
            inGroup={inGroup}
            active={active}
            activeGroup={activeGroup}
            botsSidebarDensity={botsSidebarDensity}
            dismissedRunErrorIds={composer.dismissedRunErrorIds}
            displayedRunError={composer.displayedRunError}
            draggedBotId={rosterDrop.draggedBotId}
            setDraggedBotId={rosterDrop.setDraggedBotId}
            chatMenu={chatMenu}
            reorderRosterBot={roster.reorderRosterBot}
            activeSnapshot={activeSnapshot}
          />
        }
        archived={
          <PutAwayChats
            offerTemplates={initialBotsLoaded && bots.length <= 1 && !sidebar.mini}
            openTemplates={() => setOverlay({ kind: "templates" })}
            snoozed={{ snoozed: sidebar.snoozed, now: snoozeNow, snooze, openSpaceChat }}
            archived={{ ...roster, ...dialogs, rpc, refreshBots }}
            showSpaceSearch={search.showSpaceSearch}
          />
        }
        footerLogos={footerLogos}
        user={session.data?.user}
        changelog={{ me: bootstrapMe, rpc, onMeUpdated: setBootstrapMe }}
        billingEnabled={bootstrapMe?.billingEnabled}
        navLinks={desktopBridge() ? [] : (bootstrapMe?.navLinks ?? [])}
        openSettings={openSettings}
        openIntegrations={() => setOverlay({ kind: "integrations" })}
        onRestartGuide={guide.restart}
        openSkills={() => setOverlay({ kind: "skills" })}
        openTemplates={() => setOverlay({ kind: "templates" })}
        openAgentImport={() => setOverlay({ kind: "import" })}
      />
      <ChatColumn
        pinTarget={groupId ? { groupId } : active ? { botId: active.id } : undefined}
        cartThreadId={view.shownThreadId}
        onJumpToMessage={jumpToReplyMessage}
        drawerOpen={mobileSidebarOpen}
        covered={chatCovered}
        besideComputer={computerChat.beside}
        computerChatActive={narrowComputerChat}
        findOpen={findOpen}
        findInputRef={findInputRef}
        onCloseFind={closeFind}
        pointAsk={composer.pointAsk}
        header={
          <ChatHeader
            meetingsEnabled={bootstrapMe?.meetingsEnabled}
            onTemplateUpdate={(templateId) => setOverlay({ kind: "templates", templateId })}
            onBack={view.back}
            onShowComputer={computerChat.onShowComputer}
            inGroup={inGroup}
            active={active}
            activeGroup={activeGroup}
            activeSnapshot={activeSnapshot}
            running={view.transcriptProps.running}
            activityLabel={headerActivityLabel}
            panelOpen={!narrowComputerChat && chatPanelOpen}
            onOpenNavigation={() => setMobileSidebarOpen(true)}
            onTogglePanel={toggleChatPanel}
          />
        }
        composer={
          <ChatComposerArea
            {...composerProps}
            above={<ChatReplySlot {...composerProps} guide={guide.offer} paused={offersPaused} />}
          />
        }
      >
        {showNewBotPrompt ? (
          <NewBotPrompt onCreate={() => dialogs.setCreateBotOpen(true)} />
        ) : (
          <HelperDetailsContext value={pointAsk ? null : helper.context}>
            <Transcript key={activeSnapshot?.threadId} {...transcriptProps} />
          </HelperDetailsContext>
        )}
      </ChatColumn>
      <PageViewHost />
      <LazyCallCard onSettings={() => openSettings("voice")} />
      <LazyIncomingCall
        {...voice}
        bots={!pointAsk && bootstrapMe?.phoneCallsEnabled ? bots : []}
        onAnswered={(botId) => navigate(`/app/${botId}`)}
      />
      <ShellSidePanel
        helperPanel={helper.panel}
        sideChat={sideChats.panel({ composerOptions, composerProps, transcriptProps })}
        rpc={rpc}
        panel={narrowComputerChat ? null : panel}
        setPanel={setPanel}
        active={active}
        activeGroup={activeGroup}
        bots={bots}
        groups={groups}
        setBots={setBots}
        setGroups={roster.setGroups}
        navigate={navigate}
        refreshBots={refreshBots}
        refreshGroupThread={refreshGroupThread}
        discardChatAttachments={composer.discardThreadAttachments}
        onCoversChat={rightPanel.setPanelCoversChat}
        onOverlays={rightPanel.setPanelOverlays}
        computerOpen={computerOpen}
        computerPanel={
          <ShellComputerPanel
            active={active}
            me={me}
            bootstrapMe={bootstrapMe}
            panelProps={computerControls.panelProps}
            onMeUpdated={updateComputerChoice}
            setBootstrapMe={setBootstrapMe}
            holdComputerRecovery={computerControls.holdComputerRecovery}
            onOpenComputerSettings={() => openSettings("computer")}
          />
        }
        routineList={routineList}
        routineEditorProps={routineEditorProps}
        openBot={openBot}
        onConnectModelProvider={(provider) => openSettings("models", null, provider)}
        modelFocusRequest={modelFocusRequest}
        dialogs={dialogs}
      />
      {hasOpenShellDialog(dialogs, Boolean(deleteRoutineDialogProps.routine)) ? (
        <Suspense fallback={null}>
          <ShellDialogs
            dialogs={dialogs}
            rpc={rpc}
            bots={bots}
            activeId={active?.id}
            activeGroupId={activeGroup?.id}
            alive={alive}
            navigate={navigate}
            setPanel={setPanel}
            openAgentImport={openAgentImport}
            refreshBots={refreshBots}
            closeMobileSidebar={() => setMobileSidebarOpen(false)}
            createBot={createBot}
            me={bootstrapMe}
            spaces={spaces}
            discardChatAttachments={composer.discardThreadAttachments}
            clearOpenThread={thread.clearOpenThread}
            deleteRoutineDialogProps={deleteRoutineDialogProps}
            paletteActions={paletteActions}
          />
        </Suspense>
      ) : null}
      {overlay && overlay.kind !== "settings" ? (
        <Suspense fallback={null}>
          <AppOverlays
            overlay={overlay}
            setOverlay={setOverlay}
            activeBotId={active?.id}
            activeBot={active}
            activeGroupId={inGroup ? groupId : undefined}
            activeThreadId={shownBotThreadId(active?.id, activeSnapshot, active?.threadId)}
            stdioEnabled={bootstrapMe?.mcpStdioEnabled === true}
            messagingEnabled={messagingSurfaceEnabled}
            onConnectedAppsChange={setFooterLogos}
            onOpenBot={openAndRefreshBot}
          />
        </Suspense>
      ) : null}
      {overlay?.kind === "settings" || peerConversation ? (
        <Suspense fallback={null}>
          <SettingsOverlays
            rpc={rpc}
            queries={queries}
            overlay={overlay}
            setOverlay={setOverlay}
            settingsSpace={settingsSpace}
            showSettings={settingsSpaceId === null || Boolean(settingsSpace)}
            spaces={spaces}
            renameSpace={renameSpace}
            removeSpace={removeSpace}
            leftSpace={leftSpace}
            refreshSpaces={() => refreshBots()}
            alive={alive}
            user={session.data?.user}
            refetchSession={() => session.refetch({ query: { disableCookieCache: true } })}
            bootstrapMe={bootstrapMe}
            setBootstrapMe={setBootstrapMe}
            messagingEnabled={messagingSurfaceEnabled}
            peerConversation={peerConversation}
            setPeerConversation={setPeerConversation}
            active={active}
            peerBot={view.resolveBot}
            openNewSpace={(spaceId) => dialogs.setNewSpaceOpen({ spaceId })}
            onOpenBot={openAndRefreshBot}
          />
        </Suspense>
      ) : null}
      <KeyboardShortcuts
        open={shortcutsOpen}
        onOpenChange={setShortcutsOpen}
        host={{ desktop: Boolean(desktopBridge()), apple: isApplePlatform() }}
        dictation={Boolean(bootstrapMe?.phoneCallsEnabled)}
        modelPicker={chatPreferences.composerModelPicker}
      />
      {overlayProps ? (
        <Suspense fallback={null}>
          <ComputerOverlay
            {...overlayProps}
            {...computerChat.overlayProps}
            recordingSkill={recordingSkill}
            teachBusy={teachBusy}
            composerRunning={composerRunning}
            stopping={composer.stopping}
            sendError={composer.sendError}
            onStopTeaching={stopTeaching}
            onStopRun={() => void composer.stopRun()}
            onRefreshTeaching={refreshActiveTeaching}
          />
        </Suspense>
      ) : null}
    </BotsSidebarLayout>
  );
  return (
    <SpaceRpcProvider spaceId={openSpaceId}>
      <InboundOriginProvider value={bootstrapMe?.inboundOrigin}>
        <PagesProvider value={pages}>{guide.wrap(shell)}</PagesProvider>
      </InboundOriginProvider>
    </SpaceRpcProvider>
  );
}
