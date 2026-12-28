import { t } from "@lingui/core/macro";
import type {
  ActionApprovalRule,
  emailAddressListIssue,
  ToolApprovalValue,
} from "@rakazo/contracts";
import {
  ALWAYS_ALLOW_BATCH_LABEL,
  ALWAYS_ALLOW_COMMANDS_LABEL,
  ANY_SITE_RULE_VALUE,
} from "@rakazo/contracts";
import type { AppPermissionTool } from "@rakazo/core";
import {
  approvalRuleLabel,
  appToolLabel,
  appToolPermissionActions,
  appToolPermissionChoices,
  groupAppPermissionTools,
} from "@rakazo/core";

export function commandApprovalTitle(text: string): string | undefined {
  if (text === "Allow Shell?") return t`Allow the assistant to run this command?`;
}

export function commandApprovalSummary(detail: string): string {
  const folder = /^Command: mkdir (?:-p )?([a-zA-Z0-9_][a-zA-Z0-9_./-]*)$/u.exec(
    detail.trim(),
  )?.[1];
  return folder
    ? t`The assistant will create the folder ${folder}.`
    : t`The assistant will run the command below.`;
}

export function commandApprovalDetail(detail: string): string {
  return detail.replace(/^Command: /mu, () => `${t`Command`}: `);
}

export function emailAddressIssueLabel(issue: ReturnType<typeof emailAddressListIssue>) {
  switch (issue?.kind) {
    case "required":
      return t`Enter an email address.`;
    case "separator":
      return t`Separate email addresses with commas and delete any extra commas.`;
    case "limit":
      return t`Remove some email addresses and try again.`;
    case "address": {
      const { address } = issue;
      return t`Check the email address “${address}”.`;
    }
    default:
      return undefined;
  }
}

export function alwaysAllowActionLabel(label: string, site?: string, command = false): string {
  // The card's title names the site, and the short label keeps the buttons on one line.
  if (label === "Allow recipients for this bot") return t`Allow recipients for this bot`;
  if (site) return t`Always allow`;
  if (label === ALWAYS_ALLOW_BATCH_LABEL) return t`Always allow these tools`;
  if (label === ALWAYS_ALLOW_COMMANDS_LABEL) return t`Always allow these commands`;
  if (label.startsWith("Always allow ") && label !== "Always allow this tool") {
    if (!command) return label;
    const name = label.slice("Always allow ".length);
    return t`Always allow the ${name} command`;
  }
  return t`Always allow this tool`;
}

/** The approval answer that saves an Always allow for every site. */
export function allowEverySiteLabel(): string {
  return t`Allow every site`;
}

/** A saved rule's name in the approval settings. */
export function approvalRuleTitle(
  rule: ActionApprovalRule,
  labelTool?: (name: string) => string,
): string {
  if (rule.matchKind === "site" && rule.matchValue === ANY_SITE_RULE_VALUE) return t`Every site`;
  return approvalRuleLabel(rule, labelTool);
}

export function toolApprovalSource(source: string, provider?: string) {
  return provider
    ? t`${source} · Approval required by ${provider}`
    : t`Approval requested by ${source}`;
}

/** Keep broad grants and denial unmistakable even when a server supplies misleading labels. */
export function toolApprovalLabel(value: ToolApprovalValue) {
  switch (value) {
    case "ALLOW_ONCE":
      return t`Allow once`;
    case "ALLOW_TOOL_ALWAYS":
      return t`Always allow this tool`;
    case "DENY_ONCE":
      return t`Deny`;
    case "ALLOW_RESOURCE_ALWAYS":
      return t`Always allow for these items`;
    case "ALLOW_OWNER_ALWAYS":
      return t`Always allow for these owners`;
    case "ALLOW_AUDIENCE_ALWAYS":
      return t`Always allow for these recipients`;
  }
}

export function appToolPermissions(
  permissions: Parameters<typeof appToolPermissionActions>[0],
  tools: readonly AppPermissionTool[],
  slug: string,
) {
  const { rules, save, onFailed } = appToolPermissionActions(permissions);
  const labels = {
    default: t`Default`,
    always_allow: t`Allow`,
    require_approval: t`Ask`,
    deny: t`Block`,
  };
  const { reads, other } = groupAppPermissionTools(tools);
  return {
    options: appToolPermissionChoices(permissions.data?.mode, permissions.data?.awayMode).map(
      ({ permission, disabled }) => ({
        value: permission,
        label: labels[permission],
        disabled,
      }),
    ),
    groups: [
      { key: "reads" as const, title: t`Reads`, tools: reads },
      { key: "other" as const, title: t`Other actions`, tools: other },
    ].filter((group) => group.tools.length > 0),
    compactTools: [...other, ...reads],
    toolInfo(tool: AppPermissionTool) {
      const key = tool.approvalKey;
      return {
        key,
        label: appToolLabel(tool.name, slug),
        description: tool.description !== tool.name ? tool.description : undefined,
        value: (key && rules.get(key.toLowerCase())?.effect) || ("default" as const),
      };
    },
    save,
    onFailed,
  };
}
