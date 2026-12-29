import type {
  CardAnswer,
  LoginFieldInput,
  MessageReaction,
  ThreadMessage,
} from "@rakazo/contracts";
import type { FoldedTranscript } from "@rakazo/core";
import type { RpcClient } from "../../../lib/query/rpc";

export type RetryTarget = (
  | { botId: string; groupId?: never }
  | { groupId: string; botId?: never }
) & {
  runId: string;
};

export interface ComposerTranscriptProps {
  onAnswer: (
    message: ThreadMessage,
    text: CardAnswer["answer"],
    fields?: LoginFieldInput[],
    dismiss?: boolean,
    remember?: false,
    revoke?: true,
  ) => Promise<void>;
  onReact: (message: ThreadMessage, reaction: MessageReaction) => Promise<void>;
  rpc: RpcClient;
  followRequest: number;
  transcript?: FoldedTranscript<ThreadMessage>;
}
