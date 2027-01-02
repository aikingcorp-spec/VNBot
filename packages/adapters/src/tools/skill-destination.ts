import { ClientError } from "@rakazo/core";
import type { PrismaClient, ThreadEvents } from "@rakazo/db";
import {
  availableInSpace,
  lockRows,
  personalCapabilitiesChanged,
  runAsSystemInTransaction,
} from "@rakazo/db";

/** The same Space-scoped editable bot used by bots.update. The skill remains its author's. */
export async function setSkillDestination(
  prisma: PrismaClient,
  actor: { spaceId: string; userId: string },
  input: { skillId: string; botId: string; destination: "personal" | "bot" },
  events?: Pick<ThreadEvents, "publishSpaceChange">,
) {
  const changed = await prisma.$transaction(async (tx) => {
    await lockRows(tx, { bots: input.botId }, { spaceId: actor.spaceId });
    const bot = await tx.bot.findFirst({
      where: { id: input.botId, spaceId: actor.spaceId, archivedAt: null },
      select: { id: true },
    });
    if (!bot) throw new ClientError("NOT_FOUND", "Không tìm thấy bot.");
    const skill = await tx.agentSkill.findFirst({
      where: { id: input.skillId, source: "user", ...availableInSpace(actor) },
      select: { id: true, name: true },
    });
    if (!skill) throw new ClientError("NOT_FOUND", "Không tìm thấy kỹ năng của bạn.");
    const key = { botId: input.botId, skillId: input.skillId };
    if (input.destination === "personal") {
      const deleted = await runAsSystemInTransaction(
        tx,
        "detach the author’s skill from the verified bot",
        () => tx.botSkill.deleteMany({ where: key }),
      );
      return deleted.count > 0;
    } else {
      const clash = await tx.botSkill.findFirst({
        where: {
          botId: input.botId,
          skillId: { not: input.skillId },
          skill: { name: { equals: skill.name, mode: "insensitive" } },
        },
      });
      if (clash) throw new ClientError("CONFLICT", "Bot đã có kỹ năng riêng cùng tên.");
      const existing = await tx.botSkill.findUnique({ where: { botId_skillId: key } });
      if (!existing?.onlyForBot) {
        await runAsSystemInTransaction(tx, "attach the author’s skill to the verified bot", () =>
          tx.botSkill.upsert({
            where: { botId_skillId: key },
            create: { ...key, onlyForBot: true },
            update: { onlyForBot: true },
          }),
        );
      }
      return !existing?.onlyForBot;
    }
  });
  if (changed) await personalCapabilitiesChanged(events, actor.userId);
  return { skillId: input.skillId, botId: input.botId, destination: input.destination };
}
