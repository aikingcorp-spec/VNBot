// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import { clearTrialLimitCase, exemptTrialStarts } from "@rakazo/db";
import { trialNetwork } from "../../../billing/enterprise/trial-start.js";
import type { AdminCommand } from "../admin-command.js";
import { AdminCommandError } from "../admin-command.js";

const referencePattern = /^[a-f0-9]{14}$/;

export const clearTrialLimitCommand: AdminCommand = {
  path: ["trial", "clear"],
  usage: "<support-reference>",
  flags: [],
  parse(args) {
    const [reference] = args;
    if (args.length !== 1 || !reference || !referencePattern.test(reference)) return null;
    return async ({ prisma }) => {
      if (!(await clearTrialLimitCase(prisma, reference)))
        throw new AdminCommandError("Trial refusal was not found or has expired.");
      return { text: "Trial refusal cleared for this account.", json: { cleared: true } };
    };
  },
};

export const exemptTrialLimitCommand: AdminCommand = {
  path: ["trial", "exempt"],
  usage: "<device|recognized|network> <support-reference|public-network-address> <trials> <hours>",
  flags: [],
  parse(args) {
    const [layer, target, trialsArg, hoursArg] = args;
    const trials = Number(trialsArg);
    const hours = Number(hoursArg);
    if (
      args.length !== 4 ||
      (layer !== "device" && layer !== "recognized" && layer !== "network") ||
      !target ||
      !Number.isSafeInteger(trials) ||
      trials < 1 ||
      trials > 1000 ||
      !Number.isSafeInteger(hours) ||
      hours < 1 ||
      hours > 30 * 24
    )
      return null;
    return async ({ prisma }) => {
      const reference = referencePattern.test(target) ? target : undefined;
      const networkKey = !reference && layer === "network" ? trialNetwork(target)?.key : undefined;
      if (!reference && !networkKey)
        throw new AdminCommandError("Enter a support reference or a public network address.");
      const expiresAt = new Date(Date.now() + hours * 3_600_000);
      if (!(await exemptTrialStarts(prisma, { layer, reference, networkKey, expiresAt, trials })))
        throw new AdminCommandError("No matching trial refusal was found for this limit.");
      return {
        text: `Trial exemption saved for ${trials} starts until ${expiresAt.toISOString()}.`,
        json: { layer, trials, expiresAt: expiresAt.toISOString() },
      };
    };
  },
};
