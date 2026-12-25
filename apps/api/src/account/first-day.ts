import type { Actor, FirstDayUrlErrorCode } from "@rakazo/contracts";
import { FIRST_BOT_SPAWN_KEY, validateFirstDayUrl } from "@rakazo/contracts";
import { buildFirstDayUserMessage, ClientError, FIRST_DAY_CLIENT_NONCE_PREFIX } from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import { bestEffort } from "@rakazo/logging";

export function firstDayClientNonce(userId: string): string {
  return `${FIRST_DAY_CLIENT_NONCE_PREFIX}${userId}`;
}

export function firstDayUrlErrorMessage(code: FirstDayUrlErrorCode): string {
  switch (code) {
    case "protocol":
      return "Link cần bắt đầu bằng http:// hoặc https://.";
    case "private":
      return "Link này trỏ tới địa chỉ nội bộ. Hãy nhập link công khai trên Internet.";
    case "too_long":
      return "Link quá dài. Hãy dán link ngắn hơn.";
    default:
      return "Link chưa đúng định dạng. Hãy kiểm tra lại (ví dụ: https://ten-shop.vn).";
  }
}

type FirstDayStartInput = {
  botId: string;
  consent: boolean;
};

type FirstDayStartDeps = {
  prisma: PrismaClient;
  isPersonalGuidedSpace: (actor: Actor) => Promise<boolean>;
  hasUsableAi: (actor: Actor) => Promise<boolean>;
  canStartComputer: (actor: Actor) => Promise<boolean>;
  buildPrompt: (input: {
    businessUrl: string | null;
    businessNote: string | null;
    role: string | null;
    locale: string | null;
  }) => string;
  sendMessage: (
    actor: Actor,
    input: {
      botId: string;
      text: string;
      clientNonce: string;
      serverFirstDay: { prompt: string };
    },
  ) => Promise<{ runId?: string | null }>;
};

/**
 * Starts the single consent-gated "first day at work" research run on Chief.
 * Enforces eligibility, AI availability, member computer permission, URL safety,
 * and an atomic DB claim so reload, duplicate tabs, or concurrent calls start at most one run.
 */
export async function startFirstDay(
  deps: FirstDayStartDeps,
  actor: Actor,
  input: FirstDayStartInput,
): Promise<{ started: boolean; runId: string | null }> {
  if (input.consent !== true) {
    return { started: false, runId: null };
  }

  const user = await deps.prisma.user.findUnique({
    where: { id: actor.userId },
    select: {
      guidedOnboarding: true,
      locale: true,
      signupSurvey: {
        select: {
          role: true,
          businessUrl: true,
          businessNote: true,
          firstDayStartedAt: true,
        },
      },
    },
  });
  if (!user?.guidedOnboarding || !user.signupSurvey) {
    return { started: false, runId: null };
  }
  if (user.signupSurvey.firstDayStartedAt) {
    return { started: false, runId: null };
  }
  if (!(await deps.isPersonalGuidedSpace(actor))) {
    return { started: false, runId: null };
  }

  const bot = await deps.prisma.bot.findFirst({
    where: {
      id: input.botId,
      spaceId: actor.spaceId,
      archivedAt: null,
      spawnKey: FIRST_BOT_SPAWN_KEY,
    },
    select: { id: true },
  });
  if (!bot) {
    return { started: false, runId: null };
  }

  const [otherBot, otherGroup, deletedBot] = await Promise.all([
    deps.prisma.bot.findFirst({
      where: { spaceId: actor.spaceId, id: { not: bot.id } },
      select: { id: true },
    }),
    deps.prisma.chatGroup.findFirst({
      where: { spaceId: actor.spaceId },
      select: { id: true },
    }),
    deps.prisma.botDeletion.findFirst({
      where: { spaceId: actor.spaceId },
      select: { id: true },
    }),
  ]);
  if (otherBot || otherGroup || deletedBot) {
    return { started: false, runId: null };
  }

  if (!(await deps.hasUsableAi(actor))) {
    throw new ClientError("BAD_REQUEST", "Bạn cần kết nối tài khoản AI trước khi bắt đầu.");
  }
  if (!(await deps.canStartComputer(actor))) {
    throw new ClientError("FORBIDDEN", "Tài khoản của bạn chưa được phép khởi động máy tính bot.");
  }

  let businessUrl: string | null = null;
  if (user.signupSurvey.businessUrl) {
    const checked = validateFirstDayUrl(user.signupSurvey.businessUrl);
    if (!checked.ok) {
      throw new ClientError("BAD_REQUEST", firstDayUrlErrorMessage(checked.code));
    }
    businessUrl = checked.url;
  }
  const businessNote = user.signupSurvey.businessNote?.trim() || null;
  if (!businessUrl && !businessNote) {
    return { started: false, runId: null };
  }

  // Atomic claim prevents two tabs, reloads, or concurrent requests from starting a second run.
  const claimed = await deps.prisma.signupSurvey.updateMany({
    where: { userId: actor.userId, firstDayStartedAt: null },
    data: { firstDayStartedAt: new Date() },
  });
  if (claimed.count === 0) {
    return { started: false, runId: null };
  }

  const prompt = deps.buildPrompt({
    businessUrl,
    businessNote,
    role: user.signupSurvey.role ?? null,
    locale: user.locale ?? null,
  });
  const visibleMessage = buildFirstDayUserMessage({
    businessUrl,
    businessNote,
    locale: user.locale ?? null,
  });

  try {
    const sent = await deps.sendMessage(actor, {
      botId: bot.id,
      text: visibleMessage,
      clientNonce: firstDayClientNonce(actor.userId),
      serverFirstDay: { prompt },
    });
    return { started: true, runId: sent.runId ?? null };
  } catch (error) {
    // Allow retry only when dispatching failed before creating a run.
    await bestEffort(
      "release first-day claim",
      deps.prisma.signupSurvey.updateMany({
        where: { userId: actor.userId },
        data: { firstDayStartedAt: null },
      }),
    );
    throw error;
  }
}
