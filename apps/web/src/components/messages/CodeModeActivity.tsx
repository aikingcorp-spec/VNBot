import { Trans } from "@lingui/react/macro";
import type { CodeModeActivity, ThreadMessage } from "@rakazo/contracts";
import { Disclosure } from "@rakazo/ui-web/components/ui/disclosure";
import { useRef, useState } from "react";
import { useSpaceRpc } from "../../lib/query/space-rpc";

function activityStatus(status: string) {
  switch (status) {
    case "completed":
    case "returned":
      return <Trans>Completed</Trans>;
    case "quiet":
      return <Trans>No reply</Trans>;
    case "running":
      return <Trans>Running</Trans>;
    case "paused":
      return <Trans>Paused</Trans>;
    case "cancelled":
      return <Trans>Cancelled</Trans>;
    case "terminated":
      return <Trans>Stopped</Trans>;
    case "skipped":
      return <Trans>Skipped</Trans>;
    case "timed_out":
      return <Trans>Time limit reached</Trans>;
    case "interactive":
    case "too_large":
    case "tool_limit":
    case "failed":
    case "quiet_failed":
    case "runner_error":
    case "script_error":
    case "tool_error":
      return <Trans>Couldn't finish</Trans>;
    default:
      return <Trans>Unknown</Trans>;
  }
}

export function CodeModeDetails({ message }: { message: Pick<ThreadMessage, "threadId" | "id"> }) {
  const rpc = useSpaceRpc();
  const [entries, setEntries] = useState<CodeModeActivity[]>();
  const loading = useRef(false);
  const [failed, setFailed] = useState(false);
  return (
    <Disclosure
      summary={<Trans>Code Mode for this run</Trans>}
      className="max-w-full text-body-sm"
      onOpenChange={async (open) => {
        if (!open || entries || loading.current) return;
        loading.current = true;
        setFailed(false);
        try {
          setEntries(
            await rpc.threads.codeModeActivity({
              threadId: message.threadId,
              messageId: message.id,
            }),
          );
        } catch {
          setFailed(true);
        } finally {
          loading.current = false;
        }
      }}
    >
      {failed ? (
        <Trans>Couldn’t load activity. Reopen to retry.</Trans>
      ) : !entries ? (
        <Trans>Loading…</Trans>
      ) : !entries.length ? (
        <Trans>No script available.</Trans>
      ) : (
        entries.map((item, i) => (
          <Disclosure
            key={i}
            className="my-1 rounded-md border p-2"
            summary={
              <>
                {item.replay ? <Trans>Replay</Trans> : <Trans>Generated</Trans>}
                <span>{activityStatus(item.outcome)}</span>
                <span>{item.durationMs} ms</span>
              </>
            }
          >
            <div className="text-muted-foreground">
              <Trans>
                Tool data {item.inputBytes} bytes, returned {item.outputBytes} bytes
              </Trans>
            </div>
            <ol className="list-inside list-decimal">
              {item.calls.map((c, j) => (
                <li key={j}>
                  {c.name} ({activityStatus(c.status)})
                </li>
              ))}
            </ol>
            {item.source === null ? (
              <Trans>Source withheld for privacy.</Trans>
            ) : (
              <pre
                dir="ltr"
                className="mt-2 max-h-80 overflow-auto whitespace-pre-wrap break-all rounded bg-muted p-2 text-body-sm"
              >
                <code>{item.source}</code>
              </pre>
            )}
          </Disclosure>
        ))
      )}
    </Disclosure>
  );
}
