import {
  defaultVaultItemTitle,
  importedLoginValue,
  isSecretAlreadySaved,
  LoginAlreadySavedError,
  listVaultItems,
  newVaultItemName,
  normalizeSecretDestination,
  pageUrlOrigin,
  relabelVaultItem,
  SpaceVaultNotInUseError,
  storeBotSecret,
  VaultFullError,
  VaultItemRefusedError,
  VaultRetryError,
} from "@rakazo/adapters";
import type {
  Actor,
  BotSecretMetadata,
  VaultImportInput,
  VaultImportReason,
  VaultImportResult,
  VaultPutInput,
} from "@rakazo/contracts";
import {
  BotSecretAuth,
  noneSkipped,
  VaultPolicy,
  vaultImportLogin,
  vaultImportOrigin,
} from "@rakazo/contracts";
import { ClientError } from "@rakazo/core";
import { recordSecurityEvent, settingsTarget, vaultChanged } from "@rakazo/db";
import type { RouterDeps } from "../router.js";
import { vaultScope } from "./shared.js";

/**
 * Save a vault item. One without a name is new and gets a free name from its title. One already
 * saved under the name keeps its value when none is given, so its title or note can change alone.
 */
export async function saveVaultCredential(
  deps: RouterDeps,
  scope: ReturnType<typeof vaultScope>,
  input: Pick<
    VaultPutInput,
    "destination" | "value" | "title" | "note" | "policy" | "allBots" | "botIds" | "alsoOn"
  >,
) {
  const saved = async (name: string) => {
    await vaultChanged(deps, scope.userId);
    return vaultItemDto(deps, scope, name);
  };
  const { name } = input.destination;
  const bots = { allBots: input.allBots, botIds: input.botIds };
  if (input.value === undefined) {
    if (!name) throw new ClientError("BAD_REQUEST", "A new item needs its value");
    const labels = {
      title: input.title,
      note: input.note,
      policy: input.policy,
      bots,
      alsoOn: input.alsoOn,
    };
    if (!(await relabelVaultItem(deps.prisma, scope, name, labels))) {
      throw new ClientError("NOT_FOUND", "Credential not found");
    }
    return saved(name);
  }
  const { value } = input;
  // A pasted page URL is saved under its site. One with a username or password is left
  // as typed, so the origin rule turns it down and the person can fix it.
  const site = pageUrlOrigin(input.destination.origin, { allowUserinfo: false, maxLength: 2048 });
  const store = (itemName: string, createOnly: boolean) =>
    storeBotSecret({
      prisma: deps.prisma,
      secretStore: deps.secrets,
      scope,
      destination: { ...input.destination, name: itemName, ...(site ? { origin: site } : {}) },
      plaintext: value,
      title: input.title,
      note: input.note,
      policy: input.policy,
      bots,
      alsoOn: input.alsoOn,
      createOnly,
    });
  if (name) {
    await store(name, false);
    return saved(name);
  }
  const base = input.title || defaultVaultItemTitle(input.destination, value);
  const fresh = await createVaultItem(deps, scope, base, input.destination.auth.type, (item) =>
    store(item, true),
  );
  return saved(fresh);
}

/**
 * A new item is named from its title. It is only ever created, so another save that took the
 * same name a moment earlier is never replaced; this one takes the next free name.
 */
async function createVaultItem(
  deps: RouterDeps,
  scope: ReturnType<typeof vaultScope>,
  base: string,
  type: string,
  store: (name: string) => Promise<unknown>,
): Promise<string> {
  for (let attempt = 0; ; attempt++) {
    const fresh = await newVaultItemName(deps.prisma, scope, base, type);
    try {
      await store(fresh);
      return fresh;
    } catch (error) {
      if (attempt >= 2 || !isSecretAlreadySaved(error)) throw error;
    }
  }
}

