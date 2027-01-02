import { posix } from "node:path";
import type {
  AdapterContext,
  AgentHomeStore,
  ConnectorProvider,
  ConnectorTool,
  JobPublisher,
  PaymentWalletProvider,
  SandboxProvider,
  SecretStore,
} from "@rakazo/adapter-kit";
import { routineJobKey, routineWakeupJob } from "@rakazo/adapter-kit";
import type {
  RoutineWatch,
  RoutineWatchState,
  StoredRoutineWatchState,
  WatchBinding,
} from "@rakazo/contracts";
import {
  ROUTINE_WATCH_MIN_MINUTES,
  RoutineWatchSchema,
  RoutineWatchStateSchema,
  StoredRoutineWatchStateSchema,
} from "@rakazo/contracts";
import type { ActionApprovalRule } from "@rakazo/core";
import {
  approvalModeFromPreference,
  classifyShellCommand,
  connectorKindFromToolName,
  connectorToolApprovalIdentity,
  errorMessage,
  isAbortError,
  READ_ONLY_GIT_ENVIRONMENT,
  resolveActionApprovalDetail,
  serverCopyLocale,
  translateServerCopy,
  watchToolRefusal,
} from "@rakazo/core";
import { urlSite } from "@rakazo/core/egress";
import type { ComputerMode, PrismaClient, ThreadEvents } from "@rakazo/db";
import {
  APP_ACCESS_REFUSAL,
  appendEventInTransaction,
  createThreadMessageInTransaction,
  findAutoReviewPreference,
  isPrivateBot,
  JsonColumnMismatchError,
  listApprovalRules,
  PRIVATE_CHAT_COMPUTER_OFF,
  parseComputerMode,
  reportJsonColumnOnce,
} from "@rakazo/db";
import { getLogger } from "@rakazo/logging";
import { privateChatComputer } from "../computers/member-computers.js";
import { sandboxKindCapabilities } from "../computers/sandbox/sandbox-kind-capabilities.js";
import { teamBotWorkspaceDirectory } from "../computers/screens/computer-support.js";
import {
  connectedContextFor,
  connectionCallRefusal,
  withAllowedConnections,
} from "../integrations/connection-context.js";
import { loadPurchaseRedactions } from "../payments/purchase-service.js";
import { readUserLocale } from "../runs/lifecycle/run-notifications.js";
import {
  loadLoginPasswordRedactions,
  shellCommandEnvironment,
  VaultKeyUnavailableError,
} from "../secrets/bot-secrets.js";
import type { SafeWebFetchOptions } from "../web/web-ssrf.js";
import { endWatchPastItsEnd } from "./routine-end.js";
import { computerWatchProfile, readHttp } from "./routine-http-watch.js";
import type { RoutineMcpEventBatch, RoutineMcpEvents } from "./routine-mcp-watch.js";
import { checkRoutineMcpWatch, storedRoutineWatchState } from "./routine-mcp-watch.js";
import { checkRestockPage, compareRestockObservation } from "./routine-restock-watch.js";
import { storedWatchFilter } from "./routine-triggers.js";
import {
  ROUTINE_WATCH_NOTE_START,
  routineMcpEventNote,
  routineNoisyHttpWatchHint,
  routineRestockNote,
  routineWatchNote,
} from "./routine-watch.prompt.js";
import { resolveWatchArgs } from "./routine-watch-args.js";
import {
  blockedMcpWatch,
  pinWatchRoute,
  requireCurrentWatch,
  StaleWatch,
  scheduledWatch,
  TRANSFERRED_WATCH_ERROR,
  transferredToolWatch,
  watchBinding,
  watchRouteKey,
} from "./routine-watch-binding.js";
import {
  RoutineWatchError,
  RoutineWatchRetry,
  RoutineWatchToolFailure,
} from "./routine-watch-errors.js";
import { clip, readHeldComputer, withWatchComputerLease } from "./routine-watch-lease.js";
import type { Reading } from "./routine-watch-reading.js";
import {
  compareReading,
  readItems,
  sha256,
  stableStringify,
  toolResultText,
} from "./routine-watch-reading.js";
import { CHECK_TIMEOUT_MS } from "./routine-watch-sleep.js";

export {
  RoutineWatchError,
  RoutineWatchRetry,
  RoutineWatchToolFailure,
} from "./routine-watch-errors.js";
export { FILES_SCRIPT } from "./routine-watch-lease.js";
export {
  compareReading,
  describeEntryChanges,
  readItems,
  stableStringify,
  toolResultText,
} from "./routine-watch-reading.js";

/**
 * The checker behind a routine's "when something changes" trigger. It never
 * calls a model: it fingerprints the watched thing and compares the result
 * with the last one, so a routine only spends a run when there is news.
 */

/** Virtual root for validating watch paths; providers resolve the actual workspace. */
const WORKSPACE = "/home/aiking";

