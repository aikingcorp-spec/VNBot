import { Trans, useLingui } from "@lingui/react/macro";
import {
  connectedModelChoices,
  connectionForModelChoice,
  modelDefaultThinkingLevel,
  modelThinkingLevels,
  parseModelOptionKey,
} from "@rakazo/core";
import { localizeModelEntry } from "@rakazo/i18n/model-provider";
import { thinkingLevelLabel } from "@rakazo/i18n/thinking-level";
import {
  Button,
  Checkbox,
  Field,
  FieldLabel,
  OptionSelect,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Switch,
} from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { SlidersHorizontal } from "lucide-react";
import { useSpaceQueries } from "../../../lib/query/query";
import type { RoutineDraftState } from "../../../lib/routines/routine-draft";
import { useMemberLimits } from "../../../lib/spaces/space-policy";

/** The advanced popover that picks a model and thinking level for this routine. */
export function RoutineModelSettings({
  draft,
  onChange,
  fieldId,
  messagingApp,
  computerOffered = false,
}: {
  draft: RoutineDraftState;
  onChange: (next: RoutineDraftState) => void;
  fieldId: string;
  messagingApp?: string;
  /** The viewer owns the routine and its bot and has a computer paired. */
  computerOffered?: boolean;
}) {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const credentials = useQuery(queries.models.credentials.queryOptions()).data ?? [];
  const catalog = (useQuery(queries.models.list.queryOptions()).data ?? []).map(localizeModelEntry);
  // The Space runs every routine on this model; the saved one applies again once it is unlocked.
  const locked = useMemberLimits().model;
  const lockedLabel =
    locked &&
    (catalog.find((entry) => entry.provider === locked.provider && entry.id === locked.modelId)
      ?.label ??
      locked.modelId);
  const modelOptions = connectedModelChoices(credentials, catalog, { connectedOnly: true });
  const selectedModel = draft.modelKey ? parseModelOptionKey(draft.modelKey) : null;
  const selectedEntry = selectedModel
    ? catalog.find(
        (entry) => entry.provider === selectedModel.provider && entry.id === selectedModel.modelId,
      )
    : undefined;
  const selectedCredential = selectedModel
    ? connectionForModelChoice(credentials, selectedModel)
    : undefined;
  const thinkingOptions = modelThinkingLevels(
    selectedCredential,
    selectedEntry,
    selectedModel?.modelId,
  ).filter((level) => level !== "off");
  const defaultThinkingLevel = modelDefaultThinkingLevel(
    selectedCredential,
    selectedModel?.modelId,
    thinkingOptions,
  );

  return (
    <Popover>
      <PopoverTrigger
        render={
          <Button
            variant="ghost"
            size="icon-sm"
            className="relative ml-auto text-muted-foreground"
            aria-label={t`Advanced`}
            title={t`Advanced`}
          />
        }
      >
        <SlidersHorizontal />
        {(draft.modelKey && !locked) || (!draft.watch && (draft.inChat || draft.useComputer)) ? (
          <span
            aria-hidden
            className="absolute top-1 right-1 h-1.5 w-1.5 rounded-full bg-muted-foreground"
          />
        ) : null}
      </PopoverTrigger>
      <PopoverContent align="end" className="w-96 max-w-[calc(100vw-2rem)] space-y-5 p-4">
        <Field>
          <FieldLabel htmlFor={`${fieldId}-model`} className="font-normal text-muted-foreground">
            <Trans>Model</Trans>
          </FieldLabel>
          <OptionSelect
            id={`${fieldId}-model`}
            value={locked ? "locked" : draft.modelKey}
            disabled={Boolean(locked)}
            onValueChange={(modelKey) => onChange({ ...draft, modelKey, thinkingLevel: "" })}
            options={
              lockedLabel
                ? [{ value: "locked", label: lockedLabel }]
                : [
                    { value: "", label: t`Bot's model` },
                    ...(draft.modelKey &&
                    !modelOptions.some((option) => option.key === draft.modelKey)
                      ? [{ value: draft.modelKey, label: selectedModel?.modelId ?? draft.modelKey }]
                      : []),
                    ...modelOptions.map((option) => ({ value: option.key, label: option.label })),
                  ]
            }
          />
          {locked ? (
            <p className="text-body-sm text-muted-foreground">
              <Trans>Set by this Space</Trans>
            </p>
          ) : null}
        </Field>

        {thinkingOptions.length && !locked ? (
          <Field>
            <FieldLabel
              htmlFor={`${fieldId}-thinking`}
              className="font-normal text-muted-foreground"
            >
              <Trans>Thinking</Trans>
            </FieldLabel>
            <OptionSelect
              id={`${fieldId}-thinking`}
              value={draft.thinkingLevel}
              onValueChange={(thinkingLevel) => onChange({ ...draft, thinkingLevel })}
              options={[
                { value: "", label: t`Default (${thinkingLevelLabel(defaultThinkingLevel)})` },
                ...thinkingOptions.map((level) => ({
                  value: level,
                  label: thinkingLevelLabel(level),
                })),
              ]}
            />
          </Field>
        ) : null}

        {messagingApp ? (
          <Field orientation="horizontal">
            <Switch
              id={`${fieldId}-messaging-app`}
              checked={draft.sendToMessagingApp ?? true}
              onCheckedChange={(sendToMessagingApp) => onChange({ ...draft, sendToMessagingApp })}
            />
            <FieldLabel
              htmlFor={`${fieldId}-messaging-app`}
              className="font-normal text-muted-foreground"
            >
              <Trans>Also send replies to {messagingApp}</Trans>
            </FieldLabel>
          </Field>
        ) : null}
        {draft.watch ? null : (
          <Field orientation="horizontal">
            <Switch
              id={`${fieldId}-in-chat`}
              checked={draft.inChat}
              onCheckedChange={(inChat) => onChange({ ...draft, inChat })}
            />
            <FieldLabel
              htmlFor={`${fieldId}-in-chat`}
              className="font-normal text-muted-foreground"
            >
              <Trans>Run in the chat</Trans>
            </FieldLabel>
          </Field>
        )}

        <Field orientation="horizontal">
          <Checkbox
            id={`${fieldId}-remember-items`}
            checked={Boolean(draft.rememberItems)}
            onCheckedChange={(rememberItems) => onChange({ ...draft, rememberItems })}
          />
          <FieldLabel
            htmlFor={`${fieldId}-remember-items`}
            className="font-normal text-muted-foreground"
          >
            <Trans>Remember reported and skipped items</Trans>
          </FieldLabel>
        </Field>

        {computerOffered ? (
          <Field orientation="horizontal">
            <Switch
              id={`${fieldId}-computer`}
              checked={draft.useComputer}
              onCheckedChange={(useComputer) => onChange({ ...draft, useComputer })}
            />
            <FieldLabel
              htmlFor={`${fieldId}-computer`}
              className="font-normal text-muted-foreground"
            >
              <Trans>Use my computer</Trans>
            </FieldLabel>
          </Field>
        ) : null}
      </PopoverContent>
    </Popover>
  );
}
