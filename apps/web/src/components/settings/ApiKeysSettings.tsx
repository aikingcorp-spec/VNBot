import { Trans, useLingui } from "@lingui/react/macro";
import type { ApiKey, CreatedApiKey } from "@rakazo/contracts";
import { API_KEY_NAME_LIMIT, isIdentityConfirmationRequired } from "@rakazo/contracts";
import {
  Button,
  Field,
  FieldGroup,
  FieldLabel,
  FormActions,
  Input,
  OptionSelect,
  toast,
} from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { Trash2 } from "lucide-react";
import { useId, useState } from "react";
import { formatRelativeTime } from "../../lib/locale/relative-time";
import { useSave, useSpaceQueries } from "../../lib/query/query";
import { selectedSpaceId } from "../../lib/query/rpc";
import { SpaceRpcProvider } from "../../lib/query/space-rpc";
import { errorCode, errorText } from "../../lib/query/user-error";
import { useIdentityConfirmation } from "../account/ConfirmIdentityDialog";
import { ConfirmDialog } from "../ConfirmDialog";
import { CopyButton } from "../CopyButton";
import { SettingsGroup, SettingsRow } from "./SettingsRows";

/** Keys that let scripts and other agents use this account's bots. They belong to the person. */
export function ApiKeysSettings() {
  const spaceId = selectedSpaceId();
  return (
    <SpaceRpcProvider spaceId={spaceId}>
      <ApiKeysList key={spaceId} />
    </SpaceRpcProvider>
  );
}

function ApiKeysList() {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const keys = useQuery({ ...queries.apiKeys.list.queryOptions(), retry: false });
  const { withIdentityConfirmation, identityDialog } = useIdentityConfirmation();
  const nameId = useId();
  const scopeId = useId();
  const [botId, setBotId] = useState("");
  const [naming, setNaming] = useState<string | null>(null);
  const [created, setCreated] = useState<CreatedApiKey | null>(null);
  const [deleting, setDeleting] = useState<ApiKey | null>(null);
  const scope = useQuery({
    ...queries.spaces.list.queryOptions(),
    enabled: naming !== null || Boolean(keys.data?.length),
  }).data?.current;
  const bots = scope?.bots ?? [];
  const allBots = scope ? t`All bots in ${scope.name}` : t`All bots`;
  const stale = [queries.apiKeys.list.queryKey()];
  const create = useSave({
    save: (name: string, rpc) =>
      withIdentityConfirmation(() =>
        rpc.apiKeys.create(botId ? { name, scope: "bot", botId } : { name, scope: "space" }),
      ),
    stale,
    onSaved: (key) => {
      setNaming(null);
      setCreated(key);
    },
    onFailed: (error) => {
      if (!isIdentityConfirmationRequired(error))
        toast.error(errorText(error, t`Could not continue`));
    },
  });
  const revoke = useSave({
    save: (id: string, rpc) => rpc.apiKeys.revoke({ id }),
    stale,
    onSaved: (_, id) => {
      setDeleting(null);
      setCreated((shown) => (shown?.id === id ? null : shown));
    },
  });
  const revokeError = revoke.error ? errorText(revoke.error, t`Could not continue`) : null;

  if (errorCode(keys.error) === "NOT_FOUND") return null;
  return (
    <SettingsGroup title={<Trans>API keys</Trans>} data-testid="api-keys">
      <SettingsRow
        label={<Trans>Use your bots from scripts and other agents</Trans>}
        control={
          naming === null ? (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                setCreated(null);
                setBotId("");
                setNaming("");
              }}
            >
              <Trans>Create key</Trans>
            </Button>
          ) : null
        }
      >
        {naming !== null ? (
          <form
            className="mt-2"
            onSubmit={(event) => {
              event.preventDefault();
              if (naming.trim()) create.run(naming.trim());
            }}
          >
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor={nameId}>
                  <Trans>Key name</Trans>
                </FieldLabel>
                <Input
                  id={nameId}
                  value={naming}
                  maxLength={API_KEY_NAME_LIMIT}
                  autoFocus
                  onChange={(event) => setNaming(event.target.value)}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor={scopeId}>
                  <Trans>Bot</Trans>
                </FieldLabel>
                <OptionSelect
                  id={scopeId}
                  value={botId}
                  disabled={create.pending}
                  options={[
                    { value: "", label: allBots },
                    ...bots.map(({ id, name }) => ({ value: id, label: name })),
                  ]}
                  onValueChange={setBotId}
                />
              </Field>
              <FormActions>
                <Button type="button" variant="ghost" size="sm" onClick={() => setNaming(null)}>
                  <Trans>Cancel</Trans>
                </Button>
                <Button type="submit" size="sm" disabled={create.pending || !naming.trim()}>
                  <Trans>Create</Trans>
                </Button>
              </FormActions>
            </FieldGroup>
          </form>
        ) : null}
        {created ? <NewKey created={created} /> : null}
      </SettingsRow>
      {(keys.data ?? []).map((key) => (
        <SettingsRow
          key={key.id}
          label={
            <p className="flex min-w-0 items-baseline gap-2">
              <span className="truncate">{key.name}</span>
              <span className="truncate text-body-sm text-muted-foreground">
                {key.botId
                  ? (bots.find((bot) => bot.id === key.botId)?.name ?? key.botId)
                  : allBots}
              </span>
              {key.start ? (
                <span className="shrink-0 font-mono text-body-sm text-muted-foreground">
                  {key.start}…
                </span>
              ) : null}
              <span className="shrink-0 text-body-sm text-muted-foreground">
                {key.lastUsedAt ? (
                  <Trans>Used {formatRelativeTime(key.lastUsedAt)}</Trans>
                ) : (
                  <Trans>Never used</Trans>
                )}
              </span>
            </p>
          }
          control={
            <Button
              variant="destructive-ghost"
              size="icon"
              aria-label={t`Delete ${key.name}`}
              onClick={() => setDeleting(key)}
            >
              <Trash2 />
            </Button>
          }
        />
      ))}
      {deleting ? (
        <ConfirmDialog
          onCancel={() => {
            setDeleting(null);
            revoke.reset();
          }}
          title={t`Delete "${deleting.name}"?`}
          description={<Trans>Anything using this key stops working.</Trans>}
          error={revokeError}
          busy={revoke.pending}
          onConfirm={() => revoke.run(deleting.id)}
          confirmLabel={revoke.pending ? <Trans>Deleting…</Trans> : <Trans>Delete</Trans>}
        />
      ) : null}
      {identityDialog}
    </SettingsGroup>
  );
}

/** The new key, shown only now: the server keeps a hash. */
function NewKey({ created }: { created: CreatedApiKey }) {
  const { t } = useLingui();
  return (
    <div className="mt-2 space-y-1" data-testid="api-key-created">
      <div className="flex items-center gap-1 rounded-lg bg-muted py-0.5 pr-0.5 pl-2.5">
        <span className="min-w-0 flex-1 break-all font-mono text-label text-foreground/75">
          {created.key}
        </span>
        <CopyButton
          text={created.key}
          iconOnly
          size="icon"
          label={t`Copy key`}
          copiedLabel={t`Copied`}
          className="text-muted-foreground"
        />
      </div>
      <p className="text-body-sm text-muted-foreground">
        <Trans>Copy it now. It won't be shown again.</Trans>
      </p>
    </div>
  );
}