/** A busy or still-booting computer is tried again this soon, not counted as a failure. */
const RETRY_AFTER_MS = 60_000;
const MAX_REMOTE_RETRY_MINUTES = 6 * 60;
const WATCH_CATALOGS = {
  vi: {
    "The **{name}** routine's {label} check failed: {reason} I'll keep checking.":
      "Tác vụ **{name}** chưa kiểm tra được {label}. {reason} Tôi sẽ tiếp tục kiểm tra.",
    "I paused the **{name}** routine because its change check failed: {reason}\n\nReply here and I'll help fix it.":
      "Tôi đã tạm dừng tác vụ **{name}** vì không kiểm tra được thay đổi. {reason}\n\nHãy trả lời tại đây để tôi giúp bạn khắc phục.",
    "{name} routine: watching for changes": "Tác vụ {name} đang theo dõi thay đổi.",
    "{name} routine: no changes": "Tác vụ {name} chưa thấy thay đổi.",
    "Could not check the HTTPS endpoint.": "Không kết nối được với trang web.",
    "HTTPS check response is too large.": "Trang web gửi về quá nhiều dữ liệu.",
    "Tracked HTTP fields require a JSON response.":
      "Trang web cần trả về dữ liệu dạng JSON để bot đọc được các mục bạn theo dõi.",
    "HTTPS check JSON is too deeply nested.":
      "Dữ liệu JSON của trang web có quá nhiều lớp nên bot không đọc được.",
    "Could not check the product page.": "Không mở được trang sản phẩm.",
    "Could not read product availability from this page.":
      "Bot không xác định được sản phẩm còn hàng hay đã hết trên trang này.",
    "The previous watch reading is invalid.": "Không đọc được kết quả kiểm tra lần trước.",
    "The result is not JSON, so its tracked fields cannot be read.":
      "Kết quả không ở dạng JSON nên bot không đọc được các mục bạn theo dõi.",
    "The check returned incomplete output. Narrow the watched paths or reduce the command output.":
      "Kết quả kiểm tra bị thiếu. Hãy chọn ít tệp hơn hoặc giảm lượng dữ liệu mà lệnh trả về.",
    "The new owner must choose a different tool or replace the trigger before resuming this routine.":
      "Người phụ trách mới cần chọn công cụ khác hoặc thay điều kiện kích hoạt trước khi bật lại tác vụ.",
    "Check the MCP server connection and event access.":
      "Hãy kiểm tra kết nối với ứng dụng và quyền nhận sự kiện.",
    "MCP event response is too large.": "Ứng dụng gửi về quá nhiều dữ liệu sự kiện.",
    "The MCP server returned an invalid event response.":
      "Bot không đọc được dữ liệu sự kiện mà ứng dụng gửi về.",
    "The MCP server has reached its event limit.": "Ứng dụng đã đạt giới hạn nhận sự kiện.",
    "The MCP server rejected these event arguments.":
      "Ứng dụng không chấp nhận thông tin bạn nhập cho sự kiện này.",
    "This MCP event is no longer available.": "Ứng dụng không còn cung cấp sự kiện này.",
    "The MCP server returned an invalid event list.":
      "Bot không đọc được danh sách sự kiện mà ứng dụng gửi về.",
    "The MCP server returned too many event pages.": "Danh sách sự kiện của ứng dụng quá dài.",
    "MCP events are unavailable.": "Hiện chưa nhận được sự kiện từ ứng dụng.",
    "The MCP event catalog could not be read.": "Không đọc được danh sách sự kiện của ứng dụng.",
    "This MCP event does not support polling.": "Bot không thể tự kiểm tra sự kiện này theo lịch.",
    "The MCP server returned an invalid event batch.":
      "Bot không đọc được các sự kiện ứng dụng vừa gửi.",
    "This MCP server is unavailable to the bot.": "Bot chưa dùng được ứng dụng này.",
    "Fill in the required MCP event arguments.": "Hãy điền đủ thông tin bắt buộc cho sự kiện.",
    "Check the MCP event arguments.": "Hãy kiểm tra thông tin đã nhập cho sự kiện.",
    "The MCP server connection changed. Try again.":
      "Kết nối với ứng dụng đã thay đổi. Hãy thử lại.",
    "Reconnect the MCP server to receive events.": "Hãy kết nối lại ứng dụng để nhận sự kiện.",
    "Configure the final MCP server URL to receive events.":
      "Hãy nhập địa chỉ trực tiếp của ứng dụng để nhận sự kiện.",
    "This MCP server cannot be reached.": "Không kết nối được với ứng dụng này.",
    "Could not read MCP events.": "Không đọc được sự kiện từ ứng dụng.",
    "Could not read MCP events. Try again.": "Không đọc được sự kiện từ ứng dụng. Hãy thử lại.",
    "Could not check for MCP events.": "Không kiểm tra được sự kiện mới từ ứng dụng.",
    restock: "tình trạng còn hàng",
    "MCP event": "sự kiện từ ứng dụng",
    HTTPS: "trang web",
    "The saved MCP event cursor is invalid.":
      "Không đọc được vị trí đã lưu của lần kiểm tra trước.",
    "The MCP server is temporarily unavailable.": "Tạm thời chưa kết nối được với ứng dụng.",
    "This bot's computer is off in private chats.":
      "Bot không dùng được máy tính chung trong cuộc trò chuyện riêng.",
    "The change trigger's settings are not valid.": "Hãy kiểm tra lại cách theo dõi thay đổi.",
    "The routine's conditions cannot be read.": "Không đọc được điều kiện của tác vụ.",
    "The watched path must stay inside the bot's folder.": "Hãy chọn tệp trong thư mục của bot.",
    "This command is blocked.": "Lệnh này đã bị chặn.",
    "This bot has no computer to check.": "Bot chưa có máy tính để kiểm tra.",
    "No integrations are available to check.": "Chưa có ứng dụng nào được kết nối để kiểm tra.",
    "Could not look up the integration's tool.": "Không tìm được công cụ trong ứng dụng.",
    "The original integration is no longer available.":
      "Kết nối với ứng dụng ban đầu không còn dùng được.",
    "The installation is unavailable.": "Ứng dụng này không còn dùng được.",
    "This bot needs access to the app. Ask the person who manages the app to give it access.":
      "Bot này chưa được phép dùng ứng dụng. Hãy nhờ người quản lý ứng dụng cấp quyền cho bot này.",
    "I paused the **{name}** routine. {reason}": "Tôi đã tạm dừng tác vụ **{name}**. {reason}",
  },
};

