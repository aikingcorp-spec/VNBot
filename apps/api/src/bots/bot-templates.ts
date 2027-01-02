import { ORPCError } from "@orpc/server";
import type {
  Actor,
  AgentImportPlan,
  BotTemplate,
  BotTemplateListing,
  CatalogTemplate,
  ConnectionCatalogItem,
  CreateRoutineInput as CreateRoutineInputType,
  MessageBlock,
  OfficialPackage,
} from "@rakazo/contracts";
import {
  BOT_TEMPLATE_CHANGED,
  BOT_TEMPLATE_IMPORT_KEY_PREFIX,
  BotTemplateSchema,
  CreateRoutineInput,
  SHARED_BOT_TEMPLATE_PREFIX,
} from "@rakazo/contracts";
import {
  appConnectCard,
  botTemplateApps,
  buildSkillMd,
  ClientError,
  catalogBotAvatar,
  findBotTemplate,
  renameRoutineSkillMentions,
  renameSkillMd,
} from "@rakazo/core";
import type { PrismaClient, ThreadEvents } from "@rakazo/db";
import {
  availableInSpace,
  catalogPermissions,
  installedOfficialPackage,
  JsonColumnMismatchError,
  Prisma,
  personalCapabilitiesChanged,
  readJsonColumn,
  rememberCatalogVersion,
  reportJsonColumnOnce,
  rowLockClause,
  runAsSystemInTransaction,
  writeBotInstructions,
} from "@rakazo/db";
import type { AgentImportServices, Built } from "./agent-import.js";
import { savedTimeZone, writeImportedBot } from "./agent-import.js";
import { requestDigest } from "./agent-import-digest.js";
import { approvedBotTemplates, findApprovedBotTemplate } from "./bot-template-shares.js";
import { readPremiumCatalogContent } from "./enterprise/premium-catalog-content.js";
import type { ServerCatalogTemplate } from "./enterprise/template-catalog.js";
import { readTemplateCatalog } from "./enterprise/template-catalog.js";

export const templatePermissions = (prisma: PrismaClient, actor: Actor, billingEnabled: boolean) =>
  catalogPermissions(prisma, actor.spaceId, billingEnabled);
type Permissions = (
  entry: ServerCatalogTemplate,
) => Pick<
  ReturnType<Awaited<ReturnType<typeof templatePermissions>>>,
  "install" | "updates" | "reason"
>;
export async function allowedTemplate(
  id: string,
  permissions: Permissions,
  action: "install" | "updates",
) {
  const template = (await readTemplateCatalog()).find((item) => item.id === id);
  if (!template) throw new ClientError("NOT_FOUND", "Không tìm thấy mẫu bot.");
  if (!permissions(template)[action])
    throw new ClientError("FORBIDDEN", "Gói hiện tại chưa bao gồm Mẫu bot này.");
  if (template.premiumPlans)
    return readPremiumCatalogContent(template, (entry) => permissions(entry)[action]);
  return template;
}
function snapshot(template: CatalogTemplate): BotTemplate {
  return BotTemplateSchema.strip().parse(template);
}
function installed(id: string, bot: { id: string; templateSnapshot: Prisma.JsonValue }) {
  return bot.templateSnapshot === null
    ? findBotTemplate(id)
    : readJsonColumn(
        BotTemplateSchema,
        bot.templateSnapshot,
        { table: "bots", column: "templateSnapshot", id: bot.id },
        "reject",
      );
}
/** One bot per template: creating it again returns the bot it made, until that bot is archived or deleted. */
function importKey(templateId: string): string {
  return `${BOT_TEMPLATE_IMPORT_KEY_PREFIX}${templateId}`;
}

