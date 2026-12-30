import { Trans, useLingui } from "@lingui/react/macro";
import type { CustomerCare, CustomerChannel } from "@rakazo/contracts";
import {
  CUSTOMER_FILES_MAX,
  CUSTOMER_GUIDE_MAX,
  CUSTOMER_SKILLS_MAX,
  ReceivingAccountSchema,
  SHOP_BANKS,
} from "@rakazo/contracts";
import { formatFileSize, messagingProviderName } from "@rakazo/core";
import {
  Button,
  Checkbox,
  Disclosure,
  Field,
  FieldDescription,
  FieldLabel,
  Input,
  OptionSelect,
  RadioGroup,
  RadioGroupItem,
  SectionHeading,
  Switch,
  Textarea,
  toast,
} from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { FileText, ShieldCheck, X } from "lucide-react";
import type { ReactNode } from "react";
import { useId, useRef } from "react";
import { Notice } from "../../../components/Notice";
import { AskBotButton } from "../../../components/spaces/AskBotButton";
import { getMaxUploadSizeBytes } from "../../../lib/bootstrap";
import { uploadArtifactFile } from "../../../lib/pages/artifact-open";
import { useSave, useSpaceQueries } from "../../../lib/query/query";
import { selectedSpaceId } from "../../../lib/query/rpc";
import { useChannelNames } from "./channel-names";

/** What the owner touched and has not saved. */
type Edit = Partial<CustomerCare>;
const same = (one: unknown, other: unknown) => JSON.stringify(one) === JSON.stringify(other);
/** `edit` without what `saved` already says, so it never writes over a later change there. */
const unlike = (edit: Edit, saved: Edit): Edit =>
  Object.fromEntries(
    Object.entries(edit).filter(([key, value]) => !same(value, saved[key as keyof CustomerCare])),
  );

/** How each channel's bot looks after customers, and the only things it may do for one. */
export function ShopCare({
  channels,
  chosen,
  onChoose,
  edits,
  onEdit,
}: {
  channels: CustomerChannel[];
  chosen: string | null;
  onChoose: (id: string) => void;
  edits: Record<string, Edit>;
  onEdit: (id: string, update: (edit: Edit) => Edit) => void;
}) {
  const { t } = useLingui();
  const nameOf = useChannelNames(channels);
  const channel = channels.find(({ id }) => id === chosen) ?? channels[0]!;
  return (
    <div className="space-y-6">
      {channels.length > 1 ? (
        <OptionSelect
          aria-label={t`Channel`}
          value={channel.id}
          options={channels.map((each) => {
            const name = `${nameOf(each)} (${each.botName})`;
            return {
              value: each.id,
              label: each.care.replies === "off" ? t`${name}, off` : name,
            };
          })}
          onValueChange={onChoose}
        />
      ) : null}
      <CareForm
        key={channel.id}
        channel={channel}
        alone={channels.length === 1}
        edit={edits[channel.id] ?? {}}
        onEdit={(update) => onEdit(channel.id, update)}
      />
    </div>
  );
}

