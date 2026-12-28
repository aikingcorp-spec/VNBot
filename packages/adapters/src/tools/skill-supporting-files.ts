import type { PrismaClient } from "@rakazo/db";
import { availableInSpace, Prisma } from "@rakazo/db";
import { MAX_SKILL_FILES, MAX_SKILL_FILES_BYTES } from "../integrations/plugin-connectors.js";

const ALLOWED_SKILL_FILE_PREFIXES = ["references/", "templates/", "scripts/", "assets/"] as const;
const MAX_SKILL_FILE_BYTES = 100_000;

function validateSupportingFiles(
  files: Record<string, string>,
  writtenContent?: string,
): string | undefined {
  if (writtenContent !== undefined && Buffer.byteLength(writtenContent) > MAX_SKILL_FILE_BYTES) {
    return `Skill files must be at most ${MAX_SKILL_FILE_BYTES} UTF-8 bytes each.`;
  }
  const contents = Object.values(files);
  if (contents.length > MAX_SKILL_FILES) {
    return `A skill can have at most ${MAX_SKILL_FILES} files.`;
  }
  if (
    contents.reduce((bytes, text) => bytes + Buffer.byteLength(text), 0) > MAX_SKILL_FILES_BYTES
  ) {
    return `Skill files can use at most ${MAX_SKILL_FILES_BYTES} UTF-8 bytes in total.`;
  }
  return undefined;
}

export async function saveSupportingFiles(
  prisma: PrismaClient,
  owner: { userId: string; spaceId: string },
  row: { id: string; files: unknown },
  nextFiles: Record<string, string>,
  writtenContent?: string,
): Promise<{ error: string } | undefined> {
  const invalid = validateSupportingFiles(nextFiles, writtenContent);
  if (invalid) return { error: invalid };
  const updated = await prisma.agentSkill.updateMany({
    where: {
      id: row.id,
      ...availableInSpace(owner),
      source: "user",
      files: { equals: (row.files ?? Prisma.AnyNull) as Prisma.InputJsonValue },
    },
    data: { files: nextFiles },
  });
  if (updated.count !== 1) {
    return { error: "The skill changed while saving its file. Read it and try again." };
  }
  return undefined;
}

export function normalizeSupportingFilePath(
  raw: string | undefined,
): { path: string } | { error: string } {
  const normalized = (raw ?? "").trim().replace(/^\.\//, "");
  if (!normalized || normalized.length > 200) {
    return { error: "Supporting file path is required (at most 200 characters)." };
  }
  if (normalized.includes("\\") || normalized.includes("\0") || normalized.startsWith("/")) {
    return { error: "Invalid supporting file path." };
  }
  const segments = normalized.split("/");
  if (segments.some((seg) => !seg || seg === "." || seg === "..")) {
    return { error: "Invalid supporting file path." };
  }
  if (!ALLOWED_SKILL_FILE_PREFIXES.some((prefix) => normalized.startsWith(prefix))) {
    return {
      error: "Supporting file path must be under references/, templates/, scripts/, or assets/.",
    };
  }
  return { path: normalized };
}

export function applyExactPatch(
  source: string,
  oldString: string,
  newString: string,
  replaceAll: boolean,
): { text: string; replacements: number } | { error: string } {
  if (!oldString) return { error: "old_string must be non-empty." };
  const parts = source.split(oldString);
  const count = parts.length - 1;
  if (count === 0) return { error: "old_string was not found in the target file." };
  if (count > 1 && !replaceAll) {
    return {
      error: `old_string matched ${count} times; provide more surrounding context or set replace_all: true.`,
    };
  }
  const text = replaceAll
    ? parts.join(newString)
    : `${parts[0]}${newString}${parts.slice(1).join(oldString)}`;
  return { text, replacements: replaceAll ? count : 1 };
}
