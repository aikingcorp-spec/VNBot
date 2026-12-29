import { useLingui } from "@lingui/react/macro";
import { useTimeout } from "@rakazo/chat-ui/hooks";
import type { AwakeHours, ComputerStatus } from "@rakazo/contracts";
import { awakeChoices } from "@rakazo/i18n/computer-usage";
import {
  Button,
  DropdownMenuItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  OptionSelect,
  toast,
} from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { useEffect } from "react";
import { computerUpdates } from "../../lib/computers/computer-updates";
import { useSave, useSpaceQueries } from "../../lib/query/query";
import { errorText } from "../../lib/query/user-error";
import { SettingsRow } from "../settings/SettingsRows";

export function ComputerAwake({ botId, menu }: { botId: string; menu?: ComputerStatus }) {
  const { t } = useLingui();
  const read = useSpaceQueries().computer.status.queryOptions({ input: { botId } });
  const { data, refetch, isError, isFetching } = useQuery({ ...read, placeholderData: menu });
  const until = data?.awakeUntil;
  useEffect(
    () =>
      computerUpdates.subscribe(() => {
        void refetch();
      }),
    [refetch],
  );
  useTimeout(
    () => {
      void refetch();
    },
    until && Date.parse(until) > Date.now() ? Date.parse(until) - Date.now() : null,
    until,
  );
  const change = useSave({
    save: ({ computerId, hours }: { computerId: string; hours: AwakeHours }, rpc) =>
      rpc.computer.keepAwake({ botId, computerId, hours }),
    write: (saved, _, set) => set(read.queryKey, () => saved),
    stale: [read.queryKey],
    onFailed: (error) => toast.error(errorText(error, t`Could not change automatic sleep`)),
  });
  const computerId = data?.computerId;
  if (isError) {
    const label = t`Could not check automatic sleep`;
    const retry = () => void refetch();
    return menu ? (
      <DropdownMenuItem disabled={isFetching} closeOnClick={false} onClick={retry}>
        <span className="flex-1">{label}</span>
        <span className="text-muted-foreground">{t`Retry`}</span>
      </DropdownMenuItem>
    ) : (
      <SettingsRow
        label={label}
        control={
          <Button size="sm" variant="outline" disabled={isFetching} onClick={retry}>
            {t`Retry`}
          </Button>
        }
      />
    );
  }
  if (
    data?.botId !== botId ||
    !computerId ||
    until === undefined ||
    (menu && computerId !== menu.computerId)
  )
    return null;
  const choices = awakeChoices(until);
  if (menu)
    return (
      <DropdownMenuSub>
        <DropdownMenuSubTrigger disabled={change.pending}>{choices.label}</DropdownMenuSubTrigger>
        <DropdownMenuSubContent>
          <div className="px-1.5 py-1 text-label text-muted-foreground">
            {until ? <div>{choices.current}</div> : null}
            <div>{choices.detail}</div>
          </div>
          {choices.options.map((option) => (
            <DropdownMenuItem
              key={option.value}
              disabled={change.pending}
              closeOnClick={false}
              onClick={() => change.run({ computerId, hours: option.hours })}
            >
              {option.label}
            </DropdownMenuItem>
          ))}
        </DropdownMenuSubContent>
      </DropdownMenuSub>
    );
  return (
    <SettingsRow
      label={choices.label}
      description={choices.detail}
      control={
        <OptionSelect
          aria-label={choices.label}
          size="sm"
          value={until ? null : "0"}
          placeholder={choices.current}
          options={choices.options}
          disabled={change.pending}
          onValueChange={(value) => {
            const option = choices.options.find((o) => o.value === value);
            if (option) change.run({ computerId, hours: option.hours });
          }}
        />
      }
    />
  );
}