function CareForm({
  channel,
  alone,
  edit,
  onEdit,
}: {
  channel: CustomerChannel;
  /** The shop has no other account, so its switch at the top says it all. */
  alone: boolean;
  edit: Edit;
  onEdit: (update: (edit: Edit) => Edit) => void;
}) {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  // Only what the owner touched, over what is saved: the bot can change this too, from its chat.
  const care = { ...channel.care, ...edit };
  const change = (next: Edit | ((care: CustomerCare) => Edit)) =>
    onEdit((now) => {
      const latest = typeof next === "function" ? next({ ...channel.care, ...now }) : next;
      return unlike({ ...now, ...latest }, channel.care);
    });
  const dirty = !same(care, channel.care);
  const save = useSave({
    save: (next: Partial<CustomerCare>, client) =>
      client.messaging.customers.saveCare({ channelId: channel.id, care: next }),
    stale: [queries.messaging.customers.key()],
    // What was changed while it saved is still to be saved.
    onSaved: (_, sent) => onEdit((now) => unlike(now, sent)),
    failed: t`Could not save`,
  });
  const { botId, botName } = channel;
  const channelName = messagingProviderName(channel.provider);
  const bot = useQuery(queries.bots.list.queryOptions()).data?.find(({ id }) => id === botId);
  return (
    <form
      className="space-y-8"
      onSubmit={(event) => {
        event.preventDefault();
        if (
          !edit.receivingAccount ||
          ReceivingAccountSchema.safeParse(edit.receivingAccount).success
        )
          save.run(edit);
      }}
    >
      <div className="space-y-2 rounded-2xl bg-muted/50 p-4">
        <p className="text-body-sm text-muted-foreground">
          <Trans>
            No need to fill this in. Tell {botName} in its chat, like you would tell a person. This
            writes a sample message for you to change before you send it.
          </Trans>
        </p>
        {bot ? (
          <AskBotButton
            bots={[bot]}
            // It leaves this screen, and what is not saved with it.
            disabled={dirty}
            label={<Trans>Set it up by chatting</Trans>}
            prompt={t`Set yourself up to answer people who write to me on ${channelName}:
- Your role:
- What you help them with:
- How you talk:
- What you should know:
Ask me one question at a time about anything missing.`}
          />
        ) : null}
      </div>
      <Answering care={care} alone={alone} onChange={change} />
      <WhoSeesChats botId={botId} botName={botName} />
      <Guide channel={channel} guide={care.guide} onChange={(guide) => change({ guide })} />
      <Files channel={channel} care={care} onChange={change} />
      <Disclosure
        summary={<Trans>More settings</Trans>}
        summaryClassName="text-body text-muted-foreground"
        contentClassName="space-y-6 pt-4"
      >
        <TransferAccount
          value={care.receivingAccount}
          onChange={(receivingAccount) => change({ receivingAccount })}
        />
        <Products value={care.products} onChange={(products) => change({ products })} />
        <Skills chosen={care.skills} onChange={(skills) => change({ skills })} />
        <Toggle
          label={t`AI pictures for customers`}
          about={t`Such as your sofa in the customer's room. To limit how many, tell the bot in its chat.`}
          checked={care.images !== "off"}
          onChange={(on) => change({ images: on ? "auto" : "off" })}
        />
        <Toggle
          label={t`Suggest writing to customers later`}
          about={t`You agree to each one. Never at night, and not once they write first.`}
          checked={care.followUps}
          onChange={(followUps) => change({ followUps })}
        />
        <Answers answers={care.answers} onChange={(answers) => change({ answers })} />
      </Disclosure>
      <p className="flex gap-2.5 text-body-sm text-muted-foreground">
        <ShieldCheck className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
        <Trans>
          Whatever a customer writes, {botName} cannot open your files, memory, apps, computer or
          other chats for them. Skills change how it talks, never that.
        </Trans>
      </p>
      {dirty || save.pending ? (
        <div className="sticky -bottom-6 -mx-4 flex justify-end gap-2 border-t border-border bg-background px-4 py-3">
          <Button
            type="button"
            variant="ghost"
            disabled={save.pending}
            onClick={() => onEdit(() => ({}))}
          >
            <Trans>Undo changes</Trans>
          </Button>
          <Button
            type="submit"
            disabled={
              save.pending ||
              Boolean(
                care.receivingAccount &&
                  !ReceivingAccountSchema.safeParse(care.receivingAccount).success,
              )
            }
          >
            {save.pending ? <Trans>Saving…</Trans> : <Trans>Save</Trans>}
          </Button>
        </div>
      ) : null}
    </form>
  );
}

/** A new bot is the whole Space's, and its customers' chats go with it: say so where it is set up. */
function WhoSeesChats({ botId, botName }: { botId: string; botName: string }) {
  const queries = useSpaceQueries();
  const { data } = useQuery(queries.bots.getAccess.queryOptions({ input: { botId } }));
  if (data?.access !== "space" || !data.spaceMembers.length) return null;
  return (
    <Notice tone="warning">
      <Trans>
        Everyone in this Space can use {botName}, so they can read and answer these chats too. To
        change that, open the bot's settings and choose Who can use.
      </Trans>
    </Notice>
  );
}

