import { Trans } from "@lingui/react/macro";
import type { LiveVoiceBlock } from "../../lib/calls/live-voice-readiness";

/** The blocks that Voice settings can fix. */
export function fixedInVoiceSettings(block: LiveVoiceBlock): boolean {
  return block !== "checking" && block !== "unreachable" && block !== "callsOff";
}

/** What keeps live control from starting, and what to do about it. */
export function LiveVoiceBlockText({ block }: { block: LiveVoiceBlock }) {
  switch (block) {
    case "checking":
      return <Trans>Checking your voice settings…</Trans>;
    case "unreachable":
      return <Trans>Couldn’t check your voice settings. Try again.</Trans>;
    case "callsOff":
      return <Trans>Voice calls are off on this server.</Trans>;
    case "noProvider":
      return <Trans>Connect a voice provider that supports live calls.</Trans>;
    case "noVoice":
      return <Trans>Choose a voice for your provider first.</Trans>;
    case "notLive":
      return <Trans>Your voice provider doesn’t support live calls. Choose one that does.</Trans>;
    case "callModel":
      return (
        <Trans>The chosen call model can’t control apps. Choose another model for calls.</Trans>
      );
    case "accountVoice":
      return (
        <Trans>
          Account voice only works after you pick an item with Point and Ask. To control apps
          directly, connect a voice provider that supports live calls.
        </Trans>
      );
    case "serverSetup":
      return (
        <Trans>
          This server’s included voice doesn’t support live calls. Connect your own voice provider.
        </Trans>
      );
    case "allowance":
      return (
        <Trans>
          Not enough included voice time is left for a live call. Connect your own voice provider.
        </Trans>
      );
  }
}