function watchFailureText(locale: unknown, reason: string, watch: RoutineWatch | null): string {
  if (serverCopyLocale(locale) !== "vi") return reason;
  const status = /^HTTPS check returned status (\d{3})\.$/.exec(reason)?.[1];
  if (status) return `Trang web báo lỗi ${status}.`;
  const productStatus = /^Product page check returned status (\d{3})\.$/.exec(reason)?.[1];
  if (productStatus) return `Trang sản phẩm báo lỗi ${productStatus}.`;
  if (reason.startsWith("Nothing exists at "))
    return reason.replace("Nothing exists at ", "Không tìm thấy tệp hoặc thư mục tại ");
  if (reason.startsWith("Could not list the watched files"))
    return reason
      .replace("Could not list the watched files", "Không đọc được danh sách tệp đang theo dõi")
      .replace("(exit ", "(mã lỗi ");
  if (reason.startsWith("Could not start the bot's computer: "))
    return "Không khởi động được máy tính của bot.";
  if (reason.startsWith("The check could not run on the computer: "))
    return "Máy tính không chạy được bước kiểm tra.";
  const size = /^The check returned more than (\d+) MiB\./.exec(reason)?.[1];
  if (size)
    return `Kết quả kiểm tra vượt quá ${size} MiB. Hãy chọn ít tệp hơn hoặc giảm lượng dữ liệu mà lệnh trả về.`;
  if (watch?.kind === "tool") {
    if (
      reason.endsWith(" can change data, so a change trigger can't run it. Pick a read-only tool.")
    )
      return `Công cụ ${watch.tool} có thể thay đổi dữ liệu. Hãy chọn công cụ chỉ đọc dữ liệu để kiểm tra tự động.`;
    if (reason.endsWith(" is blocked, so a change trigger can't run it."))
      return `Công cụ ${watch.tool} đã bị chặn nên bot không thể dùng để kiểm tra tự động.`;
    if (reason.endsWith(" needs approval under this space's rules, and a change check cannot ask."))
      return `Không gian này yêu cầu xác nhận khi dùng ${watch.tool}. Bot không thể xin xác nhận khi kiểm tra tự động.`;
  }
  if (reason.startsWith("No connected integration has a tool named "))
    return "Không tìm thấy công cụ này trong các ứng dụng đã kết nối.";
  if (reason.startsWith("Could not list the integration's tools: "))
    return "Không đọc được danh sách công cụ của ứng dụng.";
  if (reason.startsWith("The check command is refused by the desktop-protection guard: "))
    return "Máy tính đã chặn lệnh kiểm tra để bảo vệ thiết bị.";
  if (watch?.kind === "tool" && reason.startsWith(`${watch.tool} failed: `))
    return reason.replace(`${watch.tool} failed: `, "Ứng dụng báo lỗi khi kiểm tra: ");
  if (reason.startsWith("The check command exited with "))
    return reason.replace("The check command exited with ", "Lệnh kiểm tra trả về mã ");
  return translateServerCopy(locale, WATCH_CATALOGS, reason);
}

export type RoutineWatchDeps = {
  prisma: PrismaClient;
  sandbox: SandboxProvider;
  home: AgentHomeStore;
  jobs: JobPublisher;
  events: ThreadEvents;
  dataDir?: string;
  connector?: ConnectorProvider;
  mcpEvents?: RoutineMcpEvents;
  /** The shell tool's desktop-protection guard: why a command is refused on a graphical computer. */
  commandRefusal?: (command: string) => string | undefined;
  /** Decrypts Vault credentials. Absent, a command watch runs without them. */
  secretStore?: SecretStore;
  paymentWallet?: PaymentWalletProvider | null;
  /** HTTP transport and DNS boundary; destination checks and limits always stay enabled. */
  http?: Pick<SafeWebFetchOptions, "fetch" | "resolveHostname">;
};

export type RoutineWatchTarget = {
  id: string;
  spaceId: string;
  userId: string;
  botId: string;
  timezone?: string | null;
  watch: unknown;
  watchState: unknown;
  /** Set when it was made in a member's private chat, whose checks use that member's computer. */
  memberUserId?: string | null;
};

export type RoutineWatchOutcome = {
  state: StoredRoutineWatchState;
  /** True when the routine should run now. */
  changed: boolean;
  batch?: RoutineMcpEventBatch;
  delayMs?: number;
};

