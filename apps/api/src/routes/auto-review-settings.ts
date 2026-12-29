import { SecretStoreUnavailableError } from "@rakazo/adapter-kit";
import {
  effectiveModelRole,
  findConnectedModelCredential,
  hasHostedModelCredits,
  isAutoReviewCheckerConfigured,
  mainProviderReviewModel,
  validateCreditOfferingChoice,
} from "@rakazo/adapters";
import type { ActionApprovalRule, Actor, SettingsScope } from "@rakazo/contracts";
import { approvalModeFromPreference, effectiveAwayMode } from "@rakazo/core";
import { findAutoReviewPreference } from "@rakazo/db";
import type { RouterDeps } from "../router.js";

export const defaultAutoReviewPreference = { enabled: true, skipApprovals: false, awayMode: null };

export function approvalRuleDto(row: {
  id: string;
  effect: string;
  matchKind: string;
  matchValue: string;
  createdAt: Date;
}): ActionApprovalRule {
  return {
    id: row.id,
    effect: row.effect as ActionApprovalRule["effect"],
    matchKind: row.matchKind as ActionApprovalRule["matchKind"],
    matchValue: row.matchValue,
    createdAt: row.createdAt.toISOString(),
  };
}

export async function loadAutoReviewSettings(
  deps: RouterDeps,
  actor: Actor,
  scope?: SettingsScope,
) {
  const [role, preference] = await Promise.all([
    // The account page judges the account's approval model; a Space, the one that applies there.
    effectiveModelRole(
      deps.prisma,
      actor,
      "approval",
      { env: process.env, includedApproval: deps.billing?.modelCreditsEnabled === true },
      scope === "account" ? "account" : undefined,
    ),
    findAutoReviewPreference(deps.prisma, actor, scope),
  ]);
  const stored = preference ?? defaultAutoReviewPreference;
  const mode = approvalModeFromPreference(stored);
  const settings = { ...stored, mode, awayMode: effectiveAwayMode(mode, stored.awayMode) };
  const deploymentChecker = role.primarySource === "deployment" ? role.primary : null;
  const memberChoices = [
    ...(deploymentChecker || !role.primary ? [] : [role.primary]),
    ...role.backups,
  ];
  const environmentAvailable = isAutoReviewCheckerConfigured({
    env: process.env,
    checker: deploymentChecker
      ? { provider: deploymentChecker.provider, model: deploymentChecker.modelId }
      : undefined,
  });
  // Without a member's own reviewer, runs check with the small model of their main provider.
  const mainProviderReviewerAvailable = async () =>
    role.primarySource !== "member" &&
    Boolean(
      await mainProviderReviewModel(
        { prisma: deps.prisma, secretStore: deps.secrets },
        actor,
        scope === "account" ? "account" : undefined,
      ).catch((error: unknown) => {
        if (error instanceof SecretStoreUnavailableError) return null;
        throw error;
      }),
    );
  const hasChoiceCredential = (choice: {
    provider: string;
    modelId: string;
    credentialId?: string;
  }) =>
    findConnectedModelCredential(
      deps.prisma,
      deps.secrets,
      actor,
      choice.provider,
      choice.modelId,
      {
        credentialId: choice.credentialId,
        actorOnly: scope === "account",
      },
    );
  if (memberChoices.length === 0) {
    // The deployment's checker runs on its own configuration, hosted credits, or a connection that can serve it.
    const requiredUserProvider =
      environmentAvailable || !deploymentChecker || deploymentChecker.provider === "scripted"
        ? null
        : deploymentChecker.provider;
    const [credential, hostedCredits] = requiredUserProvider
      ? await Promise.all([
          hasChoiceCredential({
            provider: requiredUserProvider,
            modelId: deploymentChecker!.modelId,
          }),
          hasHostedModelCredits(deps.prisma, actor, requiredUserProvider),
        ])
      : [null, false];
    return {
      ...settings,
      checkerAvailable:
        environmentAvailable ||
        Boolean(credential) ||
        hostedCredits ||
        (await mainProviderReviewerAvailable()),
    };
  }
  const connections = await Promise.all(memberChoices.map(hasChoiceCredential));
  const checkerAvailable =
    connections.some(Boolean) ||
    (
      await Promise.all(
        memberChoices.map((choice) =>
          choice.creditOfferingId
            ? validateCreditOfferingChoice(
                deps.prisma,
                deps.secrets,
                actor,
                choice.provider,
                choice.modelId,
                choice.creditOfferingId,
              )
            : false,
        ),
      )
    ).some(Boolean) ||
    (deploymentChecker !== null && environmentAvailable) ||
    (
      await Promise.all(
        [...new Set(memberChoices.map((choice) => choice.provider))].map((provider) =>
          hasHostedModelCredits(deps.prisma, actor, provider),
        ),
      )
    ).some(Boolean) ||
    (await mainProviderReviewerAvailable());
  return { ...settings, checkerAvailable };
}
