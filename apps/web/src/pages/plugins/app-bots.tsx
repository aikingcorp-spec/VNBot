import { Trans, useLingui } from "@lingui/react/macro";
import type { Connection } from "@rakazo/contracts";
import { sameMcpServerAccess } from "@rakazo/core";
import { BotAvatar, Checkbox, FieldLabel, SectionHeading } from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { Notice } from "../../components/Notice";
import { useSpaceQueries } from "../../lib/query/query";

type Access = { allBots: boolean; botIds: string[] };

/** Which bots may use a connected account. Every bot may, later ones included, until one is left out. */
export function AppBots({
  row,
  named,
  disabled,
  onChange,
}: {
  row: Connection;
  /** Says whose bots these are when an app has several accounts. */
  named: boolean;
  disabled: boolean;
  onChange: (access: Access & { expectedAccess?: Access }) => void;
}) {
  const { t } = useLingui();
  const [confirming, setConfirming] = useState<(Access & { expectedAccess: Access }) | null>(null);
  const [changed, setChanged] = useState(false);
  const queries = useSpaceQueries();
  const bots = useQuery(queries.bots.list.queryOptions()).data ?? [];
  const allBots = row.allBots !== false;
  const chosen = allBots ? bots.map(({ id }) => id) : (row.botIds ?? []);
  if (!bots.length) return null;
  const { displayName } = row;
  function change(next: Access) {
    setChanged(false);
    if (row.organization && next.allBots !== allBots)
      setConfirming({ ...next, expectedAccess: { allBots, botIds: chosen } });
    else onChange(next);
  }
  const toggle = (id: string) =>
    change({
      allBots: false,
      botIds: chosen.includes(id) ? chosen.filter((bot) => bot !== id) : [...chosen, id],
    });
  return (
    <section data-testid="app-bots" className="space-y-2.5">
      <SectionHeading as="h3">
        {named ? (
          <Trans>Which bots can use {displayName}?</Trans>
        ) : (
          <Trans>Which bots can use it?</Trans>
        )}
      </SectionHeading>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        <Option
          checked={allBots}
          disabled={disabled}
          onToggle={() => change({ allBots: !allBots, botIds: allBots ? chosen : [] })}
        >
          {t`All bots, new ones too`}
        </Option>
        {row.organization ? (
          <div className="col-span-full text-body-sm text-muted-foreground">
            <Trans>Bots in this Space</Trans>
          </div>
        ) : null}
        {bots.map((bot) => (
          <Option
            key={bot.id}
            checked={chosen.includes(bot.id)}
            disabled={disabled}
            onToggle={() => toggle(bot.id)}
          >
            <span className="flex min-w-0 items-center gap-2.5">
              <BotAvatar color={bot.color} avatarSet={bot.avatarSet} identity={bot.id} size={30} />
              <span className="truncate">{bot.name}</span>
            </span>
          </Option>
        ))}
      </div>
      {changed ? (
        <Notice tone="error">
          <Trans>Bot access changed. Review which bots can use this account and try again.</Trans>
        </Notice>
      ) : null}
      {confirming ? (
        <ConfirmDialog
          title={t`Change access in all Spaces?`}
          description={
            confirming.allBots
              ? t`Every bot in every Space in your organization will be able to use this account. This will clear the bot selections in all Spaces.`
              : t`Only the bots selected here will keep access to this account. All other bots, including bots you cannot see here and bots in other Spaces, will lose access until someone selects them in their Space.`
          }
          confirmLabel={t`Change access`}
          confirmDisabled={disabled}
          variant="default"
          onCancel={() => setConfirming(null)}
          onConfirm={() => {
            setConfirming(null);
            if (!sameMcpServerAccess(confirming.expectedAccess, { allBots, botIds: chosen })) {
              setChanged(true);
              return;
            }
            onChange(confirming);
          }}
        />
      ) : null}
    </section>
  );
}

function Option({
  checked,
  disabled,
  onToggle,
  children,
}: {
  checked: boolean;
  disabled: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}) {
  return (
    <FieldLabel
      className={`flex min-h-12 w-full min-w-0 cursor-pointer items-center gap-3 rounded-2xl border bg-background px-3 py-2 text-body text-foreground transition-colors ${
        checked ? "border-primary ring-1 ring-primary" : "border-border hover:border-foreground/30"
      }`}
    >
      <Checkbox checked={checked} disabled={disabled} onCheckedChange={onToggle} />
      <span className="min-w-0 flex-1">{children}</span>
    </FieldLabel>
  );
}
