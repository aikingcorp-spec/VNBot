import type { ModelCatalogEntry } from "@rakazo/contracts";
import { listSearch } from "../primitives/list-search.js";
import type { ChatModelChoice } from "./model-providers.js";
import { visibleModelLabel } from "./model-providers.js";

// Keep pasted server text searchable alongside the whitespace shown by the picker.
export const modelCatalogSearchText = (entry: ModelCatalogEntry) => [
  entry.label,
  visibleModelLabel(entry.label),
  entry.id,
  entry.providerName ?? entry.provider,
];

export const modelChoiceSearchText = (choice: ChatModelChoice) => [
  choice.label,
  visibleModelLabel(choice.label),
  choice.modelId,
  choice.provider,
  choice.provider ? choice.providerLabel : undefined,
];

/**
 * Match a choice by label, model id, provider id, or (for a model that names its provider) the
 * provider's display name; a blank query keeps every choice. A choice without a provider only
 * uses providerLabel as a section heading, so that heading is not searched.
 */
export function filterModelChoices<C extends ChatModelChoice>(
  choices: readonly C[],
  query: string,
): readonly C[] {
  return listSearch(choices, query, { text: modelChoiceSearchText }).visible;
}
