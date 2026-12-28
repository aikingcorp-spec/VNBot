import { useLingui } from "@lingui/react/macro";
import type { Me } from "@rakazo/contracts";
import {
  FolderPlus,
  Import,
  Keyboard,
  LayoutTemplate,
  Lock,
  Monitor,
  Moon,
  Plug,
  Plus,
  ScrollText,
  Sun,
  Users,
} from "lucide-react";
import { computersAreUnavailable } from "../../lib/computers/computer-sandbox";
import { useDesktopPhoneAccess } from "../../lib/platform/use-desktop-phone-access";
import type { AppearancePreference } from "../../lib/preferences/ui-appearance";
import { uiAppearancePreference } from "../../lib/preferences/ui-appearance";
import { useRemoteEdition } from "../../lib/remote-edition";
import { useMemberLimits } from "../../lib/spaces/space-policy";
import { useSettingsNavItems } from "../settings/settings-nav";
import type { CommandPaletteAction } from "./command-palette";
import type { SettingsSection, ShellOverlay } from "./shell-overlay-url";

/** What the command menu offers: create, connect, settings sections, and appearance. */
export function usePaletteActions({
  me,
  messagingEnabled,
  onNewBot,
  onNewGroup,
  onNewSection,
  onNewSpace,
  onShortcuts,
  setOverlay,
  openSettings,
}: {
  me: Me | null | undefined;
  messagingEnabled: boolean;
  onNewBot: () => void;
  onNewGroup: () => void;
  onNewSection: () => void;
  onNewSpace: () => void;
  onShortcuts: () => void;
  setOverlay: (overlay: ShellOverlay) => void;
  openSettings: (section: SettingsSection) => void;
}): CommandPaletteAction[] {
  const { t } = useLingui();
  const edition = useRemoteEdition();
  const { phoneAccess } = useDesktopPhoneAccess();
  const navItems = useSettingsNavItems({
    isMachineOwner: me?.isMachineOwner === true,
    connection: me?.canCreateSpace !== false && edition !== "free",
    activity: me?.isMachineOwner === true && edition === "team",
    phoneAccess: Boolean(phoneAccess),
    messaging: messagingEnabled,
    wallet: Boolean(me?.paymentWalletProvider),
    computer: me?.computerSettingsEnabled === true && computersAreUnavailable(me?.sandboxProvider),
    billing: me?.billingEnabled === true,
    updates: me?.isMachineOwner === true && me.billingEnabled !== true,
    labs: Boolean(me?.labsAvailable.length),
  });
  // The sidebar disables the same choice where only the Space's owner can create bots.
  const { botsLocked } = useMemberLimits();
  return [
    ...(botsLocked
      ? []
      : [
          {
            id: "new-bot",
            label: t`New bot`,
            icon: Plus,
            onSelect: onNewBot,
          },
        ]),
    {
      id: "new-group",
      label: t`New group chat`,
      icon: Users,
      onSelect: onNewGroup,
    },
    {
      id: "new-section",
      label: t`New section`,
      icon: FolderPlus,
      onSelect: onNewSection,
    },
    ...(me?.canCreateSpace === false
      ? []
      : [
          {
            id: "new-space",
            label: t`New private space`,
            icon: Lock,
            onSelect: onNewSpace,
          },
        ]),
    {
      id: "integrations",
      label: t`Connect apps`,
      icon: Plug,
      onSelect: () => setOverlay({ kind: "integrations" }),
    },
    {
      id: "bot-templates",
      label: t`Bot catalog`,
      icon: LayoutTemplate,
      onSelect: () => setOverlay({ kind: "templates" }),
    },
    {
      id: "import-agent",
      label: t`Import an agent`,
      icon: Import,
      onSelect: () => setOverlay({ kind: "import" }),
    },
    {
      id: "keyboard-shortcuts",
      label: t`Keyboard shortcuts`,
      icon: Keyboard,
      onSelect: onShortcuts,
    },
    {
      id: "skills",
      label: t`Skills`,
      icon: ScrollText,
      onSelect: () => setOverlay({ kind: "skills" }),
    },
    ...navItems.map(({ id, label, icon, keywords }) => ({
      id: `settings-${id}`,
      label: t`Settings: ${label}`,
      keywords,
      icon,
      onSelect: () => openSettings(id),
    })),
    ...(
      [
        { value: "system", label: t`System`, icon: Monitor },
        { value: "light", label: t`Light`, icon: Sun },
        { value: "dark", label: t`Dark`, icon: Moon },
      ] satisfies { value: AppearancePreference; label: string; icon: typeof Sun }[]
    ).map(({ value, label, icon }) => ({
      id: `appearance-${value}`,
      label: t`Appearance: ${label}`,
      icon,
      checked: uiAppearancePreference.get() === value,
      onSelect: () => uiAppearancePreference.set(value),
    })),
  ];
}
