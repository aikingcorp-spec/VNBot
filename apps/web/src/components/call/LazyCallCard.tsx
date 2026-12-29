import { Suspense } from "react";
import { useCallSession } from "../../lib/calls/call-session";
import { lazyComponent } from "../../lib/platform/preload-recovery";
import { ErrorBoundary } from "../ErrorBoundary";

const CallCard = lazyComponent(() => import("./CallCard").then((module) => module.CallCard));
const CallReturnBar = lazyComponent(() =>
  import("./CallCard").then((module) => module.CallReturnBar),
);

/** Active call window; stays out of the initial chat chunk until a call starts. */
export function LazyCallCard({ onSettings }: { onSettings: () => void }) {
  const call = useCallSession();
  if (!call) return null;
  return (
    <ErrorBoundary fallback={null}>
      <Suspense fallback={null}>
        <CallCard onSettings={onSettings} />
      </Suspense>
    </ErrorBoundary>
  );
}

/** Minimized call bar; loads only while a call is minimized. */
export function LazyCallReturnBar() {
  const call = useCallSession();
  if (!call?.minimized) return null;
  return (
    <ErrorBoundary fallback={null}>
      <Suspense fallback={null}>
        <CallReturnBar />
      </Suspense>
    </ErrorBoundary>
  );
}
