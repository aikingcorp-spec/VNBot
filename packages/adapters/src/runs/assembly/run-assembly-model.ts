import { approvedModelCreditOffering } from "../../model-credits/offerings.js";
import { resolveDeploymentModel } from "../../models/deployment-model.js";
import {
  memberHoldsUnspentCreditGrant,
  ORGANIZATION_MODEL_CONNECTION_PREFIX,
  selectConfiguredModel,
} from "../../models/model-roles.js";
import {
  PINNED_PROVIDER_NOT_CONNECTED,
  pinnedModelCredentialError,
} from "../../models/model-selection.js";
import { backOffRoutineAfterAccountError } from "../../routines/routine-backoff.js";
import { pauseRoutineAfterRepeatedFailures } from "../../routines/routine-failure-pause.js";
import type { RunHold } from "../lifecycle/run-attempt.js";
import { failRunBeforeTurn } from "../lifecycle/run-lifecycle.js";
import { runtimeFallbackModel } from "../turn/run-model.js";
import { runModelBackups, startRunModel } from "../turn/run-model-start.js";
import type { RunRecords, SavedTurn } from "./run-assembly-records.js";

/** Undefined when the run cannot start its model: it was failed instead of starting a turn. */
export async function startTurnModel(
  hold: RunHold,
  parts: { saved: SavedTurn; records: RunRecords },
) {
  const { deps, run, runId, workerId, fence, attempt, secrets: runSecrets } = hold;
  const { pinnedTurnFailure, pinnedTurnModels } = parts.saved;
  const { bot, main, modelChoice, modelLocked, lockedTurnError, overrideCredential, settings } =
    parts.records;
  const runDeployment = deps.deploymentModelConfigured ? resolveDeploymentModel() : null;
  const billingEnabled = deps.billingEnabled ?? settings?.modelCreditsEnabled === true;
  const defaults = {
    settings,
    deployment: runDeployment,
    unspentCreditGrant: billingEnabled && (await memberHoldsUnspentCreditGrant(deps.prisma, run)),
  };
  const runtimeFallback = runtimeFallbackModel(deps.runtime);
  const pinError =
    !pinnedTurnModels &&
    (run.modelPinned || modelLocked) &&
    !(
      billingEnabled &&
      (modelChoice.modelProvider === runDeployment?.provider ||
        (modelChoice.modelProvider &&
          modelChoice.modelId &&
          approvedModelCreditOffering(modelChoice.modelProvider, modelChoice.modelId)))
    )
      ? pinnedModelCredentialError(modelChoice, overrideCredential)
      : undefined;
  const selected = pinnedTurnModels
    ? {
        provider: pinnedTurnModels.main.provider,
        id: pinnedTurnModels.main.id,
        thinkingLevel: pinnedTurnModels.main.thinkingLevel,
        credential: null,
        connectionId: pinnedTurnModels.main.connectionId,
        fixedPersonalConnection: pinnedTurnModels.main.fixedPersonalConnection,
      }
    : selectConfiguredModel({
        override: modelChoice,
        overrideCredential,
        main,
        hostedProvider: billingEnabled ? resolveDeploymentModel().provider : undefined,
        defaults,
      });
  const selectedProvider = selected.provider ?? runtimeFallback?.provider;
  const selectedModelId = selected.id ?? runtimeFallback?.id;
  // A missing or refused connection of the user's own fails every scheduled run alike.
  const failRunBeforeModel = async (message: string, accountFailure = false) => {
    const failed = await failRunBeforeTurn(
      deps,
      run,
      bot.name,
      { attemptId: attempt.id, workerId, fence },
      message,
    );
    if (failed && run.trigger === "routine" && run.routineId) {
      const ref = { routineId: run.routineId, userId: run.userId };
      if (accountFailure) await backOffRoutineAfterAccountError(deps, ref);
      // The model setup the user chose cannot start, which only they can change.
      await pauseRoutineAfterRepeatedFailures(deps, {
        ...ref,
        spaceId: run.spaceId,
        botId: run.botId,
      });
    }
  };
  if (pinnedTurnFailure || lockedTurnError) {
    await failRunBeforeModel((pinnedTurnFailure ?? lockedTurnError)!, !lockedTurnError);
    return;
  }
  if (pinError) {
    await failRunBeforeModel(pinError, pinError === PINNED_PROVIDER_NOT_CONNECTED);
    return;
  }
  if (
    !pinnedTurnModels &&
    (run.modelPinned || modelLocked) &&
    (selected.provider !== modelChoice.modelProvider || selected.id !== modelChoice.modelId)
  ) {
    await failRunBeforeModel(PINNED_PROVIDER_NOT_CONNECTED, true);
    return;
  }
  const scripted = deps.runtime.describe().capabilities.scripted;
  const registerRunSecrets = (values: string[]) => runSecrets.push(...values);
  const explicitModelPicker =
    run.trigger === "user" && !parts.records.thread.groupId && parts.records.composerModelPicker;
  const backups = runModelBackups(
    deps,
    { ...run, modelPinned: run.modelPinned || modelLocked },
    defaults,
    scripted,
    registerRunSecrets,
    modelLocked ||
      explicitModelPicker ||
      selected.fixedPersonalConnection ||
      selected.connectionId?.startsWith(ORGANIZATION_MODEL_CONNECTION_PREFIX),
    parts.records.mainRole,
  );
  const started = await startRunModel(
    { ...deps, billingEnabled },
    run,
    {
      provider: selectedProvider,
      id: selectedModelId,
      credential: selected.credential,
      connectionId: selected.connectionId,
      fixedPersonalConnection: selected.fixedPersonalConnection,
      adminSettings: settings,
      thinkingLevel: selected.thinkingLevel,
    },
    pinnedTurnModels,
    backups,
    registerRunSecrets,
  );
  if (started.failure) {
    await failRunBeforeModel(started.failure.message, started.failure.accountFailure);
    return;
  }
  const {
    provider: runModelProvider,
    id: runModelId,
    credential,
    thinkingLevel,
    resolved,
  } = started.start;
  runSecrets.push(...resolved.redact);
  // A pin stays as it was created. Unpinned runs still record the model they
  // used; modelPinned is what keeps that record from becoming the next choice.
  // Start the write now and await it before opening the model stream so it overlaps later reads.
  const recordModelWrite: Promise<void> = !run.modelPinned
    ? deps.prisma.run
        .updateMany({
          where: { id: runId, status: "running", leaseOwner: workerId, leaseFence: fence },
          data: {
            modelProvider: runModelProvider,
            modelId: runModelId,
            // A fresh start drops what an earlier attempt's backup left; a start on a backup
            // records its reason again, and a restored turn keeps the one it was saved with.
            ...(run.backupReason && !pinnedTurnModels ? { backupReason: null } : {}),
          },
        })
        .then(() => undefined)
    : Promise.resolve();
  return {
    scripted,
    backupReason: started.start.backupReason,
    backups,
    runModelProvider,
    runModelId,
    credential,
    thinkingLevel,
    resolved,
    recordModelWrite,
  };
}

export type StartedTurnModel = NonNullable<Awaited<ReturnType<typeof startTurnModel>>>;