export async function listBotTemplates(
  services: Pick<AgentImportServices, "prisma">,
  actor: Actor,
  permissions: Permissions,
): Promise<BotTemplateListing[]> {
  const [templates, shared] = await Promise.all([
    readTemplateCatalog(),
    approvedBotTemplates(services.prisma),
  ]);
  const made = await services.prisma.agentImport.findMany({
    where: {
      spaceId: actor.spaceId,
      userId: actor.userId,
      importKey: { in: [...templates, ...shared].map((template) => importKey(template.id)) },
      source: "template",
      bot: { archivedAt: null },
    },
    select: {
      importKey: true,
      bot: {
        select: {
          id: true,
          instructions: true,
          templateSnapshot: true,
          officialPackage: { select: { id: true } },
          skillLinks: { select: { skill: { select: { name: true } } } },
        },
      },
    },
  });
  const bots = new Map(made.map((row) => [row.importKey, row.bot]));
  const official = await Promise.all(
    templates.map(
      async ({ premiumPlans, collectionIds, packageRequirements: _requirements, ...template }) => {
        const bot = bots.get(importKey(template.id));
        let previous: BotTemplate | undefined;
        try {
          previous = bot && installed(template.id, bot);
        } catch (error) {
          if (!(error instanceof JsonColumnMismatchError)) throw error;
          reportJsonColumnOnce(error.message, error.row);
        }
        const access = permissions({ ...template, premiumPlans, collectionIds });
        const denied = !access.install;
        let update =
          access.updates &&
          bot &&
          previous &&
          (previous.version < template.version ||
            (!bot.officialPackage && previous.version === template.version));
        let latest = template;
        if (update && premiumPlans) {
          try {
            const {
              premiumPlans: _access,
              packageRequirements: _requires,
              collectionIds: _collections,
              ...content
            } = await readPremiumCatalogContent(
              { ...template, premiumPlans, collectionIds },
              (entry) => permissions(entry).updates,
            );
            latest = content;
          } catch (error) {
            if (
              !(
                error instanceof ClientError &&
                (error.kind === "NOT_FOUND" || error.kind === "FORBIDDEN")
              )
            )
              throw error;
            update = false;
          }
        }
        return {
          ...latest,
          community: false,
          ...(denied && !update
            ? { instructions: template.summary, skills: [], routines: [] }
            : {}),
          accessLabel: access.reason === "gift" && access.install ? "Quà" : template.accessLabel,
          locked: denied,
          officialSkills:
            bot?.officialPackage && previous
              ? previous.skills.map((s) => ({
                  name: s.name,
                  own: bot.skillLinks.some(
                    (link) => link.skill.name.toLowerCase() === s.name.toLowerCase(),
                  ),
                }))
              : undefined,
          installedVersion: previous?.version,
          botId: bot?.id ?? null,
          previous:
            update && previous && bot ? { ...previous, instructions: bot.instructions } : null,
          instructionsChanged: Boolean(
            update && previous && previous.instructions !== latest.instructions,
          ),
        };
      },
    ),
  );
  return [
    ...official,
    ...shared.map((template) => ({
      ...template,
      botId: bots.get(importKey(template.id))?.id ?? null,
      community: true,
    })),
  ];
}

/** The same plan an agent import writes: instructions, skills, and routines that start paused. */
export function templatePlan(
  template: BotTemplate & Pick<BotTemplateListing, "setupKnowledge">,
  timezone: string,
): Built {
  const routineInputs = new Map<string, CreateRoutineInputType>();
  const routines = template.routines.map((routine, index) => {
    const id = `routine-${index}`;
    routineInputs.set(
      id,
      CreateRoutineInput.parse({
        botId: "pending",
        name: routine.name,
        prompt: routine.prompt,
        crons: routine.crons,
        timezone,
        active: false,
      }),
    );
    return {
      id,
      title: routine.name,
      content: `${routine.crons.join(", ")} (${timezone})\n\n${routine.prompt}`,
      warnings: [],
      status: { kind: "needs_setup" as const, needs: [{ kind: "turn_on" as const }] },
    };
  });
  const plan: AgentImportPlan = {
    source: "template",
    suggestedName: template.name,
    suggestedDescription: template.description,
    instructions: [
      {
        id: "instructions",
        title: template.name,
        content: template.instructions,
        role: "working",
        stock: false,
        mentions: [],
      },
    ],
    memory: (template.setupKnowledge ?? []).map(({ title, content }, i) => {
      const path = `kho-bot/${template.id}/${i + 1}.md`;
      return { id: `knowledge-${i}`, title, content, path, spacePath: path, stock: false };
    }),
    skills: template.skills.map((skill) => ({
      id: skill.name,
      title: skill.name,
      name: skill.name,
      description: skill.description,
      content: buildSkillMd(skill),
      warnings: [],
      status: { kind: "ready" },
    })),
    model: null,
    mcpServers: [],
    routines,
    apiKeys: [],
    leftovers: [],
    workspaceFiles: [],
    skipped: [],
  };
  return {
    plan,
    settings: null,
    routineInputs,
    mcpConfigs: new Map(),
    connectedKeyIds: new Set(),
  };
}