/** Save each login read from an export as a new item, one at a time under the vault lock. */
export async function importVaultLogins(
  deps: RouterDeps,
  actor: Actor,
  input: VaultImportInput,
): Promise<VaultImportResult> {
  // Resolved here, so each event names the vault the logins went to.
  const vault = await settingsTarget(deps.prisma, actor, "credentials", input.scope);
  const scope = vaultScope(actor, vault);
  const skipped = noneSkipped();
  let added = 0;
  const usernames = new Map<string, string>();
  // Once a login doesn't fit, nor does any after it, so they are counted without asking again.
  let full = false;
  const notSaved: VaultImportResult["notSaved"] = [];
  const skip = (index: number, reason: VaultImportReason) => {
    skipped[reason]++;
    notSaved.push({ index, reason });
  };
  try {
    for (const [index, row] of input.rows.entries()) {
      // Read as a site the way the app reads an export, so the same site is found already saved.
      const origin = vaultImportOrigin(row.origin);
      if (!origin) skip(index, "notHttps");
      else if (!row.password) skip(index, "noPassword");
      else if (full) skip(index, "limit");
      else {
        const destination = { origin, auth: { type: "login" as const } };
        try {
          const plaintext = importedLoginValue(vaultImportLogin(row));
          const base = row.title || defaultVaultItemTitle(destination, plaintext);
          await createVaultItem(deps, scope, base, "login", (item) =>
            storeBotSecret({
              prisma: deps.prisma,
              secretStore: deps.secrets,
              scope,
              destination: { ...destination, name: item },
              plaintext,
              title: row.title,
              createOnly: true,
              newLoginOnly: usernames,
              expectedDefaultVault: input.scope === undefined ? vault : undefined,
            }),
          );
          added++;
          await recordSecurityEvent({
            type: "credential.created",
            userId: actor.userId,
            spaceId: actor.spaceId,
            metadata: { procedure: "vault.import", kind: "vault_credential", scope: vault },
          });
        } catch (error) {
          if (error instanceof LoginAlreadySavedError) skip(index, "duplicate");
          else if (error instanceof VaultFullError) {
            full = true;
            skip(index, "limit");
          }
          // No login can be saved here, or a saved one may be this one and can't be read for now:
          // stop, as a retry is safe.
          else if (error instanceof SpaceVaultNotInUseError || error instanceof VaultRetryError)
            throw error;
          else if (error instanceof VaultItemRefusedError) skip(index, "invalid");
          else throw error;
        }
      }
    }
  } finally {
    if (added) await vaultChanged(deps, actor.userId);
  }
  return { added, skipped, notSaved };
}

async function vaultItemDto(
  deps: RouterDeps,
  scope: ReturnType<typeof vaultScope>,
  name: string,
): Promise<BotSecretMetadata> {
  const [row] = await listVaultItems(deps.prisma, deps.secrets, scope, name);
  if (!row) throw new ClientError("CONFLICT", "Credential was not saved");
  return botSecretMetadataDto(row);
}

export function botSecretMetadataDto(
  row: Awaited<ReturnType<typeof listVaultItems>>[number],
): BotSecretMetadata {
  const policy = VaultPolicy.catch("allow").parse(row.policy);
  // Unreadable or no-longer-storable destinations become auth:null so the owner UI stays remove-only.
  const parsed = BotSecretAuth.safeParse(row.auth);
  let auth: BotSecretMetadata["auth"] = null;
  if (parsed.success) {
    try {
      normalizeSecretDestination({ name: row.name, origin: row.origin, auth: parsed.data });
      auth = parsed.data;
    } catch {
      auth = null;
    }
  }
  return {
    name: row.name,
    origin: row.origin,
    auth,
    title: row.title,
    note: row.note,
    ...(row.preview ? { preview: row.preview } : {}),
    policy,
    allBots: row.allBots,
    botIds: row.botIds,
    ...(auth?.type === "login" ? { alsoOn: row.alsoOn ?? [] } : {}),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}
