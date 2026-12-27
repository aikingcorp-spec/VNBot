import { Trans } from "@lingui/react/macro";
import type { SettingsScope } from "@rakazo/contracts";
import { useQuery } from "@tanstack/react-query";
import type { LiveVoiceBlock } from "../../lib/calls/live-voice-readiness";
import { useLiveVoiceReadiness } from "../../lib/calls/live-voice-readiness";
import { desktopBridge } from "../../lib/platform/desktop";
import { useSpaceQueries } from "../../lib/query/query";
import { fixedInVoiceSettings, LiveVoiceBlockText } from "./LiveVoiceBlockText";

/** The reason live control cannot start, with the providers that would let it. */
export function LiveVoiceNeeds({ block }: { block: LiveVoiceBlock }) {
  const namesProviders = fixedInVoiceSettings(block) && block !== "noVoice";
  const catalog = useQuery({
    ...useSpaceQueries().voice.catalog.queryOptions(),
    enabled: namesProviders && block !== "callModel",
  }).data;
  const names = catalog
    ?.filter((entry) => entry.realtime && !entry.realtimeOnly)
    .map((entry) => entry.name);
  const providers = names?.join(", ");
  return (
    <>
      <LiveVoiceBlockText block={block} />
      {namesProviders && block !== "callModel" && providers ? (
        <>
          {" "}
          <Trans>Supported: {providers}, or your ChatGPT plan under Account voice.</Trans>
        </>
      ) : null}
    </>
  );
}

/** Voice settings say what live control still needs, where the desktop app offers it. */
export function LiveControlVoiceNotice({ scope }: { scope: SettingsScope }) {
  const desktop = desktopBridge();
  const offered =
    Boolean(desktop?.pointAskSettings) &&
    (desktop?.platform === "win32" || desktop?.platform === "darwin");
  return offered ? <LiveControlNotice scope={scope} /> : null;
}

function LiveControlNotice({ scope }: { scope: SettingsScope }) {
  const { block, space } = useLiveVoiceReadiness(useSpaceQueries().voice, {
    callsEnabled: true,
  });
  // The Space's own voice applies here, and the account's settings cannot fix it.
  if (space && scope === "account") return null;
  if (!block || !fixedInVoiceSettings(block)) return null;
  return (
    <p className="text-body-sm text-muted-foreground" data-testid="live-control-voice">
      <Trans>Live control</Trans>: <LiveVoiceNeeds block={block} />
    </p>
  );
}