/** Cards for the template's apps that aren't connected yet; apps this server lacks are skipped. */
export function templateAppCards(
  template: BotTemplate,
  catalog: ConnectionCatalogItem[],
): MessageBlock[] {
  return botTemplateApps(template, catalog)
    .filter((entry) => !entry.connected)
    .map(appConnectCard);
}

/**
 * Creates the template's bot like an agent import: one transaction, paused routines, a setup
 * checklist, and cards for missing apps. Nothing is connected or run for the user.
 */
export async function createBotFromTemplate<PreparedKey>(
  services: AgentImportServices<PreparedKey>,
  appCatalog: () => Promise<ConnectionCatalogItem[]>,
  actor: Actor,
  input: { templateId: string; version: number; name?: string },
  permissions: Permissions,
  signal?: AbortSignal,
) {
  if (input.templateId.startsWith(SHARED_BOT_TEMPLATE_PREFIX))
    return createCommunityBot(services, appCatalog, actor, input, signal);
  const template = await allowedTemplate(input.templateId, permissions, "install");
  const { color, avatarSet } = catalogBotAvatar(template.id);
  const request: Parameters<typeof writeImportedBot>[2] = {
    importKey: importKey(template.id),
    // The same for every version, so an existing bot is returned whatever changed since.
    digest: requestDigest({ templateId: template.id }),
    name: input.name ?? template.name,
    description: template.description,
    avatarSet,
    color,
    selection: {
      instructions: ["instructions"],
      memory: (template.setupKnowledge ?? []).map((_, i) => ({
        id: `knowledge-${i}`,
        destination: "bot",
      })),
      skills: [],
      model: false,
      mcpServers: [],
      routines: template.routines.map((_, index) => `routine-${index}`),
      apiKeys: [],
      leftovers: [],
      workspaceFiles: [],
    },
    build: async () => {
      if (template.version !== input.version) {
        throw new ORPCError("PRECONDITION_FAILED", {
          message: "Mẫu bot vừa thay đổi. Vui lòng xem lại.",
          data: { reason: BOT_TEMPLATE_CHANGED },
        });
      }
      request.cards = templateAppCards(template, template.apps.length ? await appCatalog() : []);
      const built = templatePlan(template, await savedTimeZone(services.prisma, actor));
      built.plan.skills = [];
      return built;
    },
    // An archived bot no longer counts as the template's bot: its record makes way for the new
    // one, in the same transaction, so a failed create leaves the archived bot's record in place.
    beforeWrite: async (tx, botId) => {
      await tx.bot.update({ where: { id: botId }, data: { templateSnapshot: snapshot(template) } });
      await installOfficialPackage(tx, actor, botId, template);
      await tx.agentImport.deleteMany({
        where: {
          spaceId: actor.spaceId,
          userId: actor.userId,
          importKey: importKey(template.id),
          bot: { archivedAt: { not: null } },
        },
      });
    },
  };
  return writeImportedBot(services, actor, request, signal);
}

