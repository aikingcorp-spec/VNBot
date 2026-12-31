import { Trans, useLingui } from "@lingui/react/macro";
import type { ComputerSize, ComputerSizeSetting } from "@rakazo/contracts";
import { SAME_AS_ACCOUNT_SIZE } from "@rakazo/contracts";
import { computerName } from "@rakazo/i18n/computer-usage";
import { Button, Field, FieldLabel, RadioGroup, RadioGroupItem } from "@rakazo/ui-web";
import { useId } from "react";
import { formatCredits } from "../../lib/billing/enterprise/credits";

type Credits = NonNullable<ComputerSizeSetting["credits"]>;

export function usePowerName() {
  const { t } = useLingui();
  return (size: ComputerSize) =>
    size === "small" ? t`Nhẹ` : size === "standard" ? t`Thường` : t`Mạnh`;
}

/** Each power level with what it spends and about how long the credits left last at it. */
export function ComputerPowerLevels({
  credits,
  value,
  followsMembers,
  disabled,
  onChange,
}: {
  credits: Credits;
  value: ComputerSize | typeof SAME_AS_ACCOUNT_SIZE;
  /** A Space can also leave the level to each member. */
  followsMembers: boolean;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  const { t, i18n } = useLingui();
  const powerName = usePowerName();
  const id = useId();

  // Rounded down, so a level never promises more time than the credits left pay for.
  function lastsFor(creditsPerHour: number) {
    if (credits.left <= 0) return t`Đã hết credits`;
    const total = Math.floor((credits.left / creditsPerHour) * 60);
    if (total === 0) return t`Dưới 1 phút`;
    const hours = Math.floor(total / 60);
    const minutes = total % 60;
    if (hours === 0) return t`Dùng được khoảng ${minutes} phút`;
    if (hours >= 10 || minutes === 0) return t`Dùng được khoảng ${hours} giờ`;
    return t`Dùng được khoảng ${hours} giờ ${minutes} phút`;
  }

  const row = "items-start gap-3 py-2.5";
  const label =
    "w-full flex-1 cursor-pointer flex-col items-stretch gap-0 font-normal text-foreground";
  return (
    <RadioGroup
      className="mt-1 gap-0 divide-y divide-border"
      aria-label={t`Sức mạnh máy`}
      value={value}
      disabled={disabled}
      onValueChange={(next) => onChange(String(next))}
    >
      {followsMembers && (
        <Field orientation="horizontal" className={row}>
          <RadioGroupItem id={`${id}-account`} value={SAME_AS_ACCOUNT_SIZE} className="mt-0.5" />
          <FieldLabel htmlFor={`${id}-account`} className={label}>
            <Trans>Theo mức của từng người</Trans>
          </FieldLabel>
        </Field>
      )}
      {credits.levels.map(({ size, creditsPerHour, plan }) => {
        const rate = formatCredits(creditsPerHour, i18n.locale);
        const planName = plan === "pro" ? "Pro" : "Standard";
        return (
          <Field
            key={size}
            orientation="horizontal"
            className={row}
            data-testid={`computer-power-${size}`}
          >
            <RadioGroupItem id={`${id}-${size}`} value={size} className="mt-0.5" />
            <FieldLabel htmlFor={`${id}-${size}`} className={label}>
              <span className="flex flex-wrap justify-between gap-x-3 text-body">
                <span>{powerName(size)}</span>
                <span className="text-muted-foreground tabular-nums">
                  <Trans>{rate} credits mỗi giờ</Trans>
                </span>
              </span>
              <span className="block text-body-sm text-muted-foreground">
                {plan ? <Trans>Có trên gói {planName}</Trans> : lastsFor(creditsPerHour)}
              </span>
            </FieldLabel>
          </Field>
        );
      })}
    </RadioGroup>
  );
}

/** A running computer keeps its level until it starts again; this starts it again now. */
export function ComputerRestart({
  restart,
  canRestart,
  pending,
  disabled,
  onRestart,
}: {
  restart: Credits["restarts"][number];
  canRestart: boolean;
  pending: boolean;
  disabled: boolean;
  onRestart: () => void;
}) {
  const powerName = usePowerName();
  const name = computerName({
    scope: restart.name === null ? "team" : "dedicated",
    botName: restart.name,
  });
  const running = powerName(restart.runningSize);
  const next = powerName(restart.nextSize);
  return (
    <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted/50 p-3">
      <div className="min-w-0 flex-1 basis-56 text-body-sm">
        <p>
          <Trans>
            {name} đang chạy ở mức {running}. Mức {next} áp dụng khi máy khởi động lại.
          </Trans>
        </p>
        {canRestart && (
          <p className="text-muted-foreground">
            <Trans>File vẫn giữ nguyên, chương trình đang chạy sẽ dừng.</Trans>
          </p>
        )}
      </div>
      {canRestart && (
        <Button variant="secondary" size="sm" disabled={disabled} onClick={onRestart}>
          {pending ? <Trans>Đang khởi động lại…</Trans> : <Trans>Khởi động lại ngay</Trans>}
        </Button>
      )}
    </div>
  );
}
