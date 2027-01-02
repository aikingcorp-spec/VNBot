import type {
  BotSecretDestination,
  LoginFieldInput,
  MessageBlock,
  OneTimeCodeTarget,
} from "@rakazo/contracts";
import type { Prisma, PrismaClient } from "../database/client.js";

export interface PauseRunForInput {
  /** A helper asks in its originating chat, validated against its source card. */
  requestThreadId?: string;
  spaceId: string;
  threadId: string;
  botId: string;
  runId: string;
  attemptId: string;
  leaseOwner: string;
  leaseFence: number;
  blocks: MessageBlock[];
  /**
   * Choice actions for resume, with one-time location removed. Persisted only on the run checkpoint
   * (not in message blocks) so clients still see redacted labels.
   */
  offeredActions?: Array<{ id: string; label: string }>;
  /** Commits with the pause, as a job that must exist once the run waits. */
  onPaused?: (tx: Prisma.TransactionClient) => Promise<void>;
}

export interface AnswerRunInput {
  approvalEffectId?: string;
  /** A composer message already accepted in this transaction, never client-supplied. */
  answerMessageId?: string;
  spaceId: string;
  threadId: string;
  runId: string;
  messageId: string;
  answeredByUserId: string;
  answer: string;
  choiceIds?: string[];
  /** Identifies a spoken answer as part of a live voice call. */
  clientNonce?: string;
  /** A login card's answer, one per requested field. */
  fields?: LoginFieldInput[];
  /** A login card's answer from apps that predate `fields`; `answer` carries its password. */
  username?: string;
  /** Only for a login card: false uses the login for this run only instead of saving it. */
  remember?: false;
  /** Turns down a pending secret request; only the run's user can, and nothing is stored. */
  dismiss?: boolean;
  /** Deletes the run user's personal integration key. Nothing from the card is stored. */
  revoke?: boolean;
  /** Ends an approval card nobody answered in time, as a deny the run is told expired. */
  expired?: boolean;
}

export interface RunSecretWriter {
  withPrepared?<T>(
    prisma: PrismaClient,
    input: AnswerRunInput,
    commit: (writer: RunSecretWriter) => Promise<T>,
  ): Promise<T>;
  store(input: {
    botId: string;
    credential?: BotSecretDestination;
    integrationSetup?: "personal-key-v1";
    /** The site a code card was shown for. */
    oneTimeCode?: OneTimeCodeTarget;
    /** False for a login card answered with "Save to Vault" off. */
    remember: boolean;
    runId: string;
    userId: string;
    spaceId: string;
    plaintext: string;
    tx: Prisma.TransactionClient;
  }): Promise<void>;
  revokeIntegrationKey?(input: { userId: string; tx: Prisma.TransactionClient }): Promise<void>;
}
