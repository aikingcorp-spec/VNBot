import { Trans, useLingui } from "@lingui/react/macro";
import type { ConversationMode, ScratchpadItem } from "@rakazo/contracts";
import { shownOpenWork } from "@rakazo/core";
import { writeSaved } from "@rakazo/core/query";
import {
  Button,
  Checkbox,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  Disclosure,
  Input,
  SectionHeading,
} from "@rakazo/ui-web";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, Plus, Undo2, X } from "lucide-react";
import { useState } from "react";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { openWorkFoldedPreference } from "../../lib/preferences/open-work-folded-pref";
import { useSave, useSpaceQueries } from "../../lib/query/query";

const NO_ITEMS: ScratchpadItem[] = [];

type Change =
  | { title: string }
  | { item: ScratchpadItem; status: ScratchpadItem["status"] }
  | { remove: true; item: ScratchpadItem };

export function ScratchpadSection({
  botId,
  conversationMode,
}: {
  botId: string;
  conversationMode: ConversationMode;
}) {
  const { t, i18n } = useLingui();
  const queries = useSpaceQueries();
  const queryClient = useQueryClient();
  const list = queries.scratchpad.list.queryOptions({ input: { botId } });
  // The bot edits its open work as it runs, so every open refreshes behind the cached list.
  const items = useQuery({ ...list, refetchOnMount: "always" }).data ?? NO_ITEMS;
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const pendingDelete = items.find((item) => item.id === deleteId);
  const [showAll, setShowAll] = useState(false);
  const [{ adding, draft }, setEditor] = useState({ adding: false, draft: "" });
  // Long open work pushes Settings down the page, so it can be folded; the choice is kept on this device.
  const folded = openWorkFoldedPreference.use();

  function setItems(update: (current: ScratchpadItem[]) => ScratchpadItem[]) {
    return writeSaved(queryClient, list.queryKey, (current) => update(current ?? []));
  }

  const change = useSave<Change, void>({
    stale: [list.queryKey],
    onSaved: (_, input) => {
      if ("remove" in input) setDeleteId(null);
    },
    save: async (input: Change, rpc) => {
      if ("title" in input) {
        const created = await rpc.scratchpad.create({
          botId,
          title: input.title,
          conversationMode,
        });
        // A later edit may already be in the field when this request completes.
        setEditor((current) =>
          current.draft === input.title ? { adding: false, draft: "" } : current,
        );
        await setItems((current) => [created, ...current.filter((item) => item.id !== created.id)]);
      } else if ("status" in input) {
        const updated = await rpc.scratchpad.update({
          itemId: input.item.id,
          status: input.status,
        });
        await setItems((current) => {
          const next = current.map((entry) => (entry.id === updated.id ? updated : entry));
          return input.status === "done" ? next.filter((entry) => entry.status !== "done") : next;
        });
      } else {
        await rpc.scratchpad.remove({ itemId: input.item.id });
        await setItems((current) => current.filter((entry) => entry.id !== input.item.id));
      }
    },
  });
  const busy = change.pending;
  // Parked work waits behind Show more, so what is still open leads the list.
  const shown = shownOpenWork(items, showAll);
  // Parked work is set aside behind Show more, so the folded count leaves it out too.
  const openCount = items.filter((item) => item.status !== "parked").length;
  const input = change.input;
  const error = change.error
    ? input && "title" in input
      ? t`Could not add`
      : input && "status" in input
        ? t`Could not update`
        : t`Could not remove`
    : null;

  function run(next: Change) {
    if (busy) return;
    change.run(next);
  }

  function addItem() {
    if (draft.trim()) run({ title: draft });
  }

  if (!items.length && !error && !adding && !draft.trim()) return null;

  return (
    <Collapsible
      open={!folded}
      onOpenChange={(open) => openWorkFoldedPreference.set(!open)}
      className="mt-6"
      data-testid="bot-scratchpad"
    >
      <SectionHeading
        variant="label"
        className={`flex items-center justify-between pe-1 ${folded ? "" : "mb-2"}`}
      >
        <CollapsibleTrigger className="-my-2 flex min-h-10 items-center gap-1 rounded-sm outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
          <Trans>Open work</Trans>
          {folded && openCount ? <span className="tabular-nums">{openCount}</span> : null}
          <ChevronDown
            aria-hidden="true"
            className={`size-3.5 transition-transform ${folded ? "" : "rotate-180"}`}
          />
        </CollapsibleTrigger>
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label={t`Add open work`}
          title={t`Add open work`}
          onClick={() => {
            // Adding into a folded section opens it, so the new field is never hidden.
            if (folded) openWorkFoldedPreference.set(false);
            setEditor((current) => ({ ...current, adding: folded || !current.adding }));
          }}
        >
          <Plus className="size-4" />
        </Button>
      </SectionHeading>
      {/* The box sits inside the panel: a folded panel keeps its own padding and background. */}
      <CollapsibleContent hiddenUntilFound>
        <div className="rounded-xl bg-muted/50 p-4">
          {shown.map((item) => (
            <div
              key={item.id}
              className="group -mx-2.5 flex items-start gap-2 rounded-lg px-2.5 py-2 hover:bg-accent/50"
            >
              <Checkbox
                aria-label={item.status === "done" ? t`Reopen` : t`Complete`}
                checked={item.status === "done"}
                disabled={busy}
                onCheckedChange={(checked) => run({ item, status: checked ? "done" : "open" })}
                className="mt-[3px]"
              />
              <div className="min-w-0 flex-1 break-words">
                {item.notes ? (
                  <Disclosure
                    summaryClassName={`w-full items-start text-body-lg [&>svg]:mt-1 ${item.status === "parked" ? "text-muted-foreground" : "text-foreground"}`}
                    summary={
                      <span
                        dir="auto"
                        className="min-w-0 flex-1 line-clamp-2 group-data-open/disclosure:line-clamp-none"
                      >
                        {item.title}
                      </span>
                    }
                  >
                    <div
                      className="mt-1 whitespace-pre-wrap text-body-sm text-muted-foreground"
                      dir="auto"
                    >
                      {item.notes}
                    </div>
                  </Disclosure>
                ) : (
                  <div
                    className={`text-start text-body-lg ${item.status === "parked" ? "text-muted-foreground" : "text-foreground"}`}
                    dir="auto"
                  >
                    {item.title}
                  </div>
                )}
              </div>
              {item.status === "parked" ? (
                <Button
                  variant="ghost"
                  size="icon-xs"
                  aria-label={t`Reopen`}
                  title={t`Reopen`}
                  disabled={busy}
                  onClick={() => run({ item, status: "open" })}
                  className="-mt-0.5 shrink-0 text-muted-foreground"
                >
                  <Undo2 />
                </Button>
              ) : null}
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label={t`Remove`}
                disabled={busy}
                onClick={() => {
                  change.reset();
                  setDeleteId(item.id);
                }}
                className="-mt-0.5 shrink-0 text-muted-foreground opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100 [@media(pointer:coarse)]:opacity-100"
              >
                <X />
              </Button>
            </div>
          ))}
          {items.length > shown.length ? (
            <Button
              variant="ghost"
              size="sm"
              className={`w-full text-muted-foreground ${shown.length ? "mt-2" : ""}`}
              onClick={() => setShowAll(true)}
            >
              <Trans>Show more</Trans>
            </Button>
          ) : null}
          {adding ? (
            <form
              className={`flex flex-wrap items-center gap-2 ${items.length ? "mt-2" : ""}`}
              onSubmit={(event) => {
                event.preventDefault();
                addItem();
              }}
            >
              <Input
                autoFocus
                value={draft}
                onChange={(event) => setEditor({ adding: true, draft: event.target.value })}
                placeholder={t`Add item`}
                aria-label={t`New open-work item`}
                maxLength={200}
                className="min-w-0 flex-1"
              />
              <Button type="submit" variant="secondary" disabled={busy || !draft.trim()}>
                <Trans>Add</Trans>
              </Button>
              <p className="w-full text-body-sm text-muted-foreground">
                {i18n?.locale === "vi"
                  ? "Thêm ghi chú không khởi chạy bot."
                  : t`Adding a note does not start a run.`}
              </p>
            </form>
          ) : null}
        </div>
      </CollapsibleContent>
      {pendingDelete ? (
        <ConfirmDialog
          title={<Trans>Delete "{pendingDelete.title}"?</Trans>}
          description={<Trans>This can't be undone.</Trans>}
          confirmLabel={busy ? <Trans>Deleting…</Trans> : <Trans>Delete</Trans>}
          onConfirm={() => run({ remove: true, item: pendingDelete })}
          onCancel={() => {
            setDeleteId(null);
            change.reset();
          }}
          busy={busy}
          error={error}
        />
      ) : error ? (
        <div role="alert" className="mt-2 text-body-sm text-destructive">
          {error}
        </div>
      ) : null}
    </Collapsible>
  );
}
