import { useLingui } from "@lingui/react/macro";
import type { PluginMarketplaceEntry } from "@rakazo/contracts";
import { Lock } from "lucide-react";
import { isForeignProductName } from "../../lib/catalog-text";
export const advancedPlugin = (entry: PluginMarketplaceEntry) =>
  Boolean(entry.runtimeNotice) || (!entry.official && ["Cursor", "xAI"].includes(entry.registry));

export const lockedPlugin = (entry: PluginMarketplaceEntry, installed: boolean) =>
  entry.registry === "AIKING" &&
  entry.official &&
  entry.includedWithSubscription &&
  entry.supportedHere === false &&
  !installed;
export function UnavailablePlugin({ entry }: { entry: PluginMarketplaceEntry }) {
  const { i18n } = useLingui();
  const vi = i18n.locale === "vi";
  if (isForeignProductName(entry.displayName)) return null;
  return (
    <div className="flex items-center gap-2 px-2.5 py-3">
      <Lock size={16} />
      <strong>{entry.displayName}</strong>
      <span className="text-body-sm">
        {entry.runtimes?.length && entry.runtimes.every((r) => r === "cloud")
          ? "VNBot Cloud"
          : vi
            ? "Chưa hỗ trợ trên máy này"
            : "Unavailable on this computer"}
      </span>
    </div>
  );
}