function Guide({
  channel,
  guide,
  onChange,
}: {
  channel: CustomerChannel;
  guide: string;
  onChange: (guide: string) => void;
}) {
  const { t } = useLingui();
  const id = useId();
  const queries = useSpaceQueries();
  const bot = useQuery(queries.bots.list.queryOptions()).data?.find(
    (entry) => entry.id === channel.botId,
  );
  return (
    <section className="space-y-3">
      <Field>
        <FieldLabel htmlFor={id}>
          <Trans>What should {channel.botName} do here?</Trans>
        </FieldLabel>
        <FieldDescription>
          <Trans>
            Its role, how it talks and what it should know. It can sell, teach, support your
            students or just keep people company. People may hear any of this, so leave out anything
            private.
          </Trans>
        </FieldDescription>
        <Textarea
          id={id}
          className="min-h-44"
          maxLength={CUSTOMER_GUIDE_MAX}
          placeholder={t`Example: You are the assistant of my English class. Answer students’ questions, explain with short examples and be encouraging. Classes are on Tuesday and Thursday, 7 pm.`}
          value={guide}
          onChange={(event) => onChange(event.target.value)}
        />
      </Field>
      {!guide.trim() && bot?.instructions?.trim() ? (
        <Button
          type="button"
          variant="link"
          size="sm"
          className="px-0"
          onClick={() => onChange(bot.instructions.slice(0, CUSTOMER_GUIDE_MAX))}
        >
          <Trans>Copy the bot's instructions</Trans>
        </Button>
      ) : null}
    </section>
  );
}

/** How to sell, teach or comfort comes from skills: the owner's own, or a pack they installed. */
function Skills({ chosen, onChange }: { chosen: string[]; onChange: (chosen: string[]) => void }) {
  const queries = useSpaceQueries();
  const { data } = useQuery(queries.agentSkills.list.queryOptions());
  if (!data) return null;
  const skills = data.filter(({ source }) => source !== "builtin");
  return (
    <section className="space-y-3">
      <SectionHeading as="h2">
        <Trans>Skills with customers</Trans>
      </SectionHeading>
      {skills.length ? (
        <div className="space-y-2">
          {skills.map((skill) => {
            const checked = chosen.includes(skill.id);
            return (
              <Tick
                key={skill.id}
                label={skill.name}
                checked={checked}
                disabled={!checked && chosen.length >= CUSTOMER_SKILLS_MAX}
                onChange={(next) =>
                  onChange(next ? [...chosen, skill.id] : chosen.filter((id) => id !== skill.id))
                }
              />
            );
          })}
        </div>
      ) : (
        <p className="text-body-sm text-muted-foreground">
          <Trans>
            Skills teach the bot how to talk to customers in your trade. Add a pack in Integrations,
            or write your own in Settings.
          </Trans>
        </p>
      )}
    </section>
  );
}

function TransferAccount({
  value,
  onChange,
}: {
  value: CustomerCare["receivingAccount"];
  onChange: (next: CustomerCare["receivingAccount"]) => void;
}) {
  const { t } = useLingui();
  const number = useId(),
    holder = useId();
  return (
    <section className="space-y-3">
      <SectionHeading as="h2">
        <Trans>Receiving account</Trans>
      </SectionHeading>
      <OptionSelect
        aria-label={t`Bank`}
        value={value?.bank ?? ""}
        options={[
          { value: "", label: t`No transfer QR` },
          ...Object.keys(SHOP_BANKS)
            .sort()
            .map((bank) => ({ value: bank, label: bank })),
        ]}
        onValueChange={(bank) =>
          onChange(
            bank
              ? { number: "", holder: "", ...value, bank: bank as keyof typeof SHOP_BANKS }
              : null,
          )
        }
      />
      {value ? (
        <>
          <Field>
            <FieldLabel htmlFor={number}>
              <Trans>Account number</Trans>
            </FieldLabel>
            <Input
              id={number}
              inputMode="numeric"
              autoComplete="off"
              required
              maxLength={19}
              value={value.number}
              onChange={(e) => onChange({ ...value, number: e.target.value.replace(/\s/g, "") })}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor={holder}>
              <Trans>Account holder</Trans>
            </FieldLabel>
            <Input
              id={holder}
              autoComplete="off"
              required
              maxLength={80}
              value={value.holder}
              onChange={(e) => onChange({ ...value, holder: e.target.value })}
            />
          </Field>
        </>
      ) : null}
    </section>
  );
}

