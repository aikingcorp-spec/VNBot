import { Trans, useLingui } from "@lingui/react/macro";
import type { PageAccessLevel } from "@rakazo/contracts";
import { Button, Field, FieldLabel, Input, OptionSelect } from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { X } from "lucide-react";
import { useId, useState } from "react";
import { useCopyText } from "../../lib/copy-text";
import { useSave, useSpaceQueries } from "../../lib/query/query";
import { errorText } from "../../lib/query/user-error";
import { ManualCopy, PageAccessSelect } from "./SharePopover";

export function PagePeople({
  pageId,
  url,
  editable,
}: {
  pageId: string;
  url: string | null;
  /** The page has lists that people can be allowed to change. */
  editable: boolean;
}) {
  const { t, i18n } = useLingui();
  const accessId = useId();
  const queries = useSpaceQueries();
  const read = queries.pageReviews.grants.queryOptions({ input: { pageId } });
  const grants = useQuery(read);
  const [email, setEmail] = useState("");
  const [copied, copy, copyFailed] = useCopyText();
  const grant = useSave({
    save: (email: string, rpc) => rpc.pageReviews.grant({ pageId, email }),
    stale: [read.queryKey],
    onSaved: () => setEmail(""),
  });
  const revoke = useSave({
    save: (grantId: string, rpc) => rpc.pageReviews.revoke({ pageId, grantId }),
    stale: [read.queryKey],
  });
  const vi = i18n.locale === "vi";
  const options = queries.pageReviews.spaceAccess.queryOptions({ input: { pageId } });
  const spaces = useQuery(options);
  const change = useSave({
    save: ({ spaceId, access }: { spaceId: string; access: "view" | "interact" | null }, rpc) =>
      rpc.pageReviews.setSpaceAccess({ pageId, spaceId, access }),
    stale: [options.queryKey, read.queryKey],
  });
  const access = useSave({
    save: (input: { email: string; access: PageAccessLevel }, rpc) =>
      rpc.pageReviews.grant({ pageId, ...input }),
    stale: [read.queryKey],
  });
  const pending = grant.pending || revoke.pending || access.pending || change.pending;
  const error =
    spaces.error ?? change.error ?? access.error ?? grant.error ?? revoke.error ?? grants.error;
  return (
    <div className="flex max-h-60 flex-col gap-2 overflow-y-auto border-t px-4 pt-3">
      {spaces.data?.length ? (
        <>
          <strong>{vi ? "Chia sẻ với Space" : "Share with a Space"}</strong>
          <p className="text-body-sm">
            {vi
              ? "Tương tác cho phép bình luận và lưu bộ lọc cá nhân. Không thể gọi bot của Space gốc qua liên kết này."
              : "Interact allows comments and personal filters. This link cannot call the original Space’s bot."}
          </p>
          {spaces.data.map((space) => (
            <Field key={space.id} orientation="horizontal" className="justify-between gap-2">
              <FieldLabel htmlFor={`${accessId}-${space.id}`} className="min-w-0 font-normal">
                <span className="truncate">
                  {space.name || (vi ? "Space không còn truy cập được" : "Unavailable Space")}
                </span>
              </FieldLabel>
              <OptionSelect
                id={`${accessId}-${space.id}`}
                className="w-auto shrink-0"
                size="sm"
                disabled={pending}
                value={space.access ?? ""}
                options={[
                  { value: "", label: vi ? "Không chia sẻ" : "No access" },
                  { value: "view", label: vi ? "Xem" : "View", disabled: !space.available },
                  {
                    value: "interact",
                    label: vi ? "Tương tác" : "Interact",
                    disabled: !space.available,
                  },
                ]}
                onValueChange={(value) => change.run({ spaceId: space.id, access: value || null })}
              />
            </Field>
          ))}
        </>
      ) : null}
      <form
        className="flex gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          grant.run(email.trim());
        }}
      >
        <Input
          type="email"
          aria-label={t`Account email`}
          placeholder={t`Account email`}
          required
          maxLength={254}
          value={email}
          readOnly={pending}
          onChange={(event) => setEmail(event.target.value)}
        />
        <Button type="submit" disabled={pending || !email.trim()}>
          <Trans>Add</Trans>
        </Button>
      </form>
      {!grants.isError && grants.data?.length ? (
        <ul className="flex flex-col gap-1">
          {grants.data.map((person) => (
            <li key={person.id} className="flex items-center justify-between gap-2">
              <span className="min-w-0 flex-1 truncate text-body-sm">{person.email}</span>
              {editable ? (
                <PageAccessSelect
                  label={t`What ${person.email} can do`}
                  value={person.access}
                  disabled={pending}
                  onChange={(next) => access.run({ email: person.email, access: next })}
                />
              ) : null}
              <Button
                variant="ghost"
                size="icon-sm"
                disabled={pending}
                aria-label={t`Remove access for ${person.email}`}
                onClick={() => revoke.run(person.id)}
              >
                <X />
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
      {error ? (
        <p role="alert" className="text-label text-destructive">
          {errorText(error)}
        </p>
      ) : null}
      {url &&
      (spaces.data?.some((space) => space.access) || (!grants.isError && grants.data?.length)) ? (
        copyFailed ? (
          <ManualCopy url={url} />
        ) : (
          <Button variant="outline" onClick={() => copy(url)}>
            {copied ? <Trans>Copied</Trans> : <Trans>Copy review link</Trans>}
          </Button>
        )
      ) : null}
    </div>
  );
}