async function createCommunityBot<PreparedKey>(
  services: AgentImportServices<PreparedKey>,
  appCatalog: () => Promise<ConnectionCatalogItem[]>,
  actor: Actor,
  input: { templateId: string; version: number; name?: string },
  signal?: AbortSignal,
) {
  const template = await findApprovedBotTemplate(services.prisma, input.templateId);
  if (!template) throw new ClientError("NOT_FOUND", "No template has that id.");
  // Skills the plan reuses instead of adding, checked again when the bot is written.
  let reusedRows: { id: string; name: string; content: string }[] = [];
  const request: Parameters<typeof writeImportedBot>[2] = {
    importKey: importKey(template.id),
    // The same for every version, so an existing bot is returned whatever changed since.
    digest: requestDigest({ templateId: template.id }),
    name: input.name ?? template.name,
    description: template.description,
    selection: {
      instructions: ["instructions"],
      memory: [],
      skills: template.skills.map((skill) => skill.name),
      model: false,
      mcpServers: [],
      routines: template.routines.map((_, index) => `routine-${index}`),
      apiKeys: [],
      leftovers: [],
      workspaceFiles: [],
    },
    build: async () => {
      if (template.version !== input.version) {
        throw new ORPCError("PRECONDITION_FAILED", {
          message: "This template changed. Look at it again before creating the bot.",
          data: { reason: BOT_TEMPLATE_CHANGED },
        });
      }
      request.cards = templateAppCards(template, template.apps.length ? await appCatalog() : []);
      const built = templatePlan(template, await savedTimeZone(services.prisma, actor));
      // A skill an earlier copy of this bot added, still unchanged (perhaps renamed on a clash),
      // is reused rather than added again; the routines' mentions are pointed at it.
      const kept = await services.prisma.agentSkill.findMany({
        where: {
          // A plugin can be disabled or uninstalled independently of this bot.
          source: "user",
          AND: [
            availableInSpace(actor),
            {
              OR: template.skills.map((skill) => ({
                name: { startsWith: skill.name, mode: "insensitive" as const },
              })),
            },
          ],
        },
        select: { id: true, name: true, content: true },
        orderBy: { createdAt: "asc" },
      });
      const reused = new Map<string, string>();
      reusedRows = [];
      for (const skill of template.skills) {
        const copy = new RegExp(`^${escapeRegExp(skill.name)}(?:-\\d+)?$`, "i");
        const row = kept.find(
          (item) =>
            copy.test(item.name) && item.content === renameSkillMd(buildSkillMd(skill), item.name),
        );
        if (row) {
          reused.set(skill.name, row.name);
          reusedRows.push(row);
        }
      }
      built.plan.skills = built.plan.skills.filter((skill) => !reused.has(skill.id));
      request.selection.skills = built.plan.skills.map((skill) => skill.id);
      // Renamed in the write, in one pass with every other name, so `@garden tools` is never
      // read as a reused `@garden`.
      return { ...built, reusedSkills: reused };
    },
    // An archived bot no longer counts as the template's bot: its record makes way for the new
    // one, in the same transaction, so a failed create leaves the archived bot's record in place.
    beforeWrite: async (tx) => {
      if (template.id.startsWith(SHARED_BOT_TEMPLATE_PREFIX)) {
        const stillListed = await runAsSystemInTransaction(
          tx,
          "verify shared bot template before creating bot",
          async () => {
            // The bot first, then the request, as reviewing and withdrawing take them, so none wait on each other.
            await tx.$executeRaw`
              SELECT b.id FROM bots b
              WHERE b."archivedAt" IS NULL
                AND b.id IN (
                  SELECT s."botId" FROM bot_template_shares s
                  WHERE s."templateId" = ${template.id} AND s.status = 'approved'
                )
              ${rowLockClause("share", { of: ["b"] })}`;
            return tx.$queryRaw<Array<{ version: number | null }>>`
              SELECT s.version FROM bot_template_shares s
              JOIN bots b ON b.id = s."botId"
              WHERE s."templateId" = ${template.id}
                AND s.status = 'approved'
                AND b."archivedAt" IS NULL
              ${rowLockClause("share", { of: ["s"] })}`;
          },
        );
        if (stillListed[0]?.version !== input.version) {
          throw new ORPCError("PRECONDITION_FAILED", {
            message: "This template changed. Look at it again before creating the bot.",
            data: { reason: BOT_TEMPLATE_CHANGED },
          });
        }
      }
      // A reused skill stays as planned until the bot is written: deleting or editing it waits.
      if (reusedRows.length) {
        const locked = await tx.$queryRaw<{ id: string; name: string; content: string }[]>`
          SELECT id, name, content FROM agent_skills
          WHERE id IN (${Prisma.join(reusedRows.map((row) => row.id))}) ${rowLockClause("share")}`;
        const unchanged = reusedRows.every((row) =>
          locked.some(
            (item) => item.id === row.id && item.name === row.name && item.content === row.content,
          ),
        );
        if (!unchanged) {
          throw new ORPCError("CONFLICT", {
            message: "A skill this bot uses just changed. Try again.",
            data: { reason: "skill_changed" },
          });
        }
      }
      await tx.agentImport.deleteMany({
        where: {
          spaceId: actor.spaceId,
          userId: actor.userId,
          importKey: importKey(template.id),
          bot: { archivedAt: { not: null } },
        },
      });
    },
  };
  return writeImportedBot(services, actor, request, signal);
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function officialPackageReference(
  template: ServerCatalogTemplate,
): OfficialPackage["reference"] {
  const access =
    template.requiredPlan === "free"
      ? ("free" as const)
      : {
          plans:
            template.premiumPlans ??
            (template.requiredPlan === "pro"
              ? ["pro" as const]
              : ["standard" as const, "pro" as const]),
        };
  return { kind: "official", ref: template.id, version: template.version, access };
}

export async function installOfficialPackage(
  tx: Prisma.TransactionClient,
  actor: Actor,
  botId: string,
  template: ServerCatalogTemplate,
) {
  const access = officialPackageReference(template).access;
  const body = snapshot(template);

  const pack: OfficialPackage = {
    reference: { kind: "official", ref: template.id, version: template.version, access },
    template: body,
    skillRequirements:
      template.packageRequirements?.skillRequirements ??
      Object.fromEntries(body.skills.map((s) => [s.name, { apps: body.apps }])),
    routineRequirements:
      template.packageRequirements?.routineRequirements ??
      Object.fromEntries(body.routines.map((r) => [r.name, { apps: body.apps }])),
  };
  const data = {
    kind: "bot-official",
    name: template.name,
    source: template.id,
    version: String(template.version),
    digest: requestDigest(pack),
    config: pack,
  };
  const previous = await tx.capabilityInstall.findUnique({
    where: { botId },
    select: { kind: true, source: true, version: true },
  });
  if (previous?.kind === "bot-official" && previous.version && previous.version !== data.version)
    await rememberCatalogVersion(tx, actor.spaceId, previous.source, previous.version);
  await rememberCatalogVersion(tx, actor.spaceId, data.source, data.version);
  await tx.capabilityInstall.upsert({
    where: { botId },
    create: { ...data, botId, spaceId: actor.spaceId, userId: actor.userId },
    update: data,
  });
}

export async function copyOfficialSkill(
  prisma: PrismaClient,
  actor: Actor,
  input: { botId: string; name: string },
  events: Pick<ThreadEvents, "publishSpaceChange">,
) {
  const { skillId, created } = await prisma.$transaction(async (tx) => {
    const found = await tx.$queryRaw<
      { id: string }[]
    >`SELECT id FROM bots WHERE id=${input.botId} AND "spaceId"=${actor.spaceId} AND "archivedAt" IS NULL ${rowLockClause("update")}`;
    const pack = found.length
      ? await installedOfficialPackage(tx, actor.spaceId, input.botId)
      : null;
    const skill = pack?.template.skills.find((s) => s.name === input.name);
    if (!pack || !skill) throw new ClientError("NOT_FOUND", "Không tìm thấy kỹ năng chính thức.");
    const linked = await tx.botSkill.findFirst({
      where: { botId: input.botId, skill: { name: { equals: skill.name, mode: "insensitive" } } },
      select: { skillId: true },
    });
    if (linked) return { skillId: linked.skillId, created: false };
    const row = await tx.agentSkill.create({
      data: {
        spaceId: actor.spaceId,
        userId: actor.userId,
        name: skill.name,
        description: skill.description,
        content: buildSkillMd(skill),
        basedOn: pack.reference,
      },
    });
    await runAsSystemInTransaction(tx, "link a copy of a verified installed skill", () =>
      tx.botSkill.create({ data: { botId: input.botId, skillId: row.id, onlyForBot: true } }),
    );
    return { skillId: row.id, created: true };
  });
  if (created) await personalCapabilitiesChanged(events, actor.userId);
  return { skillId };
}
export async function updateFromTemplate<PreparedKey>(
  services: AgentImportServices<PreparedKey>,
  actor: Actor,
  input: { templateId: string; version: number; botId: string; instructions?: "keep" | "replace" },
  permissions: Permissions,
) {
  const template = await allowedTemplate(input.templateId, permissions, "updates");
  if (template.version !== input.version)
    throw new ClientError(
      "CONFLICT",
      "Mẫu bot đã thay đổi. Vui lòng xem lại.",
      BOT_TEMPLATE_CHANGED,
    );

  const owner = { spaceId: actor.spaceId, userId: actor.userId };
  await services.prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM bots WHERE id=${input.botId} AND "spaceId"=${actor.spaceId} AND "userId"=${actor.userId} ${rowLockClause("update")}`;
    const imported = await tx.agentImport.findFirst({
      where: {
        ...owner,
        source: "template",
        botId: input.botId,
        importKey: importKey(template.id),
        bot: { archivedAt: null },
      },
      select: {
        bot: { select: { id: true, instructions: true, templateSnapshot: true } },
      },
    });
    const old = imported && installed(template.id, imported.bot);
    if (!imported || !old || old.id !== template.id)
      throw new ClientError("NOT_FOUND", "Không tìm thấy bot đã nhập.");
    const existing = await installedOfficialPackage(tx, actor.spaceId, input.botId);
    if (old.version > template.version || (old.version === template.version && existing)) return;
    // Legacy imports renamed a copied skill on collision. Only a verified, unchanged
    // imported recipe can identify that alias.
    const aliases = new Map<string, string>();
    if (!existing) {
      const rows = await tx.agentSkill.findMany({
        where: { ...owner, source: "user" },
        select: { name: true, content: true },
      });
      for (const skill of old.skills) {
        if (!template.skills.some((s) => s.name === skill.name)) continue;
        const prefix = `${skill.name.toLowerCase()}-`;
        for (const row of rows) {
          if (
            row.name.toLowerCase().startsWith(prefix) &&
            /^\d+$/.test(row.name.slice(prefix.length)) &&
            row.content === renameSkillMd(buildSkillMd(skill), row.name)
          )
            aliases.set(row.name, skill.name);
        }
      }
    }
    const schedules = await tx.routine.findMany({
      where: { ...owner, botId: input.botId },
      select: { id: true, name: true, prompt: true, officialRoutineName: true },
    });
    for (const row of schedules) {
      const normalized = renameRoutineSkillMentions(row.prompt, aliases);
      const original = old.routines.find(
        (r) => r.name === (row.officialRoutineName ?? row.name) && r.prompt === normalized,
      );
      const next = original && template.routines.find((r) => r.name === original.name);
      const prompt = next?.prompt ?? normalized;
      if (prompt !== row.prompt || (next && !row.officialRoutineName))
        await tx.routine.updateMany({
          where: { id: row.id, prompt: row.prompt },
          data: { prompt, ...(next && { officialRoutineName: next.name }) },
        });
    }
    await installOfficialPackage(tx, actor, input.botId, template);
    if (input.instructions === "replace")
      await writeBotInstructions(tx, {
        botId: input.botId,
        instructions: template.instructions,
        reason: "Cập nhật Mẫu bot",
      });
    // Keeping previous official instructions must still match on export so paid text is never emitted verbatim.
    const keptOfficialInstructions =
      input.instructions !== "replace" &&
      (imported.bot.instructions === old.instructions ||
        imported.bot.instructions === renameRoutineSkillMentions(old.instructions, aliases));
    await tx.bot.update({
      where: { id: input.botId },
      data: {
        templateSnapshot: snapshot(
          keptOfficialInstructions ? { ...template, instructions: old.instructions } : template,
        ),
      },
    });
  });
}
