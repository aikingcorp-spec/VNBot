import type { Bot, Me } from "@rakazo/contracts";
import type { ComponentProps, Dispatch, SetStateAction } from "react";
import { ComputerModeNotice } from "../host-computer-prompt";
import { ComputerPanel } from "./computer-panel";

type PanelProps = Omit<
  ComponentProps<typeof ComputerPanel>,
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
  onMeUpdated: ComponentProps<typeof ComputerPanel>["onMeUpdated"];
  setBootstrapMe: Dispatch<SetStateAction<Me | null | undefined>>;
  holdComputerRecovery: () => void;
  onOpenComputerSettings: () => void;
}) {
  if (!active) return null;
  return (
    <>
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
    </>
  );
}
