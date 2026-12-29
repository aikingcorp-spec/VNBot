import type { AgentRunModel, AgentRunRequest } from "@rakazo/adapter-kit";
import { isModelCredentialRejected } from "@rakazo/adapter-kit";
import type { ModelRoleChoice, ModelRoleSettings } from "@rakazo/contracts";
import {
  AI_CONSENT_REQUIRED,
  creditOfferingFromConnectionId,
  modelRoleConnectionId,
} from "@rakazo/contracts";
import {
  HOSTED_MODEL_CREDITS_REQUIRED_ERROR,
  isTimeoutError,
  MISSING_MODEL_RUN_ERROR,
  MODEL_ACCESS_REQUIRED_RUN_ERROR,
  MODEL_SIGN_IN_EXPIRED_ERROR,
} from "@rakazo/core";
import { memberHasModelAccess } from "@rakazo/db";
import { getLogger } from "@rakazo/logging";
import { HostedModelCreditsRequiredError } from "../../models/credits/model-credit-observer.js";
import type { SavedDeploymentModel } from "../../models/deployment-model.js";
import {
  restoredModelsIncludeDeclinedRecipient,
  withoutDeclinedModels,
} from "../../models/model-ai-recipient.js";
import { MODEL_PROVIDER_NOT_ALLOWED_ERROR } from "../../models/model-provider-allowlist.js";
import type { DeploymentModelDefaults } from "../../models/model-roles.js";
import {
  effectiveModelRole,
  ORGANIZATION_MODEL_CONNECTION_PREFIX,
  withModelDefaults,
} from "../../models/model-roles.js";
import { UNAVAILABLE_MODEL_FOR_AUTH_MESSAGE } from "../../runtime/pi/models/pi-catalog-availability.js";
import { isRetiredModelCredentialError } from "../../runtime/pi/models/pi-oauth.js";
import type { ExecutorDeps } from "../executor/executor-deps.js";
import {
  isTerminalModelSetupError,
  modelCreditBillingEnabled,
  modelSetupFailureReason,
  resolveConnectedModelKey,
  resolveModelKey,
} from "./run-model.js";

const backupRefusals: Record<string, { message: string; accountFailure: boolean }> = {
  consent_required: { message: AI_CONSENT_REQUIRED, accountFailure: false },
  credits_required: { message: HOSTED_MODEL_CREDITS_REQUIRED_ERROR, accountFailure: true },
  credit_connection_unavailable: { message: MODEL_ACCESS_REQUIRED_RUN_ERROR, accountFailure: true },
  credential_retired: { message: MODEL_SIGN_IN_EXPIRED_ERROR, accountFailure: true },
  credential_rejected: { message: MODEL_SIGN_IN_EXPIRED_ERROR, accountFailure: true },
  connection_gone: { message: MISSING_MODEL_RUN_ERROR, accountFailure: true },
  provider_not_allowed: { message: MODEL_PROVIDER_NOT_ALLOWED_ERROR, accountFailure: false },
  model_unavailable_for_auth: {
    message: UNAVAILABLE_MODEL_FOR_AUTH_MESSAGE,
    accountFailure: false,
  },
};

/** The run's backup models, loaded once, and the first of them that starts. */
export function runModelBackups(
  deps: ExecutorDeps,
  run: { id: string; userId: string; spaceId: string; modelPinned: boolean },
  defaults: DeploymentModelDefaults,
  disableBackups: boolean,
  registerSecrets: (values: string[]) => void,
  fixedPrimaryConnection = false,
  mainRole?: ModelRoleSettings,
) {
  let backupChoices: Promise<ModelRoleChoice[]> | undefined;
  // A fixed primary connection must not silently switch to an account backup.
  const load = () =>
    (backupChoices ??=
      disableBackups || fixedPrimaryConnection
        ? Promise.resolve([])
        : (mainRole
            ? Promise.resolve(withModelDefaults(mainRole, "main", defaults))
            : effectiveModelRole(deps.prisma, run, "main", defaults, undefined, true)
          )
            .then((role) => withoutDeclinedModels(deps, run, role.backups, "main-backup"))
            .catch((error: unknown) => {
              getLogger().warn("Backup models could not be loaded", {
                runId: run.id,
                reason: isTimeoutError(error) ? "timeout" : "load_failed",
                error,
              });
              return [];
            }));
  // Backups that could not start here are not offered again once the model runs.
  const unavailable = new Set<ModelRoleChoice>();
  let refusal: { message: string; accountFailure: boolean } | undefined;
  // A main model with no connection, or whose provider refused its sign-in, runs on the
  // first backup that starts. A pinned run asked for its model and keeps it.
  const startOnBackup = async (primary?: {
    provider?: string | null;
    id?: string | null;
    reason?: string;
  }) => {
    if (run.modelPinned) return undefined;
    const skippedBackupReasons: string[] = [];
    for (const choice of await load()) {
      try {
        const backup = await resolveConnectedModelKey(
          deps,
          run,
          choice.provider,
          choice.modelId,
          registerSecrets,
          true,
          modelRoleConnectionId(choice),
          "main-backup",
        );
        getLogger().warn("model.primary_unavailable.backup_used", {
          runId: run.id,
          "model.provider": choice.provider,
          "model.id": choice.modelId,
          ...(primary?.provider ? { "primary_model.provider": primary.provider } : {}),
          ...(primary?.id ? { "primary_model.id": primary.id } : {}),
          reason: primary?.reason ?? "primary_unavailable",
          ...(skippedBackupReasons.length
            ? { skippedBackups: skippedBackupReasons.length, skippedBackupReasons }
            : {}),
        });
        return {
          provider: choice.provider,
          id: choice.modelId,
          credential: backup.credential,
          thinkingLevel: (choice.thinkingLevel ??
            null) as AgentRunRequest["model"]["thinkingLevel"],
          resolved: backup.resolved,
        };
      } catch (error) {
        const reason = modelSetupFailureReason(error);
        skippedBackupReasons.push(reason);
        refusal ??= backupRefusals[reason];
        unavailable.add(choice);
      }
    }
    if (skippedBackupReasons.length) {
      getLogger().warn("model.backups_unavailable", { runId: run.id, skippedBackupReasons });
    }
    return undefined;
  };
  return { load, unavailable, startOnBackup, refusal: () => refusal };
}

