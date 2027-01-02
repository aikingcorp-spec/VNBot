import type { CollectionField, CollectionRecord } from "@rakazo/contracts";
import { foldVietnameseSearch, matchesSearchQuery } from "@rakazo/core";

/** The choices a query names by label; a record stores only their ids. */
function matchingChoices(fields: readonly CollectionField[], query: string) {
  return fields.flatMap((field) =>
    field.type === "select" || field.type === "multi_select"
      ? (field.options ?? [])
          .filter((option) => matchesSearchQuery(query, option.label))
          .map((option) => ({ fieldId: field.id, optionId: option.id }))
      : [],
  );
}

const searchWords = (text: string) =>
  foldVietnameseSearch(text.normalize("NFC")).match(/[\p{L}\p{N}]+/gu) ?? [];

/** The record's words, without accents; only of `fieldIds` when given, for someone who sees no more. */
function recordText(record: CollectionRecord, fieldIds?: readonly string[]): string {
  const values = Object.entries(record.values).flatMap(([field, value]) =>
    fieldIds && !fieldIds.includes(field) ? [] : Array.isArray(value) ? value : [value],
  );
  const keys = fieldIds ? [] : record.keys.map((key) => key.value);
  const words = [...values, ...keys].filter((item) => ["string", "number"].includes(typeof item));
  return ` ${words.join(" ").toLowerCase()} ${searchWords(words.join(" ")).join(" ")}`;
}

export function recordSearch(
  fields: CollectionField[],
  query: string,
  fieldIds?: readonly string[],
) {
  const choices = matchingChoices(
    fields.filter((field) => !fieldIds || fieldIds.includes(field.id)),
    query,
  );
  const words = [...new Set(searchWords(query))];
  const wanted = words.length ? words.map((word) => ` ${word}`) : [query.toLowerCase()];
  return {
    choiceIds: [...new Set(choices.map((choice) => choice.optionId))],
    score(record: CollectionRecord) {
      const text = recordText(record, fieldIds);
      if (
        text.includes(query.toLowerCase()) ||
        choices.some(({ fieldId, optionId }) => [record.values[fieldId]].flat().includes(optionId))
      )
        return 1;
      return wanted.filter((word) => text.includes(word)).length / wanted.length;
    },
  };
}
