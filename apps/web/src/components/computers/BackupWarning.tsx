import { Trans } from "@lingui/react/macro";
import type { ComputerStatus } from "@rakazo/contracts";
import { backupNotice } from "@rakazo/i18n/computer-preview";
import { Disclosure } from "@rakazo/ui-web/components/ui/disclosure";

export function BackupWarning({
  backup,
}: {
  backup: NonNullable<ComputerStatus["backupWarning"]>;
}) {
  const notice = backupNotice({
    backupLimit: { unit: backup.reason, maximum: backup.limit, selected: backup.size },
  });
  const quantity = (n: number) =>
    backup.reason === "bytes"
      ? `${(n / 1024 ** 3).toLocaleString("vi-VN", { maximumFractionDigits: 3 })} GiB`
      : `${n.toLocaleString("vi-VN")} file`;
  const limit = quantity(backup.limit);
  const size = backup.size == null ? undefined : quantity(backup.size);
  const legacyDetail = size ? (
    <Trans>
      Máy bot chưa được sao lưu ({size} / giới hạn {limit}).
    </Trans>
  ) : (
    <Trans>Máy bot chưa được sao lưu vì vượt giới hạn {limit}.</Trans>
  );
  return (
    <Disclosure
      summary={size ? (notice?.summary ?? legacyDetail) : legacyDetail}
      className="mt-2 min-w-0 text-body text-warning"
      contentClassName="pt-1 text-muted-foreground"
    >
      {notice?.start}
      {size && <p className="mt-1 text-caption">{legacyDetail}</p>}
    </Disclosure>
  );
}
