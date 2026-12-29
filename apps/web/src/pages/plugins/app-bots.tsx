import { Trans, useLingui } from "@lingui/react/macro";
import type { Connection } from "@rakazo/contracts";
import { BotAvatar, Checkbox, SectionHeading } from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { useSpaceQueries } from "../../lib/query/query";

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
  onChange: (access: { allBots: boolean; botIds: string[] }) => void;
}) {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const bots = useQuery(queries.bots.list.queryOptions()).data ?? [];
  const allBots = row.allBots !== false;
  const chosen = allBots ? bots.map(({ id }) => id) : (row.botIds ?? []);
  if (!bots.length) return null;
  const { displayName } = row;
  const toggle = (id: string) =>
    onChange({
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
          onToggle={() => onChange({ allBots: !allBots, botIds: allBots ? chosen : [] })}
        >
          {t`All bots, new ones too`}
        </Option>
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
    // biome-ignore lint/a11y/noLabelWithoutControl: the checkbox inside is the control
    <label
      className={`flex min-h-12 min-w-0 cursor-pointer items-center gap-3 rounded-2xl border bg-background px-3 py-2 text-body text-foreground transition-colors ${
        checked ? "border-primary ring-1 ring-primary" : "border-border hover:border-foreground/30"
      }`}
    >
      <Checkbox checked={checked} disabled={disabled} onCheckedChange={onToggle} />
      <span className="min-w-0 flex-1">{children}</span>
    </label>
  );
}
