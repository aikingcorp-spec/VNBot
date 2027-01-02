import type {
  BotAvatarSet,
  CardAnswer,
  ComputerReleaseReason,
  LoginFieldInput,
  MessageReaction,
  PendingVideo,
  ThreadMessage,
} from "@rakazo/contracts";
import type { FoldedTranscript, UserMentionTarget } from "@rakazo/core";
import type { GroupAvatarMember } from "@rakazo/ui-web";
import type { RefObject } from "react";
import type { ArtifactTarget } from "../../../lib/pages/artifact-open";
import type { createSpaceRpc } from "../../../lib/query/rpc";
import type { ImportSetupTarget } from "../bots/import-setup-card";
export type TranscriptProps = {
  floatingHeader?: boolean;
  besideComputer?: boolean;
  scrollRef: RefObject<HTMLDivElement | null>;
  scrollRequest: { messageId: string; nonce: number } | null;
  onScrollRequestHandled: () => void;
  /** Changes when you send: the view moves to the end and follows the reply. */
  followRequest: number;
  artifactTarget: ArtifactTarget;
  transcript: FoldedTranscript<ThreadMessage>;
  meId?: string;
  showToolActivity: boolean;
  olderCursor: number | null;
  /** The seq read up to when this chat opened; null when nothing was unread. */
  unreadAfterSeq: number | null;
  loadingOlder: boolean;
  answerableAskIds: Set<string>;
  dismissableAskIds: Set<string>;
  running: boolean;
  /** The direct-chat bot shown with a larger mascot when the conversation has no messages yet. */
  emptyBot?: {
    id: string;
    name: string;
    color: string;
    avatarSet?: BotAvatarSet;
    status?: string;
  };
  workingBots: GroupAvatarMember[];
  workingRoutine?: string;
  pendingVideos?: readonly PendingVideo[];
  /** Your bubbles take the bot's color in its own chat. */
  userBubble?: { background: string; foreground: string };
  /** Calls the bot back from a missed call in the transcript. */
  onCallBack?: () => void;
  onLoadNewer?: () => Promise<void>;
  onShowLatest?: () => readonly ThreadMessage[] | undefined;
  onLoadOlder: () => void | Promise<void>;
  onOpenBot: (botId: string) => void;
  onAnswer: (
    message: ThreadMessage,
    text: CardAnswer["answer"],
    fields?: LoginFieldInput[],
    dismiss?: boolean,
    remember?: false,
    revoke?: true,
  ) => Promise<void>;
  onViewReplies?: (id: string) => void;
  onReply: (message: ThreadMessage) => void;
  onMarkUnread?: (message: ThreadMessage) => void;
  markedUnreadMessageId?: string;
  onQuote: (message: ThreadMessage, quote: string) => void;
  onQuoteShortcutChange?: (handler: (() => boolean) | null) => void;
  onReact: (message: ThreadMessage, reaction: MessageReaction) => Promise<void>;
  sideChats?: ReadonlyMap<string, React.ReactNode[]>;
  onJumpToMessage: (messageId: string) => void;
  onOpenPeerMessages: (peer: { peerBotId: string; peerBotName: string }) => void;
  mentionTargets?: (text: string) => UserMentionTarget[];
  memberName?: (botId: string | undefined) => string | undefined;
  peerBot: (
    botId: string,
  ) => { name?: string; color: string; status?: string; avatarSet?: BotAvatarSet } | undefined;
  onRefresh: () => Promise<void>;
  onBotChanged: () => Promise<void>;
  onAddRoutine: (name: string, prompt: string) => void;
  voiceReady: boolean;
  speakingMessageId: string | null;
  callHoldsSpeaker: boolean;
  onSpeak: (message: ThreadMessage) => void;
  onOpenComputer: (botId?: string, takeControl?: boolean) => void;
  onReleaseComputer: (
    botId: string,
    runId: string | undefined,
    reason: ComputerReleaseReason,
  ) => Promise<void>;
  onOpenImportSetup?: (target: ImportSetupTarget) => void;
  onOpenAgentImport?: () => void;
  onOpenApprovalSettings?: () => void;
  rpc: ReturnType<typeof createSpaceRpc>;
};
