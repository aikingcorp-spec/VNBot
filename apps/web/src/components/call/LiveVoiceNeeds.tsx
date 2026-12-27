import { Trans } from "@lingui/react/macro";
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
export function LiveControlVoiceNotice() {
  const desktop = desktopBridge();
  const offered =
    Boolean(desktop?.pointAskSettings) &&
    (desktop?.platform === "win32" || desktop?.platform === "darwin");
  return offered ? <LiveControlNotice /> : null;
}

function LiveControlNotice() {
  const { block } = useLiveVoiceReadiness(useSpaceQueries().voice, {
    callsEnabled: true,
  });
  if (!block || !fixedInVoiceSettings(block)) return null;
  return (
    <p className="text-body-sm text-muted-foreground" data-testid="live-control-voice">
      <Trans>Live control</Trans>: <LiveVoiceNeeds block={block} />
    </p>
  );
}
