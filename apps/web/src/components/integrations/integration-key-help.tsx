import { Trans } from "@lingui/react/macro";
import { VNBOT_HELP } from "@rakazo/core";
import { useQuery } from "@tanstack/react-query";
import { useSpaceQueries } from "../../lib/query/query";

/** Why this computer asks for a key before apps can connect, and where the key comes from. */
export function IntegrationKeyHelp() {
  return (
    <p className="text-body-sm text-muted-foreground">
      <Trans>
        This server signs in to Gmail, Google Drive, GitHub and other apps through one service.
        Paste its key once, then connect each app with one tap.
      </Trans>{" "}
      <a
        href={VNBOT_HELP.integrationKey}
        target="_blank"
        rel="noopener noreferrer"
        className="underline"
      >
        <Trans>How to get the key</Trans>
      </a>
    </p>
  );
}

/** Whether this computer still waits for the key that most apps connect through. */
export function useIntegrationKeyMissing(): boolean {
  const providers = useQuery(useSpaceQueries().integrationSetup.get.queryOptions()).data?.providers;
  return Boolean(providers?.length) && !providers?.some((entry) => entry.configured);
}
