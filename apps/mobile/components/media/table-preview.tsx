import { useLingui } from "@lingui/react/macro";
import { tableDocument } from "@rakazo/core";
import * as Clipboard from "expo-clipboard";
import { useMemo } from "react";
import type { PreviewContent } from "../../lib/artifacts/artifact-preview";
import { useMobileTokens } from "../../lib/native/native";
import { rtlLayout, showAlert } from "../../lib/native/system";
import { SandboxedHtmlPreview } from "./sandboxed-html-preview";

export function TablePreview({ table }: { table: Extract<PreviewContent, { kind: "table" }> }) {
  const { t } = useLingui();
  const colors = useMobileTokens();
  const html = useMemo(
    () => tableDocument({ ...table, colors, rtl: rtlLayout() }),
    [table, colors],
  );
  async function copy(value: string) {
    try {
      if (await Clipboard.setStringAsync(value)) return;
    } catch {
      // The OS may refuse clipboard access.
    }
    showAlert(t`Copy failed`, undefined, [
      { text: t`Close`, style: "cancel" },
      { text: t`Retry`, onPress: () => void copy(value) },
    ]);
  }
  return (
    <SandboxedHtmlPreview
      html={html}
      background={colors.background}
      onMessage={(data) => {
        const value: string = JSON.parse(data);
        showAlert("", value, [
          { text: t`Close`, style: "cancel" },
          {
            text: t`Copy cell`,
            onPress: () => void copy(value),
          },
        ]);
      }}
    />
  );
}
