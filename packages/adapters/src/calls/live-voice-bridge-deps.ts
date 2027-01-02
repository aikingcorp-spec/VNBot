import type {
  JobPublisher,
  RealtimeFanout,
  RealtimeVoiceSessionRequest,
} from "@rakazo/adapter-kit";
import type { Actor } from "@rakazo/contracts";
import type { PrismaClient, ThreadEvents } from "@rakazo/db";
import type { UserDeviceGateway } from "../computers/host/user-device-protocol.js";
import type { LiveDriveModelTurn } from "./live-driver.js";
import type { ScreenWork } from "./live-screen-work.js";
import type { OpenedLiveVoice } from "./live-voice-model.js";

export interface LiveVoiceBridgeDeps {
  userDevices?: UserDeviceGateway;
  prisma: PrismaClient;
  events: ThreadEvents;
  jobs: JobPublisher;
  realtime: Pick<RealtimeFanout, "subscribe">;
  authenticate: (request: Request) => Promise<Actor | null>;
  trustedOrigin: (origin: string) => boolean;
  resolveBotThread: (
    actor: Actor,
    botId: string,
  ) => Promise<{ botId: string; threadId: string } | null>;
  assertCanSend?: (actor: Actor, botId: string) => Promise<void>;
  /** Does one request of a caller on their account voice, on that same account. */
  controlScreen: (
    actor: Actor,
    credentialId: string,
    work: ScreenWork & { bot?: { id: string; name: string; instructions: string } },
  ) => Promise<string>;
  /**
   * The model that works the whole screen for a caller, on what pays for their voice: the given
   * sign-in, else their own voice key. Undefined when that cannot pay for a model.
   */
  planScreen: (
    actor: Actor,
    credentialId?: string,
  ) => Promise<
    { model: string; plan: (turn: LiveDriveModelTurn) => AsyncIterable<string> } | undefined
  >;
  openRealtime: (
    actor: Actor,
    request: Omit<RealtimeVoiceSessionRequest, "apiKey">,
    /** Refused unless the user's voice settings still lead to this connection and model. */
    account?: string,
  ) => Promise<OpenedLiveVoice>;
}