export function parseRoutineWatch(value: unknown): RoutineWatch | null {
  if (value == null) return null;
  const parsed = RoutineWatchSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export function parseRoutineWatchState(value: unknown): RoutineWatchState | null {
  if (value == null) return null;
  const parsed = RoutineWatchStateSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/** A new or re-armed watch takes its first reading a moment from now. */
export function firstWatchCheck(): Date {
  return new Date(Date.now() + 2_000);
}

/** A watch with a new check interval, held to the same bounds as the routine's settings. */
export function watchWithInterval(
  watch: RoutineWatch | null,
  everyMinutes: unknown,
): { watch: RoutineWatch } | { error: string } {
  if (!watch) return { error: "everyMinutes is only for a routine that watches for changes." };
  const parsed = RoutineWatchSchema.safeParse({ ...watch, everyMinutes });
  if (!parsed.success) {
    return {
      error: `everyMinutes must be a whole number from ${ROUTINE_WATCH_MIN_MINUTES} to 1440.`,
    };
  }
  return { watch: parsed.data };
}

export function nextRoutineWatchAt(watch: Pick<RoutineWatch, "everyMinutes">, from: Date): Date {
  return new Date(from.getTime() + watch.everyMinutes * 60_000);
}

/** What a watch looks at, in a few words, for messages and the routine list. */
export function describeRoutineWatch(watch: RoutineWatch): string {
  if (watch.kind === "mcp") return "MCP event";
  if (watch.kind === "files") return watch.paths.join(", ");
  if (watch.kind === "command") return `\`${watch.command}\``;
  // A status URL can contain an access token, so do not copy it into messages.
  if (watch.kind === "http") return "HTTPS endpoint";
  if (watch.kind === "restock")
    return watch.variant ? `product restock (${watch.variant})` : "product restock";
  return watch.tool;
}

export type ComputerCheck = {
  watchProfile?: ReturnType<typeof computerWatchProfile>;
  started?: boolean;
  dispatchedAt?: number;
};

export async function checkRoutineWatch(
  deps: RoutineWatchDeps,
  routine: RoutineWatchTarget,
  now: Date = new Date(),
  scheduledAt?: Date,
  attempt?: ComputerCheck,
): Promise<RoutineWatchOutcome> {
  const watch = parseRoutineWatch(routine.watch);
  if (!watch) throw new RoutineWatchError("The change trigger's settings are not valid.");
  const filter = watchFilter(routine);
  if (watch.kind === "mcp")
    return checkRoutineMcpWatch(deps.mcpEvents, routine, watch.mcpEvent, now, filter);
  const previous = parseRoutineWatchState(routine.watchState);
  if (watch.kind === "http" || watch.kind === "restock") {
    const rules = await listApprovalRules(deps.prisma, routine);
    const { decision } = resolveActionApprovalDetail({
      toolName: "schedule_create",
      site: watch.url ? urlSite(watch.url) : undefined,
      rules: rules.filter((rule) => rule.matchKind === "site") as ActionApprovalRule[],
    });
    if (decision === "deny")
      throw new RoutineWatchError(
        "Bạn đã chặn trang này. Hãy kiểm tra lại quy tắc trước khi bật lại quy trình.",
      );
  }
  if (watch.kind === "restock")
    return compareRestockObservation(
      previous,
      await checkRestockPage(deps.http, watch, routine.id),
      now,
    );
  const reading: WatchReading & WatchBinding =
    watch.kind === "http"
      ? await readHttp(deps, watch, routine.id)
      : watch.kind === "tool"
        ? await readTool(deps, routine, watch, now, scheduledAt)
        : await readComputer(deps, routine, watch, scheduledAt, attempt);
  const outcome: RoutineWatchOutcome = compareReading(previous, reading, now, filter);
  if (!outcome.changed) await reading.onQuiet?.();
  if (reading.routeKey) outcome.state.routeKey = reading.routeKey;
  if (reading.installId) outcome.state.installId = reading.installId;
  return outcome;
}

/** The watch's condition; one that cannot be read pauses the routine rather than being skipped. */
function watchFilter(routine: RoutineWatchTarget) {
  try {
    return storedWatchFilter(routine);
  } catch (error) {
    if (!(error instanceof JsonColumnMismatchError)) throw error;
    throw new RoutineWatchError("The routine's conditions cannot be read.");
  }
}

function context(routine: RoutineWatchTarget): AdapterContext {
  const operationId = `watch:${routine.id}:${Date.now()}`;
  return {
    operationId,
    traceId: operationId,
    spaceId: routine.spaceId,
    userId: routine.userId,
    botId: routine.botId,
    signal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
  };
}

async function toolContext(
  prisma: PrismaClient,
  routine: RoutineWatchTarget,
): Promise<AdapterContext> {
  return { ...context(routine), ...(await connectedContextFor(prisma, routine)) };
}

/** Team file checks stay in this bot's folder, including absolute paths. */
export function resolveWatchPath(mode: ComputerMode, botId: string, path: string): string {
  const folder = watchFolder(mode, botId);
  const resolved = posix.resolve(folder, path);
  if (mode === "team" && resolved !== folder && !resolved.startsWith(`${folder}/`)) {
    throw new RoutineWatchError("The watched path must stay inside the bot's folder.");
  }
  return resolved;
}

/** Where a bot's relative paths and commands start. */
export function watchFolder(mode: ComputerMode, botId: string): string {
  return mode === "team" ? `${WORKSPACE}/${teamBotWorkspaceDirectory(botId)}` : WORKSPACE;
}

export type WatchReading = Reading & { onQuiet?: () => Promise<void> };

function watchCommand(command: string) {
  const verdict = classifyShellCommand(command);
  if (verdict.tier === "blocked")
    throw new RoutineWatchError(verdict.blockReason ?? "This command is blocked.");
  return verdict;
}

// The owner approves the recurring command when saving the watch. Check current rules on
// each reading, including watches saved before command rules existed.
async function checkCommandRules(
  prisma: PrismaClient,
  routine: RoutineWatchTarget,
  command: string,
) {
  const verdict = watchCommand(command);
  const { decision } = resolveActionApprovalDetail({
    toolName: "shell",
    commands: verdict.commandKeys,
    consequentialCommands: verdict.consequentialCommandKeys,
    commandsAllowStanding: verdict.allowsStandingCommandRule,
    rules: (await listApprovalRules(prisma, routine)) as ActionApprovalRule[],
  });
  if (decision === "deny") throw new RoutineWatchError("Quy tắc của bạn chặn lệnh kiểm tra này.");
  if (decision === "ask") {
    const preference = await findAutoReviewPreference(prisma, routine);
    if (!preference || approvalModeFromPreference(preference, { direct: false }) !== "never")
      throw new RoutineWatchError(
        "Lệnh này cần bạn xác nhận mỗi lần chạy nên không thể dùng để kiểm tra tự động.",
      );
  }
  return verdict;
}

async function readComputer(
  deps: RoutineWatchDeps,
  routine: RoutineWatchTarget,
  watch: RoutineWatch,
  scheduledAt?: Date,
  attempt?: ComputerCheck,
): Promise<WatchReading> {
  const linked = await deps.prisma.bot.findUnique({
    where: { id: routine.botId },
    include: { computer: true },
  });
  const bot =
    linked && routine.memberUserId && isPrivateBot(linked)
      ? {
          ...linked,
          computer: await privateChatComputer(deps.prisma, linked, routine.memberUserId),
        }
      : linked;
  if (!bot?.computer) throw new RoutineWatchError("This bot has no computer to check.");
  const watchBot = { ...bot, computer: bot.computer };
  const mode = parseComputerMode(bot.computer.scope);
  const verdict =
    watch.kind === "command"
      ? await checkCommandRules(deps.prisma, routine, watch.command ?? "")
      : undefined;
  if (watch.kind === "command") {
    // The guard reads bash, so it protects the Linux desktop and never a native shell.
    const guarded =
      !sandboxKindCapabilities(bot.computer.kind).nativeShell &&
      deps.sandbox.describe().capabilities.graphical;
    const refusal = guarded ? deps.commandRefusal?.(watch.command) : undefined;
    if (refusal) {
      throw new RoutineWatchError(
        `The check command is refused by the desktop-protection guard: ${refusal}.`,
      );
    }
  }
  // The bot may have moved to a team computer since the watch was created.
  const botFolder = watchFolder(mode, bot.id);
  const paths = (watch.kind === "files" ? watch.paths : []).map((path) => {
    const resolved = resolveWatchPath(mode, bot.id, path);
    const relative = posix.relative(botFolder, resolved);
    // Inside the workspace, pass the path relative to the provider's working
    // directory so a desktop computer resolves it under its own home.
    const outside = relative === ".." || relative.startsWith("../");
    if (mode !== "team" && (outside || posix.isAbsolute(relative))) return resolved;
    // `./` keeps a name such as `-reports` from being read as a `find` option.
    return !relative ? "." : outside ? relative : `./${relative}`;
  });
  // Loaded before the computer wakes, so a key manager outage defers the check without waking it.
  const secrets = new Set<string>();
  const secretStore = watch.kind === "command" ? deps.secretStore : undefined;
  const [commandEnvironment, loginRedactions, purchaseRedactions] = secretStore
    ? await Promise.all([
        shellCommandEnvironment({
          prisma: deps.prisma,
          secretStore,
          scope: { spaceId: routine.spaceId, userId: routine.userId, botId: bot.id },
          registerRedactions: (values) => {
            for (const value of values) secrets.add(value);
          },
        }),
        loadLoginPasswordRedactions(deps.prisma, secretStore, routine),
        deps.paymentWallet
          ? loadPurchaseRedactions({ prisma: deps.prisma, secretStore }, routine)
          : [],
      ])
    : [undefined, [], []];
  for (const value of [...loginRedactions, ...purchaseRedactions]) secrets.add(value);
  const ctx = context(routine);
  const computerId = bot.computer.id;
  const profile = computerWatchProfile(
    watch,
    sandboxKindCapabilities(bot.computer.kind).nativeShell,
    Boolean(commandEnvironment?.used.length),
  );
  if (attempt) attempt.watchProfile = profile;
  // Credential lookup and startup can both outlive a schedule or command edit.
  await requireCurrentWatch(deps.prisma, routine, scheduledAt);
  const watchRunId = `watch:${routine.id}`;
  return withWatchComputerLease(
    deps.prisma,
    { computerId, botId: bot.id, runId: watchRunId },
    (lease, holdSignal) =>
      readHeldComputer(deps, routine, watch, scheduledAt, attempt, {
        bot: watchBot,
        mode,
        paths,
        secrets,
        commandEnvironment:
          verdict?.tier === "safe"
            ? {
                env: { ...commandEnvironment?.env, ...READ_ONLY_GIT_ENVIRONMENT },
                unsetEnv: commandEnvironment?.unsetEnv ?? [],
                used: commandEnvironment?.used ?? [],
              }
            : commandEnvironment,
        ctx,
        computerId,
        profile,
        lease,
        holdSignal,
        watchRunId,
      }),
  );
}

async function readTool(
  deps: RoutineWatchDeps,
  routine: RoutineWatchTarget,
  watch: Extract<RoutineWatch, { kind: "tool" }>,
  now: Date,
  scheduledAt?: Date,
): Promise<Reading & WatchBinding> {
  if (transferredToolWatch(routine.watch)) throw new RoutineWatchError(TRANSFERRED_WATCH_ERROR);
  const connector = deps.connector;
  if (!connector) throw new RoutineWatchError("No integrations are available to check.");
  const ctx = await toolContext(deps.prisma, routine);
  const toolName = watch.tool;
  const { installId: previousId, installName, routeKey } = watchBinding(routine);
  if (routeKey) ctx.pinnedWatch = true;
  const action = installName ?? toolName;
  const { installedWatchName } = await import("../integrations/installed-api-tools.js");
  const lookupName = routeKey
    ? toolName
    : await installedWatchName(deps.prisma, routine, action, previousId);
  if (lookupName === null) throw new RoutineWatchRetry();
  let tools: Awaited<ReturnType<ConnectorProvider["discoverTools"]>>;
  try {
    tools = await connector.discoverTools(ctx);
  } catch (error) {
    if (await blockedMcpWatch(deps.prisma, routine, toolName)) throw new RoutineWatchRetry();
    throw new RoutineWatchToolFailure(
      `Could not list the integration's tools: ${errorMessage(error)}`,
    );
  }
  // Discovery waits on every provider; the tool call gets its own full budget.
  ctx.signal = AbortSignal.timeout(CHECK_TIMEOUT_MS);
  const args = resolveWatchArgs(watch.args ?? {}, now, routine.timezone);
  const tool = routeKey
    ? tools.find((item) => watchRouteKey(item.route) === routeKey)
    : tools.find((candidate) =>
        previousId
          ? candidate.route?.connectorId === "installed" &&
            candidate.route.resourceId === previousId &&
            ((!installName && candidate.name === toolName) ||
              [action, lookupName].includes(candidate.providerName ?? candidate.name))
          : candidate.name === toolName,
      );
  const call = { tool: tool?.name ?? lookupName, args, executionId: ctx.operationId };
  let resolved: Awaited<ReturnType<NonNullable<ConnectorProvider["resolveCall"]>>>;
  try {
    resolved = tool
      ? { call: { ...call, route: tool.route }, tool }
      : await connector.resolveCall?.(call, ctx);
  } catch (error) {
    if (await blockedMcpWatch(deps.prisma, routine, toolName)) throw new RoutineWatchRetry();
    getLogger().warn("routine watch tool lookup failed", {
      "routine.id": routine.id,
      reason: error instanceof Error ? error.name : "unknown",
    });
    throw new RoutineWatchToolFailure("Could not look up the integration's tool.");
  }
  const currentKey = watchRouteKey(resolved?.call.route);
  if (
    (!routeKey || currentKey !== routeKey) &&
    (await blockedMcpWatch(deps.prisma, routine, toolName))
  )
    throw new RoutineWatchRetry();
  // An integration that could not list its tools leaves them out, so a missing tool can pass.
  if (!resolved) {
    throw new RoutineWatchToolFailure(
      ctx.restrictedApps?.length
        ? APP_ACCESS_REFUSAL
        : `No connected integration has a tool named ${toolName}.`,
    );
  }
  const installId =
    resolved.call.route?.connectorId === "installed" ? resolved.call.route.resourceId : undefined;
  if ((previousId && previousId !== installId) || (routeKey && currentKey !== routeKey))
    throw new RoutineWatchToolFailure("The original integration is no longer available.");
  const approval = connectorToolApprovalIdentity(
    resolved.tool.name,
    resolved.tool.route,
    resolved.tool.name !== toolName ? toolName : resolved.tool.previousName,
  );
  const refusal = watchToolRefusal({
    toolName: approval.name,
    toolAliases: approval.aliases,
    connectorKind: connectorKindFromToolName(
      approval.name,
      ctx.connectedConnections?.map((row) => row.externalId),
    ),
    readOnly: declaredRead(resolved.tool),
    vettedRead: !resolved.tool.batch && resolved.tool.readOnlyVetted === true,
    rules: (await listApprovalRules(deps.prisma, {
      userId: routine.userId,
      spaceId: routine.spaceId,
    })) as ActionApprovalRule[],
  });
  if (refusal) throw new RoutineWatchError(refusal);
  if (scheduledAt && !previousId && !routeKey && (installId || currentKey)) {
    await pinWatchRoute(
      deps.prisma,
      routine,
      scheduledAt,
      installId ? { installId, installName: resolved.tool.providerName } : { routeKey: currentKey },
    );
  }
  let data: unknown;
  let failure: string | null = null;
  const current = await withAllowedConnections(deps.prisma, ctx);
  const denied = connectionCallRefusal(current, resolved.call);
  if (denied) throw new RoutineWatchToolFailure(denied);
  try {
    for await (const event of connector.execute(resolved.call, current)) {
      if (event.type === "result") data = event.data;
      else if (event.type === "error") failure = event.message;
    }
  } catch (error) {
    failure = errorMessage(error);
  }
  if (data && typeof data === "object") {
    const result = data as { isError?: boolean; error?: unknown };
    if (result.isError === true || result.error != null)
      failure = toolResultText(result.error ?? data);
  }
  if (failure) throw new RoutineWatchToolFailure(`${toolName} failed: ${clip(failure)}`);
  // Strip Composio's per-call log references before tracking or fingerprinting; only the note the
  // bot reads is unwrapped.
  const compared = resolved.call.route?.connectorId === "composio" ? withoutCallLogs(data) : data;
  const reading = watch.track
    ? readItems(compared, watch.track)
    : {
        fingerprint: sha256(stableStringify(compared ?? null)),
        detail: clip(toolResultText(data)),
      };
  return { ...reading, installId, routeKey: currentKey };
}

function withoutCallLogs(data: unknown): unknown {
  if (!data || typeof data !== "object" || Array.isArray(data)) return data;
  const { logId: _logId, logIds: _logIds, ...rest } = data as Record<string, unknown>;
  return rest;
}

export type RoutineWatchTickDeps = RoutineWatchDeps & {
  jobs: JobPublisher;
};

type TickRoutine = RoutineWatchTarget & {
  name: string;
  threadId?: string | null;
  endsAt?: Date | null;
};

export type RoutineWatchTick =
  | { run: false }
  | { run: true; state: StoredRoutineWatchState; nextRunAt: Date; note: string };

/**
 * The owner's part of a routine run's task prompt, as saved when it fired: the routine's
 * instructions without the change note, whose detail comes from what the watch read.
 */
export function routineTaskInstructions(taskPrompt: string): string {
  const note = taskPrompt.indexOf(ROUTINE_WATCH_NOTE_START);
  return note === -1 ? taskPrompt : taskPrompt.slice(0, note);
}

/** Schedule another check or pause and notify the owner unless the routine should run now. */
export async function tickRoutineWatch(
  deps: RoutineWatchTickDeps,
  routine: TickRoutine,
  target: { threadId: string; botId: string; sharedComputerOff?: boolean },
  scheduledAt: Date,
): Promise<RoutineWatchTick> {
  const ownerLocale = () =>
    readUserLocale(
      deps.prisma,
      routine.memberUserId ?? routine.userId,
      "routine watch user locale",
    );
  const watch = parseRoutineWatch(routine.watch);
  const previous = StoredRoutineWatchStateSchema.safeParse(routine.watchState).data;
  const now = new Date();
  const attempt: ComputerCheck = {};
  // Measure the scheduled read separately from claiming or delivering any resulting run.
  function recordCheck(result: string) {
    if (!watch) return;
    const start = now.getTime();
    getLogger().info("routine.watch_check", {
      watchKind: watch.kind,
      watchProfile: attempt.watchProfile,
      started: attempt.started,
      scheduleLagMs: Math.max(0, start - scheduledAt.getTime()),
      dispatchMs: attempt.dispatchedAt === undefined ? undefined : attempt.dispatchedAt - start,
      durationMs: Date.now() - start,
      result,
    });
  }
  let outcome: RoutineWatchOutcome;
  try {
    if (!watch) throw new RoutineWatchError("The change trigger's settings are not valid.");
    if (target.sharedComputerOff && (watch.kind === "files" || watch.kind === "command"))
      throw new RoutineWatchError(PRIVATE_CHAT_COMPUTER_OFF);
    outcome = await checkRoutineWatch(deps, routine, now, scheduledAt, attempt);
    recordCheck(outcome.state.outcome);
  } catch (error) {
    const oneMoreCheck = error instanceof RoutineWatchToolFailure && previous?.retrying !== true;
    const shouldRetry =
      oneMoreCheck ||
      error instanceof RoutineWatchRetry ||
      error instanceof VaultKeyUnavailableError;
    recordCheck(error instanceof StaleWatch ? "stale" : shouldRetry ? "deferred" : "failed");
    if (error instanceof StaleWatch) return { run: false };
    const corruptState =
      (watch?.kind === "mcp" || watch?.kind === "tool") && error instanceof JsonColumnMismatchError;
    if (
      watch?.kind === "mcp" &&
      !(error instanceof RoutineWatchError) &&
      !(error instanceof RoutineWatchRetry) &&
      !corruptState
    )
      throw error;
    if (corruptState) reportJsonColumnOnce("Routine watch state is invalid", error.row);
    const mcp =
      watch?.kind === "mcp" && !corruptState ? storedRoutineWatchState(routine)?.mcp : undefined;
    const toolState =
      watch?.kind === "tool" && !corruptState ? storedRoutineWatchState(routine) : undefined;
    const accessDenied =
      error instanceof RoutineWatchToolFailure && error.message === APP_ACCESS_REFUSAL;
    const locale = await ownerLocale();
    const refusal = accessDenied
      ? translateServerCopy(
          locale,
          WATCH_CATALOGS,
          "This bot needs access to the app. Ask the person who manages the app to give it access.",
        )
      : undefined;
    // Defer a key outage instead of pausing the routine.
    if (shouldRetry) {
      if (error instanceof VaultKeyUnavailableError)
        getLogger().warn("routine.watch_deferred", { "routine.id": routine.id, error });
      // Retry once at the normal interval. Never poll faster than the owner requested.
      const remoteCheck =
        watch?.kind === "http" || watch?.kind === "mcp" || watch?.kind === "restock";
      const retryMinutes =
        remoteCheck && previous?.retrying
          ? Math.max(
              watch.everyMinutes,
              Math.min(MAX_REMOTE_RETRY_MINUTES, 2 * (previous.retryMinutes ?? watch.everyMinutes)),
            )
          : undefined;
      const retryAt =
        remoteCheck || watch?.kind === "tool"
          ? nextRoutineWatchAt({ everyMinutes: retryMinutes ?? watch.everyMinutes }, now)
          : new Date(now.getTime() + RETRY_AFTER_MS);
      const deferred = await deps.prisma.routine.updateMany({
        where: scheduledWatch(routine, scheduledAt),
        data: {
          nextRunAt: retryAt,
          ...(remoteCheck || oneMoreCheck
            ? {
                watchState: {
                  checkedAt: now.toISOString(),
                  outcome: "failed",
                  retrying: true,
                  ...(retryMinutes !== undefined ? { retryMinutes } : {}),
                  fingerprint: previous?.fingerprint ?? null,
                  ...(mcp ? { mcp } : {}),
                  ...(toolState?.installId ? { installId: toolState.installId } : {}),
                  ...(toolState?.routeKey ? { routeKey: toolState.routeKey } : {}),
                  ...(oneMoreCheck && previous?.entries ? { entries: previous.entries } : {}),
                  ...(previous?.restock ? { restock: previous.restock } : {}),
                  detail: refusal ?? error.message,
                } satisfies StoredRoutineWatchState,
              }
            : {}),
        },
      });
      if (deferred.count === 1) {
        await deps.jobs.enqueue(routineWakeupJob(routine.id, retryAt));
        if (remoteCheck && previous?.retrying !== true) {
          const label =
            watch.kind === "http" ? "HTTPS" : watch.kind === "restock" ? "restock" : "MCP event";
          await postRoutineWatchMessage(deps, {
            spaceId: routine.spaceId,
            ...target,
            role: "system",
            text: translateServerCopy(
              locale,
              WATCH_CATALOGS,
              "The **{name}** routine's {label} check failed: {reason} I'll keep checking.",
              {
                name: routine.name,
                label: translateServerCopy(locale, WATCH_CATALOGS, label),
                reason: watchFailureText(locale, error.message, watch),
              },
            ),
          });
        }
      }
      return { run: false };
    }
    const reason =
      refusal ?? (corruptState ? "The saved MCP event cursor is invalid." : errorMessage(error));
    const paused = await deps.prisma.routine.updateMany({
      where: scheduledWatch(routine, scheduledAt),
      data: {
        active: false,
        nextRunAt: null,
        failurePaused: true,
        failurePausedAt: null,
        watchState: {
          checkedAt: now.toISOString(),
          outcome: "failed",
          fingerprint: corruptState ? null : (previous?.fingerprint ?? null),
          ...(mcp ? { mcp } : {}),
          ...(toolState?.installId ? { installId: toolState.installId } : {}),
          ...(toolState?.routeKey ? { routeKey: toolState.routeKey } : {}),
          ...(!corruptState && previous?.entries ? { entries: previous.entries } : {}),
          ...(previous?.restock ? { restock: previous.restock } : {}),
          detail: reason,
        } satisfies StoredRoutineWatchState,
      },
    });
    if (paused.count === 1) {
      await deps.jobs.cancel(routineJobKey(routine.id)).catch(() => undefined);
      await postRoutineWatchMessage(deps, {
        spaceId: routine.spaceId,
        ...target,
        role: "bot",
        text: refusal
          ? translateServerCopy(
              locale,
              WATCH_CATALOGS,
              "I paused the **{name}** routine. {reason}",
              { name: routine.name, reason },
            )
          : translateServerCopy(
              locale,
              WATCH_CATALOGS,
              "I paused the **{name}** routine because its change check failed: {reason}\n\nReply here and I'll help fix it.",
              { name: routine.name, reason: watchFailureText(locale, reason, watch) },
            ),
      });
    }
    return { run: false };
  }
  // A backlog still runs at the owner's interval. A server can ask us to slow down.
  const base = Math.max(now.getTime(), scheduledAt.getTime());
  const interval = watch.everyMinutes * 60_000;
  const delay = Math.max(interval, outcome.delayMs ?? 0);
  const nextRunAt = new Date(base + delay);
  if (outcome.changed) {
    const consecutiveChanges = (previous?.consecutiveChanges ?? 0) + 1;
    const baseNote = outcome.batch
      ? routineMcpEventNote(outcome.batch)
      : watch.kind === "restock"
        ? routineRestockNote(watch.variant, outcome.state.detail)
        : routineWatchNote(
            describeRoutineWatch(watch),
            outcome.state.detail,
            watch.kind === "tool",
          );
    const noisyHint =
      watch.kind === "http" && !watch.track?.length && consecutiveChanges >= 3
        ? routineNoisyHttpWatchHint(consecutiveChanges)
        : "";
    return {
      run: true,
      state: { ...outcome.state, consecutiveChanges },
      nextRunAt,
      note: `${baseNote}${noisyHint}`,
    };
  }
  if (await endWatchPastItsEnd(deps, routine, nextRunAt, scheduledAt)) return { run: false };
  const claimed = await deps.prisma.routine.updateMany({
    where: scheduledWatch(routine, scheduledAt),
    data: { nextRunAt, watchState: outcome.state },
  });
  if (claimed.count !== 1) return { run: false };
  if (watch.loud) {
    await postRoutineWatchMessage(deps, {
      spaceId: routine.spaceId,
      ...target,
      role: "system",
      text: translateServerCopy(
        await ownerLocale(),
        WATCH_CATALOGS,
        outcome.state.outcome === "baseline"
          ? "{name} routine: watching for changes"
          : "{name} routine: no changes",
        { name: routine.name },
      ),
    });
  }
  await deps.jobs.enqueue(routineWakeupJob(routine.id, nextRunAt));
  return { run: false };
}

/** A line in the routine's thread without a model run. */
export async function postRoutineWatchMessage(
  deps: { prisma: PrismaClient; events: Pick<ThreadEvents, "notify"> },
  input: {
    spaceId: string;
    threadId: string;
    botId: string;
    role: "bot" | "system";
    text: string;
  },
): Promise<void> {
  const blocks =
    input.role === "bot"
      ? [{ kind: "text" as const, text: input.text }]
      : [{ kind: "meta" as const, text: input.text }];
  try {
    const seq = await deps.prisma.$transaction(async (tx) => {
      const message = await createThreadMessageInTransaction(tx, {
        threadId: input.threadId,
        botId: input.botId,
        role: input.role,
        blocks,
      });
      const event = await appendEventInTransaction(tx, {
        spaceId: input.spaceId,
        threadId: input.threadId,
        botId: input.botId,
        type: "thread.message.created",
        payload: { messageId: message.id, role: input.role, blocks },
      });
      return event.seq;
    });
    if (seq !== undefined) await deps.events.notify(input.threadId, seq);
  } catch {
    // Best effort: the routine's state is already saved.
  }
}

export function assertWatchToolReadOnly(tool: string, readOnly: boolean | undefined): void {
  const refusal = watchToolRefusal({ toolName: tool, readOnly, rules: [] });
  if (refusal) throw new RoutineWatchError(refusal);
}

/** Validate without executing a tool or provisioning a computer. */
export async function validateRoutineWatch(
  deps: { connector?: ConnectorProvider; prisma?: PrismaClient },
  watch: RoutineWatch,
  target: { spaceId: string; userId: string; botId: string },
  computer?: { scope: string } | null,
): Promise<WatchBinding | undefined> {
  if (watch.kind === "command") watchCommand(watch.command ?? "");
  if (watch.kind === "files" && computer) {
    for (const path of watch.paths ?? [])
      resolveWatchPath(parseComputerMode(computer.scope), target.botId, path);
  }
  if (watch.kind !== "tool" || !deps.connector) return;
  const routine = { ...target, id: "validate", watch, watchState: null };
  const ctx = deps.prisma ? await toolContext(deps.prisma, routine) : context(routine);
  const name = watch.tool;
  const args = resolveWatchArgs(watch.args ?? {}, new Date());
  let tool = (await deps.connector.discoverTools(ctx)).find((item) => item.name === name);
  if (!tool && deps.connector.resolveCall) {
    try {
      const resolved = await deps.connector.resolveCall(
        { tool: name, args, executionId: ctx.operationId },
        ctx,
      );
      if (resolved) tool = { ...resolved.tool, route: resolved.call.route ?? resolved.tool.route };
    } catch (error) {
      if (isAbortError(error)) throw error;
      getLogger().warn("routine watch tool lookup failed during validation", {
        tool: name,
        error: error instanceof Error ? error.name : "Error",
      });
      throw new RoutineWatchError("Could not look up the integration's tool.");
    }
  }
  if (!tool)
    throw new RoutineWatchError(
      ctx.restrictedApps?.length
        ? APP_ACCESS_REFUSAL
        : `No connected integration has a tool named ${name}.`,
    );
  assertWatchToolReadOnly(name, declaredRead(tool));
  if (!tool.route) return;
  if (tool.route.connectorId === "installed") {
    if (!tool.route.resourceId) throw new RoutineWatchError("The installation is unavailable.");
    return { installId: tool.route.resourceId, installName: tool.providerName };
  }
  return { routeKey: watchRouteKey(tool.route) };
}

/** A batch or explicit-approval tool is never a declared read. */
export function declaredRead(tool: ConnectorTool): boolean | undefined {
  if (tool.explicitApproval) return false;
  return tool.batch ? undefined : tool.readOnly;
}