function Products({
  value,
  onChange,
}: {
  value: CustomerCare["products"];
  onChange: (value: CustomerCare["products"]) => void;
}) {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const { data: lists } = useQuery(queries.collections.list.queryOptions({ input: {} }));
  const usable = (lists ?? []).filter((list) => !list.archivedAt && list.kind === null);
  const list = usable.find(({ id }) => id === value?.collectionId);
  if (!lists || (!usable.length && !value)) return null;
  return (
    <section className="space-y-3">
      <SectionHeading as="h2">
        <Trans>Products and prices</Trans>
      </SectionHeading>
      <OptionSelect
        aria-label={t`Product list`}
        value={value?.collectionId ?? ""}
        options={[
          { value: "", label: t`No list` },
          ...usable.map(({ id, name }) => ({ value: id, label: name })),
          ...(value && !list
            ? [{ value: value.collectionId, label: t`A list that is no longer there` }]
            : []),
        ]}
        onValueChange={(collectionId) => {
          const next = usable.find(({ id }) => id === collectionId);
          const name = next?.fields.find((field) => field.primary) ?? next?.fields[0];
          // Only the name to begin with: a list may also hold what the shop paid.
          onChange(next && name ? { collectionId, fieldIds: [name.id] } : null);
        }}
      />
      {list && value ? (
        <fieldset className="space-y-2">
          <legend className="mb-2 text-body-sm text-muted-foreground">
            <Trans>What customers may hear</Trans>
          </legend>
          {list.fields.map((field) => (
            <Tick
              key={field.id}
              label={field.name}
              checked={value.fieldIds.includes(field.id)}
              // A list customers may hear nothing of is no list.
              disabled={value.fieldIds.length === 1 && value.fieldIds[0] === field.id}
              onChange={(checked) => {
                const fieldIds = checked
                  ? [...value.fieldIds, field.id]
                  : value.fieldIds.filter((id) => id !== field.id);
                onChange({ ...value, fieldIds });
              }}
            />
          ))}
        </fieldset>
      ) : null}
    </section>
  );
}