/**
 * The model a run starts on: its selected model, else the first backup that starts. Returns the
 * failure to record on the run when none can start; a credential refusal worth retrying throws.
 */
export async function startRunModel(
  deps: ExecutorDeps,
  run: { userId: string; spaceId: string },
  selected: {
    provider: string | null | undefined;
    id: string | null | undefined;
    credential: Awaited<ReturnType<typeof resolveConnectedModelKey>>["credential"];
    thinkingLevel: AgentRunRequest["model"]["thinkingLevel"];
    connectionId?: string;
    fixedPersonalConnection?: boolean;
    adminSettings?: SavedDeploymentModel | null;
  },
  restored: { main: AgentRunModel; computer?: AgentRunModel } | undefined,
  backups: ReturnType<typeof runModelBackups>,
  registerSecrets: (values: string[]) => void,
) {
  if (restored && (await restoredModelsIncludeDeclinedRecipient(deps.prisma, run, restored))) {
    return { failure: { message: AI_CONSENT_REQUIRED, accountFailure: false } };
  }
  const pinned = restored?.main;
  const modelAccessDenied = async () =>
    (selected.adminSettings?.prepaidPlansEnabled || (await modelCreditBillingEnabled(deps))) &&
    !(await memberHasModelAccess(deps.prisma, run));
  let start: Awaited<ReturnType<typeof backups.startOnBackup>>;
  let primaryFailure = { message: MISSING_MODEL_RUN_ERROR, accountFailure: true };
  let primaryReason = "no_primary_model";
  let retryPrimary: unknown;
  if (selected.provider && selected.id) {
    const connectionId = pinned?.connectionId ?? selected.connectionId;
    if (
      !connectionId?.startsWith(ORGANIZATION_MODEL_CONNECTION_PREFIX) &&
      (await modelAccessDenied())
    ) {
      return { failure: { message: MODEL_ACCESS_REQUIRED_RUN_ERROR, accountFailure: true } };
    }
    try {
      start = {
        provider: selected.provider,
        id: selected.id,
        credential: selected.credential,
        thinkingLevel: selected.thinkingLevel,
        resolved: pinned
          ? {
              ...pinned,
              connectionId: pinned.connectionId,
              apiKey: pinned.apiKey,
              callObserver: pinned.callObserver,
              oauth: pinned.oauth?.credential,
              persistOAuth: pinned.oauth?.persist,
              refreshOAuth: pinned.oauth?.refresh,
              retireOAuth: pinned.oauth?.retire,
              redact: [],
            }
          : await resolveModelKey(
              deps,
              run.userId,
              run.spaceId,
              selected.credential,
              selected.provider,
              selected.id,
              registerSecrets,
              {
                adminSettings: selected.adminSettings,
                connectionId: selected.connectionId,
                fixedPersonalConnection: selected.fixedPersonalConnection,
                creditOfferingId: creditOfferingFromConnectionId(selected.connectionId),
                requireStoredSecret: Boolean(
                  selected.connectionId && !creditOfferingFromConnectionId(selected.connectionId),
                ),
              },
            ),
      };
    } catch (error) {
      // An incompatible saved model or a dead (already retired) credential is a
      // configuration error: record it on the run rather than retrying setup.
      const terminal = isTerminalModelSetupError(error);
      if (!terminal && !isModelCredentialRejected(error)) throw error;
      primaryReason = modelSetupFailureReason(error);
      primaryFailure = {
        message: error instanceof Error ? error.message : "Connect the provider again.",
        accountFailure:
          error instanceof HostedModelCreditsRequiredError || isRetiredModelCredentialError(error),
      };
      if (!terminal) retryPrimary = error;
    }
  } else if (await modelAccessDenied()) {
    return { failure: { message: MISSING_MODEL_RUN_ERROR, accountFailure: true } };
  }
  const backupReason = start ? undefined : primaryReason;
  if (!selected.fixedPersonalConnection)
    start ??= await backups.startOnBackup({
      provider: selected.provider,
      id: selected.id,
      reason: primaryReason,
    });
  if (!start) {
    const backupRefusal = backups.refusal();
    if (backupRefusal) return { failure: backupRefusal };
    if (retryPrimary) throw retryPrimary;
    return { failure: primaryFailure };
  }
  return {
    start: {
      ...start,
      backupReason,
      resolved: { ...start.resolved, fixedPersonalConnection: selected.fixedPersonalConnection },
    },
  };
}
