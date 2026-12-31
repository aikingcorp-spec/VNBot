import type { ComponentProps } from "react";
import { Suspense } from "react";
import { desktopBridge } from "../../../lib/platform/desktop";
import { lazyComponent } from "../../../lib/platform/preload-recovery";
import { isApplePlatform } from "../shell-shortcuts";
import { KeyboardShortcuts } from "../use-shell-dialogs";

const LazyShellDialogs = lazyComponent(() =>
  import("../shell-dialogs").then((module) => module.ShellDialogs),
);
export function ShellDialogs(props: ComponentProps<typeof LazyShellDialogs>) {
  return (
    <Suspense fallback={null}>
      <LazyShellDialogs {...props} />
    </Suspense>
  );
}
const LazyAppOverlays = lazyComponent(() =>
  import("../shell-overlays").then((module) => module.AppOverlays),
);
export function AppOverlays(props: ComponentProps<typeof LazyAppOverlays>) {
  return (
    <Suspense fallback={null}>
      <LazyAppOverlays {...props} />
    </Suspense>
  );
}
const LazySettingsOverlays = lazyComponent(() =>
  import("../shell-overlays").then((module) => module.SettingsOverlays),
);
export function SettingsOverlays(props: ComponentProps<typeof LazySettingsOverlays>) {
  return (
    <Suspense fallback={null}>
      <LazySettingsOverlays {...props} />
    </Suspense>
  );
}
const LazyComputerOverlay = lazyComponent(() =>
  import("../shell-overlays").then((module) => module.ComputerOverlay),
);
export function ComputerOverlay(props: ComponentProps<typeof LazyComputerOverlay>) {
  return (
    <Suspense fallback={null}>
      <LazyComputerOverlay {...props} />
    </Suspense>
  );
}

export function ShellShortcuts(props: Omit<ComponentProps<typeof KeyboardShortcuts>, "host">) {
  return (
    <KeyboardShortcuts
      {...props}
      host={{ desktop: Boolean(desktopBridge()), apple: isApplePlatform() }}
    />
  );
}
