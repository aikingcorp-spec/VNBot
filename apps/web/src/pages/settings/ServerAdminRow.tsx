import { Trans, useLingui } from "@lingui/react/macro";
import type { Me } from "@rakazo/contracts";
import { VNBOT_HELP } from "@rakazo/core";
import { serverAdminCopy } from "@rakazo/i18n/server-admin";
import { Button, buttonVariants, useCopyText } from "@rakazo/ui-web";
import { useState } from "react";
import { Link } from "react-router-dom";
import { SettingsRow } from "../../components/settings/SettingsRows";

export function ServerAdminRow({
  setup,
  email,
  isMachineOwner = false,
}: {
  setup: NonNullable<Me["serverAdminSetup"]>;
  email: string;
  isMachineOwner?: boolean;
}) {
  const { t } = useLingui();
  const [open, setOpen] = useState(false);
  const [copied, copy] = useCopyText();
  const info = serverAdminCopy(setup, email, isMachineOwner);
  const label = <span data-setting-label={t`Server admin`}>{info.title}</span>;
  const guide = (
    <a
      className="text-body-sm underline underline-offset-2"
      href={VNBOT_HELP.serverAdmin}
      target="_blank"
      rel="noopener noreferrer"
    >
      <Trans>Setup guide</Trans>
    </a>
  );
  if (!info.command)
    return (
      <SettingsRow
        label={label}
        control={
          setup.role === "admin" ? (
            <Link className={buttonVariants({ size: "sm", variant: "secondary" })} to="/admin">
              <Trans>Open admin</Trans>
            </Link>
          ) : (
            guide
          )
        }
      />
    );
  const command = info.command;
  return (
    <SettingsRow
      label={label}
      description={info.detail}
      control={
        <Button size="sm" variant="secondary" aria-expanded={open} onClick={() => setOpen(!open)}>
          {info.action}
        </Button>
      }
    >
      {open ? (
        <div className="mt-3 space-y-2 text-body-sm">
          <p>{info.instructions}</p>
          <code dir="ltr" className="block break-all rounded-lg bg-muted p-3">
            {info.commandPreview}
          </code>
          {info.commandPreview !== command ? (
            <p>
              <Trans>
                Use Copy command to include the launcher that loads your server settings.
              </Trans>
            </p>
          ) : null}
          <div className="flex items-center gap-3">
            <Button size="sm" variant="secondary" onClick={() => void copy(command)}>
              {copied ? t`Copied` : t`Copy command`}
            </Button>
            {guide}
          </div>
        </div>
      ) : null}
    </SettingsRow>
  );
}