function Files({
  channel,
  care,
  onChange,
}: {
  channel: CustomerChannel;
  care: CustomerCare;
  onChange: (next: (care: CustomerCare) => Edit) => void;
}) {
  const { t } = useLingui();
  const maxBytes = getMaxUploadSizeBytes();
  const input = useRef<HTMLInputElement>(null);
  const upload = useSave({
    save: async (file: File) => {
      const { id } = await uploadArtifactFile(
        { botId: channel.botId },
        file,
        {
          name: file.name,
          mimeType: file.type || "application/octet-stream",
          clientNonce: crypto.randomUUID(),
        },
        selectedSpaceId(),
      );
      return { artifactId: id, name: file.name };
    },
    onSaved: (file) => onChange(({ files }) => ({ files: [...files, file] })),
    failed: t`Could not add this file`,
  });
  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <SectionHeading as="h2">
          <Trans>Files customers can get</Trans>
        </SectionHeading>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          disabled={upload.pending || care.files.length >= CUSTOMER_FILES_MAX}
          onClick={() => input.current?.click()}
        >
          {upload.pending ? <Trans>Adding…</Trans> : <Trans>Add a file</Trans>}
        </Button>
        <input
          ref={input}
          type="file"
          hidden
          data-testid="shop-file-input"
          onChange={(event) => {
            const [file] = event.target.files ?? [];
            event.target.value = "";
            if (file && file.size > maxBytes)
              toast.error(t`This file is too large. The most is ${formatFileSize(maxBytes)}.`);
            else if (file) upload.run(file);
          }}
        />
      </div>
      {care.files.length ? (
        <ul className="space-y-1">
          {care.files.map((file) => (
            <li
              key={file.artifactId}
              className="flex items-center gap-2.5 rounded-xl border border-border px-3 py-1.5"
            >
              <FileText className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate text-body">{file.name}</span>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label={t`Take ${file.name} off the list`}
                onClick={() =>
                  onChange(({ files }) => ({
                    files: files.filter(({ artifactId }) => artifactId !== file.artifactId),
                  }))
                }
              >
                <X />
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-body-sm text-muted-foreground">
          <Trans>
            None yet, so the bot sends no files. Add a price list or catalog, up to{" "}
            {formatFileSize(maxBytes)}.
          </Trans>
        </p>
      )}
    </section>
  );
}

/** The one question about answering: the bot by itself, the owner with its help, or neither. */
function Answering({
  care,
  alone,
  onChange,
}: {
  care: CustomerCare;
  alone: boolean;
  onChange: (next: Partial<CustomerCare>) => void;
}) {
  const { t } = useLingui();
  const off = care.replies === "off";
  const replies = off && alone ? care.repliesWhenOn : care.replies;
  return (
    <section className="space-y-3">
      <SectionHeading as="h2">
        <Trans>Who answers customers?</Trans>
      </SectionHeading>
      <RadioGroup
        aria-label={t`Who answers customers?`}
        value={replies}
        disabled={off && alone}
        onValueChange={(next) => onChange({ replies: next as CustomerCare["replies"] })}
        className="gap-3"
      >
        <Radio
          value="auto"
          about={t`It talks, looks things up and sends your files by itself. It asks you only what you alone can decide.`}
        >
          <Trans>The bot answers everything</Trans>
        </Radio>
        <Radio
          value="review"
          about={t`The bot writes each reply and notifies you. Nothing goes out until you send it.`}
        >
          <Trans>I answer</Trans>
        </Radio>
        {alone ? null : (
          <Radio value="off">
            <Trans>Nobody on this account. I answer myself</Trans>
          </Radio>
        )}
      </RadioGroup>
      {replies === "auto" ? (
        <Toggle
          label={t`Ask me about new people first`}
          about={t`Off: the bot answers anyone who writes. On: it waits until you choose who answers them.`}
          checked={care.newCustomers === "wait"}
          onChange={(wait) => onChange({ newCustomers: wait ? "wait" : "answer" })}
        />
      ) : null}
      <p className="text-body-sm text-muted-foreground">
        <Trans>
          For one person or group, open them in Customers and choose Bot replies or I reply.
        </Trans>
      </p>
    </section>
  );
}

function Answers({
  answers,
  onChange,
}: {
  answers: CustomerCare["answers"];
  onChange: (answers: CustomerCare["answers"]) => void;
}) {
  const { t } = useLingui();
  if (!answers.length) return null;
  return (
    <section className="space-y-3">
      <SectionHeading as="h2">
        <Trans>Answers you taught it</Trans>
      </SectionHeading>
      <ul className="space-y-1">
        {answers.map((entry) => (
          <li
            key={entry.question}
            className="flex items-start gap-2 rounded-xl border border-border px-3 py-2"
          >
            <span className="min-w-0 flex-1 break-words text-body">
              {entry.question}
              <span className="block text-body-sm text-muted-foreground">{entry.answer}</span>
            </span>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={t`Forget the answer to ${entry.question}`}
              onClick={() => onChange(answers.filter((other) => other !== entry))}
            >
              <X />
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Toggle({
  label,
  about,
  checked,
  onChange,
}: {
  label: string;
  about: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  const id = useId();
  return (
    <Field orientation="horizontal" className="justify-between gap-4">
      <div className="min-w-0">
        <FieldLabel htmlFor={id} className="text-foreground">
          {label}
        </FieldLabel>
        <FieldDescription>{about}</FieldDescription>
      </div>
      <Switch id={id} checked={checked} onCheckedChange={onChange} />
    </Field>
  );
}

function Tick({
  label,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}) {
  const id = useId();
  return (
    <Field orientation="horizontal" className="w-fit gap-2">
      <Checkbox
        id={id}
        checked={checked}
        disabled={disabled}
        onCheckedChange={(next) => onChange(next === true)}
      />
      <FieldLabel htmlFor={id} className="font-normal">
        {label}
      </FieldLabel>
    </Field>
  );
}

function Radio({ value, about, children }: { value: string; about?: string; children: ReactNode }) {
  const id = useId();
  return (
    <Field orientation="horizontal" className="w-fit items-start gap-2">
      <RadioGroupItem id={id} value={value} className="mt-0.5" />
      <div>
        <FieldLabel htmlFor={id} className="font-normal">
          {children}
        </FieldLabel>
        {about ? <FieldDescription>{about}</FieldDescription> : null}
      </div>
    </Field>
  );
}
