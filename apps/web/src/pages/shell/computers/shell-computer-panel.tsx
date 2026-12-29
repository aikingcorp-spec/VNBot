import type { Bot, Me } from "@rakazo/contracts";
import type { ComponentProps, Dispatch, SetStateAction } from "react";
import { Suspense } from "react";
import { lazyComponent } from "../../../lib/platform/preload-recovery";
import type { ComputerPanel as ComputerPanelType } from "./computer-panel";

const ComputerPanel = lazyComponent(() =>
  import("./computer-panel").then((module) => module.ComputerPanel),
);
const ComputerModeNotice = lazyComponent(() =>
  import("../host-computer-prompt").then((module) => module.ComputerModeNotice),
);

type PanelProps = Omit<
  ComponentProps<typeof ComputerPanelType>,
  "me" | "onMeUpdated" | "onRecovered" | "onOpenComputerSettings"
>;

export function ShellComputerPanel({
  active,
  me,
  bootstrapMe,
  panelProps,
  onMeUpdated,
  setBootstrapMe,
  holdComputerRecovery,
  onOpenComputerSettings,
}: {
  active: Bot | null | undefined;
  me: Me | undefined;
  bootstrapMe: Me | null | undefined;
  panelProps: (bot: Bot) => PanelProps;
  onMeUpdated: ComponentProps<typeof ComputerPanelType>["onMeUpdated"];
  setBootstrapMe: Dispatch<SetStateAction<Me | null | undefined>>;
  holdComputerRecovery: () => void;
  onOpenComputerSettings: () => void;
}) {
  if (!active) return null;
  return (
    <Suspense fallback={<div className="aspect-[16/10] rounded-xl bg-muted/50" />}>
      <ComputerModeNotice me={me} />
      <ComputerPanel
        {...panelProps(active)}
        me={me ?? bootstrapMe ?? undefined}
        onMeUpdated={onMeUpdated}
        onRecovered={(sandboxProvider) => {
          setBootstrapMe((prev) => (prev ? { ...prev, sandboxProvider } : prev));
          holdComputerRecovery();
        }}
        onOpenComputerSettings={onOpenComputerSettings}
      />
    </Suspense>
  );
}
