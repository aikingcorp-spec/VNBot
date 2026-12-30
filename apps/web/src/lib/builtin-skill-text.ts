import { t } from "@lingui/core/macro";
import type { AgentSkillCatalogEntry, PluginMarketplaceEntry } from "@rakazo/contracts";

/** What a built-in skill is called where skills are listed; bots know it by its own name. */
export function skillName(skill: Pick<AgentSkillCatalogEntry, "name" | "source">) {
  if (skill.source !== "builtin") return skill.name;
  switch (skill.name) {
    case "Interrogate":
      return t`Find the weak spots`;
    case "VNBot":
      return t`Ask about VNBot`;
    case "Grill Me":
      return t`Think a plan through`;
    default:
      return skill.name;
  }
}

/** The suggested packs, which the catalog names in English. */
export function packName(pack: Pick<PluginMarketplaceEntry, "name" | "displayName">) {
  switch (pack.name) {
    case "find-skills":
      return t`Find more skills`;
    case "find-a-domain":
      return t`Find a website address`;
    case "last30days":
      return t`What people said in the last 30 days`;
    default:
      return pack.displayName;
  }
}

export function packDescription(pack: Pick<PluginMarketplaceEntry, "name" | "description">) {
  switch (pack.name) {
    case "find-skills":
      return t`Look for a ready-made skill for your work, or write one of your own.`;
    case "find-a-domain":
      return t`See which addresses are free and compare what they cost.`;
    case "last30days":
      return t`Gather what is said about a topic on Reddit, X, YouTube and other places.`;
    default:
      return pack.description;
  }
}

/** Built-in skill descriptions come from the server in English; show them in the chosen language. */
export function skillDescription(
  skill: Pick<AgentSkillCatalogEntry, "name" | "source" | "description">,
) {
  if (skill.source !== "builtin") return skill.description;
  switch (skill.name) {
    case "Interrogate":
      return t`Looks for what could go wrong in a plan or a piece of work. It only reports and changes nothing.`;
    case "VNBot":
      return t`Looks up the VNBot guide and answers how to do something.`;
    case "Grill Me":
      return t`Asks you one question at a time until your plan is clear.`;
    default:
      return skill.description;
  }
}
