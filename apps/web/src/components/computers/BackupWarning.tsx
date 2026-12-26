import { Trans } from "@lingui/react/macro";
import type { ComputerStatus } from "@rakazo/contracts";
import { backupLimitNotice } from "@rakazo/i18n/computer-preview";
import { Disclosure } from "@rakazo/ui-web/components/ui/disclosure";

export function BackupWarning({
  backup,
}: {
  backup: NonNullable<ComputerStatus["backupWarning"] | ComputerStatus["backupLimit"]>;
}) {
  const legacy = "reason" in backup ? backup : undefined;
  const measured =
    "unit" in backup
      ? backup
      : { unit: backup.reason, maximum: backup.limit, selected: backup.size };
  const { summary, start } = backupLimitNotice(measured);
  const quantity = (n: number) =>
    measured.unit === "bytes"
      ? `${(n / 1024 ** 3).toLocaleString("vi-VN", { maximumFractionDigits: 3 })} GiB`
      : `${n.toLocaleString("vi-VN")} file`;
  const limit = legacy && quantity(legacy.limit);
  const size = legacy?.size == null ? undefined : quantity(legacy.size);
  const legacyDetail =
    limit &&
    (size ? (
      <Trans>
        Máy bot chưa được sao lưu ({size} / giới hạn {limit}).
      </Trans>
    ) : (
      <Trans>Máy bot chưa được sao lưu vì vượt giới hạn {limit}.</Trans>
    ));
  return (
    <Disclosure
      summary={!size && legacyDetail ? legacyDetail : summary}
      className="mt-2 min-w-0 text-body text-warning"
      contentClassName="pt-1 text-muted-foreground"
    >
      {start}
      {size && legacyDetail && <p className="mt-1 text-caption">{legacyDetail}</p>}
    </Disclosure>
  );
}
