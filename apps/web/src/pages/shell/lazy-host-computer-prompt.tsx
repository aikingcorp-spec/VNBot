import type { Me } from "@rakazo/contracts";
import { bestEffort } from "@rakazo/logging/best-effort";
import { Suspense, useEffect, useState } from "react";
import { ErrorBoundary } from "../../components/ErrorBoundary";
import { desktopBridge } from "../../lib/platform/desktop";
import { lazyComponent } from "../../lib/platform/preload-recovery";
import { rpc } from "../../lib/query/rpc";

const HostComputerDialog = lazyComponent(() =>
  import("./host-computer-prompt").then((module) => module.HostComputerDialog),
);

// A fresh account read may come from a different landing Space while this one is paused.
export function withHostComputerChoice(previous: Me | null | undefined, next: Me) {
  if (!previous) return next;
  if (previous.userId !== next.userId) return previous;
  const { computerHost, canChooseHostComputer, sandboxProvider } = next;
  return { ...previous, computerHost, canChooseHostComputer, sandboxProvider };
}

export function LazyHostComputerPrompt({
  initialMe,
  onMeUpdated,
}: {
  initialMe?: Me;
  onMeUpdated?: (update: (previous: Me | null | undefined) => Me | null | undefined) => void;
}) {
  const desktop = desktopBridge();
  const [activeMe, setActiveMe] = useState<Me | undefined>(initialMe);
  const [configuring, setConfiguring] = useState(false);
  const [open, setOpen] = useState(false);

  useEffect(
    () =>
      desktop?.computer?.onConfigure(() => {
        void bestEffort(
          "open host computer settings",
          rpc.me().then((me) => {
            setActiveMe(me);
            if (me.canChooseHostComputer) {
              setConfiguring(me.computerHost != null);
              setOpen(true);
            }
          }),
        );
      }),
    [desktop],
  );

  useEffect(() => {
    setActiveMe(initialMe);
    if (
      desktop &&
      initialMe?.canChooseHostComputer &&
      initialMe.computerHostRequested &&
      !initialMe.computerHost
    ) {
      setConfiguring(false);
      setOpen(true);
    } else {
      setOpen(false);
    }
  }, [desktop, initialMe]);

  if (!open) return null;
  return (
    <ErrorBoundary fallback={null}>
      <Suspense fallback={null}>
        <HostComputerDialog
          configuring={configuring}
          activeMe={activeMe}
          onActiveMeChange={setActiveMe}
          onClose={() => setOpen(false)}
          onMeUpdated={
            onMeUpdated && ((me) => onMeUpdated((previous) => withHostComputerChoice(previous, me)))
          }
        />
      </Suspense>
    </ErrorBoundary>
  );
}
