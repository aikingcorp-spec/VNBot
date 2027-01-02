import { Trans, useLingui } from "@lingui/react/macro";
import type {
  BotAccess,
  BotAccessDetails,
  BotMemberRole,
  RpcInput,
  SetBotAccessInput,
} from "@rakazo/contracts";
import { Button, Field, FieldLabel, FormActions, OptionSelect } from "@rakazo/ui-web";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { X } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { ConfirmDialog } from "../../../components/ConfirmDialog";
import { Notice } from "../../../components/Notice";
import { useSave, useSpaceQueries } from "../../../lib/query/query";
import { PanelSection, SettingsCard } from "./bot-settings-sections";

type SelectionDraft = Pick<BotAccessDetails, "botId" | "updatedAt" | "members">;

export function BotAccessSection({
  botId,
  refreshKey,
  privateChats = false,
}: {
  botId: string;
  refreshKey?: string;
  privateChats?: boolean;
}) {
  const { t } = useLingui();
  const id = useId();
  const queries = useSpaceQueries();
  const queryClient = useQueryClient();
  const accessOptions = queries.bots.getAccess.queryOptions({ input: { botId } });
  const { data } = useQuery(accessOptions);
  const [draft, setDraft] = useState<SelectionDraft | null>(null);

  useEffect(() => {
    if (refreshKey === undefined) return;
    void queryClient.invalidateQueries({ queryKey: accessOptions.queryKey });
  }, [refreshKey, queryClient, accessOptions.queryKey]);

  const [invite, setInvite] = useState<RpcInput<"bots/distribute"> | null>(null);
  const save = useSave({
    save: (input: SetBotAccessInput | RpcInput<"bots/distribute">, rpc) =>
      "userId" in input ? rpc.bots.distribute(input) : rpc.bots.setAccess(input),
    failed: t`Could not update access`,
    stale: (input) => [
      queries.bots.list.key(),
      queries.bots.get.key({ input: { botId } }),
      ...("userId" in input ? [queries.spaces.members.list.key()] : []),
    ],
    onSaved: (updated) => {
      setDraft(null);
      queryClient.setQueryData(accessOptions.queryKey, updated);
    },
    onFailed: () => {
      void queryClient.invalidateQueries({ queryKey: accessOptions.queryKey });
    },
  });

  if (!data) return null;

  const sharing = data.organizationSharing;
  const person = sharing?.people.find((entry) => entry.userId === invite?.userId);
  const restrictDisabled = data.canRestrictReason !== null && data.access === "space";
  const editing = draft?.botId === botId && draft.updatedAt === data.updatedAt && !restrictDisabled;
  const members = editing ? draft.members : data.members;
  const access = editing ? "selected" : data.access;
  const selectedIds = new Set(members.map((member) => member.userId));
  const addable = data.spaceMembers.filter((person) => !selectedIds.has(person.userId));

  const roleChoices = [
    { value: "editor", label: t`Can edit` },
    { value: "user", label: t`Can use` },
  ];

  function saveMembers(next: BotAccessDetails["members"]) {
    save.run({
      botId,
      access: "selected",
      members: next.map(({ userId, role }) => ({ userId, role })),
      expectedUpdatedAt: data?.updatedAt,
    });
  }

  function updateMembers(next: BotAccessDetails["members"]) {
    if (editing) setDraft({ ...draft, members: next });
    else saveMembers(next);
  }

  return (
    <PanelSection label={<Trans>Share</Trans>}>
      <SettingsCard>
        <Field orientation="horizontal" className="min-h-12 justify-between gap-3">
          <FieldLabel htmlFor={`${id}-access`} className="font-normal text-foreground">
            <Trans>Who can use</Trans>
          </FieldLabel>
          <OptionSelect
            id={`${id}-access`}
            className="w-fit max-w-2/3"
            size="sm"
            value={access}
            disabled={save.pending}
            options={[
              { value: "space", label: t`Everyone in Space` },
              {
                value: "selected",
                label: t`Selected people`,
                disabled: restrictDisabled,
              },
            ]}
            onValueChange={(next) => {
              if (next === access) return;
              if (next === "selected") {
                setDraft({ botId, updatedAt: data.updatedAt, members: data.members });
              } else if (editing) {
                setDraft(null);
              } else {
                save.run({
                  botId,
                  access: "space",
                  spaceRole: data.spaceRole,
                  expectedUpdatedAt: data.updatedAt,
                });
              }
            }}
          />
        </Field>

        {access === "space" && !privateChats ? (
          <Field orientation="horizontal" className="min-h-12 justify-between gap-3">
            <FieldLabel htmlFor={`${id}-space-role`} className="font-normal text-foreground">
              <Trans>Space members</Trans>
            </FieldLabel>
            <OptionSelect
              id={`${id}-space-role`}
              className="w-fit max-w-2/3"
              size="sm"
              value={data.spaceRole}
              disabled={save.pending}
              options={roleChoices}
              onValueChange={(next) => {
                if (!next || next === data.spaceRole) return;
                save.run({
                  botId,
                  access: "space",
                  spaceRole: next as BotMemberRole,
                  expectedUpdatedAt: data.updatedAt,
                });
              }}
            />
          </Field>
        ) : null}

        {access === "selected" ? (
          <Notice tone="warning">
            <Trans>
              If someone loses access to this bot, their routines stop running until you give them
              access again.
            </Trans>
          </Notice>
        ) : null}
        {restrictDisabled ? (
          <div className="pb-2">
            <Notice tone="warning">
              {data.canRestrictReason === "in_group_chat" ? (
                <Trans>Remove from group chats to limit access.</Trans>
              ) : (
                <Trans>Switch to Own computer to limit access.</Trans>
              )}
            </Notice>
          </div>
        ) : null}

        {access === "selected" ? (
          <div className="space-y-1 py-2">
            {data.owners.map((owner) => (
              <div
                key={owner.userId}
                className="flex min-h-9 items-center justify-between gap-2 text-body-sm"
              >
                <span className="truncate text-foreground">{owner.name}</span>
                <span className="shrink-0 text-label text-muted-foreground">
                  <Trans>Owner</Trans>
                </span>
              </div>
            ))}
            {members.map((member) => (
              <div
                key={member.userId}
                className="flex min-h-9 items-center justify-between gap-2 text-body-sm"
              >
                <span className="min-w-0 flex-1 truncate text-foreground">{member.name}</span>
                <div className="flex shrink-0 items-center gap-1">
                  {privateChats ? (
                    <span className="px-1 text-label text-muted-foreground">
                      <Trans>Can use</Trans>
                    </span>
                  ) : (
                    <OptionSelect
                      aria-label={t`Role for ${member.name}`}
                      size="sm"
                      value={member.role}
                      disabled={save.pending}
                      options={roleChoices}
                      onValueChange={(next) => {
                        if (!next || next === member.role) return;
                        updateMembers(
                          members.map((entry) =>
                            entry.userId === member.userId
                              ? { ...entry, role: next as BotMemberRole }
                              : entry,
                          ),
                        );
                      }}
                    />
                  )}
                  <Button
                    type="button"
                    variant="destructive-ghost"
                    size="icon-xs"
                    disabled={save.pending}
                    aria-label={t`Remove ${member.name}`}
                    onClick={() =>
                      updateMembers(members.filter((entry) => entry.userId !== member.userId))
                    }
                  >
                    <X className="size-3.5" />
                  </Button>
                </div>
              </div>
            ))}
            {addable.length > 0 ? (
              <div className="pt-1">
                <OptionSelect
                  aria-label={t`Add person`}
                  placeholder={t`Add person`}
                  size="sm"
                  value=""
                  disabled={save.pending}
                  options={addable.map((person) => ({
                    value: person.userId,
                    label: person.name,
                  }))}
                  onValueChange={(userId) => {
                    const person = addable.find((entry) => entry.userId === userId);
                    if (person) updateMembers([...members, { ...person, role: "user" }]);
                  }}
                />
              </div>
            ) : null}
            {editing ? (
              <>
                {members.length === 0 ? (
                  <Notice tone="warning">
                    <Trans>Only the bot owner and Space owners will have access.</Trans>
                  </Notice>
                ) : null}
                <FormActions>
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={save.pending}
                    onClick={() => setDraft(null)}
                  >
                    <Trans>Cancel</Trans>
                  </Button>
                  <Button
                    type="button"
                    disabled={save.pending}
                    onClick={() => saveMembers(members)}
                  >
                    {members.length ? (
                      <Trans>Save access</Trans>
                    ) : (
                      <Trans>Restrict to owners</Trans>
                    )}
                  </Button>
                </FormActions>
              </>
            ) : null}
          </div>
        ) : null}
        {sharing && privateChats ? (
          <Field orientation="horizontal" className="min-h-12 justify-between gap-3">
            <FieldLabel htmlFor={`${id}-organization`} className="font-normal text-foreground">
              <Trans>Organization members</Trans>
            </FieldLabel>
            <OptionSelect
              id={`${id}-organization`}
              className="w-fit max-w-2/3"
              size="sm"
              value=""
              placeholder={t`Add to Space`}
              disabled={save.pending}
              options={sharing.people.map(({ userId, name, email }) => ({
                value: userId,
                label: name || email,
              }))}
              onValueChange={(userId) => {
                if (userId) setInvite({ botId, userId, expectedUpdatedAt: data.updatedAt });
              }}
            />
            {invite && person ? (
              <ConfirmDialog
                title={t`Add ${person.email} to ${sharing.spaceName}?`}
                description={t`They can use this bot in a private chat and access all shared content in this Space. Only owners can edit this bot.`}
                variant="default"
                confirmLabel={t`Add to Space`}
                onCancel={() => setInvite(null)}
                onConfirm={() => {
                  save.run(invite);
                  setInvite(null);
                }}
              />
            ) : null}
          </Field>
        ) : null}
      </SettingsCard>
    </PanelSection>
  );
}
