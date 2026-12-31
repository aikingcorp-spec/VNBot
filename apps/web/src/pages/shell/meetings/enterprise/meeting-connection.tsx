// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import { Trans, useLingui } from "@lingui/react/macro";
import type { MeetingConnection as Connection } from "@rakazo/contracts";
import { meetingConnectionPrompt } from "@rakazo/i18n/meeting";
import { Button, Field, FieldLabel, Input, OptionSelect } from "@rakazo/ui-web";
import type { QueryKey } from "@tanstack/react-query";
import { useId, useState } from "react";
import { ConfirmDialog } from "../../../../components/ConfirmDialog";
import { ErrorNotice } from "../../../../components/ErrorNotice";
import { useSave } from "../../../../lib/query/query";
import { errorDetails } from "../../../../lib/query/user-error";

export function MeetingConnection({
  connection,
  enabled,
  listKey,
}: {
  connection: Connection;
  enabled: boolean;
  listKey: QueryKey;
}) {
  const { t } = useLingui();
  const { settings, current, canManage, disconnecting } = connection;
  const providerName = settings.name;
  const labels: Record<string, string> = {
    "API key": t`API key`,
    Region: t`Region`,
    "Asia (Tokyo)": t`Asia (Tokyo)`,
    "US East": t`US East`,
    "US West": t`US West`,
    "Europe (Frankfurt)": t`Europe (Frankfurt)`,
  };
  const id = useId();
  const [apiKey, setApiKey] = useState("");
  const [region, setRegion] = useState(settings.regions[0]?.value ?? "");
  const [confirm, setConfirm] = useState(false);
  const connect = useSave({
    sensitive: true,
    save: (input: { apiKey: string; region: string }, rpc) => rpc.meetings.connect(input),
    stale: [listKey],
    onSaved: () => setApiKey(""),
  });
  const disconnect = useSave<void>({
    save: (_, rpc) => rpc.meetings.disconnect(),
    stale: [listKey],
    onSaved: () => setConfirm(false),
  });
  const selected = settings.regions.find(({ value }) => value === region);
  const connectedRegion = settings.regions.find(({ value }) => value === current?.region);
  if (!canManage) {
    return enabled || disconnecting ? null : (
      <p className="text-body-sm text-muted-foreground">{meetingConnectionPrompt("member")}</p>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      {disconnecting ? (
        <p role="status" className="text-body-sm text-muted-foreground">
          <Trans>Disconnecting meetings…</Trans>
        </p>
      ) : current ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-body-sm">
              <Trans>{providerName} connected</Trans>
            </p>
            <p className="text-body-sm text-muted-foreground">
              {connectedRegion
                ? (labels[connectedRegion.label] ?? connectedRegion.label)
                : current.region}
            </p>
          </div>
          <Button variant="outline" size="sm" onClick={() => setConfirm(true)}>
            <Trans>Disconnect</Trans>
          </Button>
        </div>
      ) : (
        <form
          className="flex flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (apiKey.trim() && selected) connect.run({ apiKey: apiKey.trim(), region });
          }}
        >
          <p className="text-body-sm text-muted-foreground">
            <Trans>Connect {providerName} to send your bot to meetings.</Trans>
          </p>
          <Field>
            <FieldLabel htmlFor={`${id}-region`}>
              {labels[settings.regionLabel] ?? settings.regionLabel}
            </FieldLabel>
            <OptionSelect
              id={`${id}-region`}
              value={region}
              options={settings.regions.map(({ value, label }) => ({
                value,
                label: labels[label] ?? label,
              }))}
              disabled={connect.pending}
              onValueChange={(value) => {
                connect.reset();
                setRegion(value);
              }}
            />
          </Field>
          <Field>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <FieldLabel htmlFor={`${id}-key`}>
                {labels[settings.keyLabel] ?? settings.keyLabel}
              </FieldLabel>
              {selected ? (
                <a
                  href={selected.keyUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="text-body-sm underline"
                >
                  <Trans>Get an API key</Trans>
                </a>
              ) : null}
            </div>
            <Input
              id={`${id}-key`}
              type="password"
              autoComplete="new-password"
              value={apiKey}
              disabled={connect.pending}
              onChange={(event) => {
                connect.reset();
                setApiKey(event.target.value);
              }}
            />
          </Field>
          <Button
            type="submit"
            className="self-start"
            disabled={connect.pending || !apiKey.trim() || !selected}
          >
            <Trans>Connect</Trans>
          </Button>
        </form>
      )}
      {connect.error ? (
        <ErrorNotice error={errorDetails(connect.error, t`Could not update meetings`)} />
      ) : null}
      <ConfirmDialog
        open={confirm}
        onCancel={() => {
          disconnect.reset();
          setConfirm(false);
        }}
        title={t`Disconnect meetings?`}
        description={t`Active bots will leave their meetings. Saved transcripts will stay.`}
        confirmLabel={t`Disconnect`}
        busy={disconnect.pending}
        error={
          disconnect.error
            ? errorDetails(disconnect.error, t`Could not update meetings`).message
            : undefined
        }
        onConfirm={() => disconnect.run()}
      />
    </div>
  );
}
