// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import { useLingui } from "@lingui/react/macro";
import type { BillingStatus } from "@rakazo/contracts";
import {
  keptCreditsNotice,
  PREPAID_BOT_EXPORT_DETAIL,
  prepaidRecoveryOptionsAvailable,
} from "@rakazo/contracts";
import { prepaidTrialInviteCopy } from "@rakazo/i18n/billing";
import { bestEffort } from "@rakazo/logging/best-effort";
import { useState } from "react";
import { ActivityIndicator, Alert, Share } from "react-native";
import { openExternalUrl } from "../../../lib/platform/open-url";
import { rpcQuery, useSave } from "../../../lib/query/query";
import { useScreenQuery } from "../../../lib/query/screen-query";
import { SettingsGroup, SettingsRow } from "../../settings/settings-group";
export function ContinuePrepaid({
  status,
  onPlans,
  space,
}: {
  status: BillingStatus;
  onPlans?: () => void;
  space?: string;
}) {
  const { i18n } = useLingui();
  const invite = status.prepaidTrialInvite;
  const inviteUrl = invite?.url;
  const copy = invite && prepaidTrialInviteCopy(invite, i18n.locale);
  const [exporting, setExporting] = useState(false);
  const bots = useScreenQuery(rpcQuery("bots/list", undefined, space), { enabled: exporting });
  const save = useSave({
    target: space ? { scope: "space", spaceId: space } : undefined,
    save: async (botId: string, send) => {
      const { File, Paths } = await import("expo-file-system");
      const sharing = await import("expo-sharing");
      if (!(await sharing.isAvailableAsync())) throw Error("Sharing unavailable");
      const snapshot = await send("botShares/exportFile", { botId });
      const file = new File(Paths.cache, "vnbot-" + encodeURIComponent(botId) + ".bot.json");
      file.create({ overwrite: true });
      try {
        file.writeSync(JSON.stringify(snapshot));
        await sharing.shareAsync(file.uri, { mimeType: "application/json" });
      } finally {
        if (file.exists) file.delete();
      }
    },
    onFailed: () => Alert.alert("Không xuất được file bot."),
  });
  const inviteOffer =
    copy &&
    (inviteUrl ? (
      <SettingsRow
        title={copy.action}
        detail={copy.detail}
        value={copy.progress}
        onPress={() =>
          void bestEffort("share a prepaid trial invite", Share.share({ message: inviteUrl }))
        }
      />
    ) : (
      <SettingsRow title={copy.progress} />
    ));
  if (!prepaidRecoveryOptionsAvailable(status)) {
    return inviteOffer ? <SettingsGroup>{inviteOffer}</SettingsGroup> : null;
  }
  const keptCredits = keptCreditsNotice(status);
  return (
    <SettingsGroup label="Cách tiếp tục">
      {keptCredits && <SettingsRow title={keptCredits} />}
      {status.retentionEndsAt && status.state === "canceled" && (
        <SettingsRow
          title="Hạn giữ dữ liệu"
          value={new Date(status.retentionEndsAt).toLocaleDateString("vi-VN")}
        />
      )}
      {inviteOffer}
      {onPlans && (
        <SettingsRow
          title="Tiếp tục với VNBot Cloud"
          detail={
            status.state === "active"
              ? "Bạn đã hết hạn mức máy Cloud. Gia hạn cùng gói và kỳ chỉ áp dụng từ kỳ sau. Nếu đổi gói hoặc kỳ, hãy xem thời điểm áp dụng trên đơn trước khi quét QR."
              : undefined
          }
          onPress={onPlans}
        />
      )}
      <SettingsRow
        title="Đưa bot về máy của bạn"
        detail={
          exporting
            ? undefined
            : "Bạn có thể xuất cấu hình bot. Tệp làm việc và trí nhớ vẫn ở máy cũ."
        }
        onPress={() => setExporting(!exporting)}
      />
      {exporting && (
        <>
          <SettingsRow title="File bot" detail={PREPAID_BOT_EXPORT_DETAIL} />
          {bots.isLoading && <ActivityIndicator />}
          {bots.isError && (
            <SettingsRow title="Thử tải lại danh sách bot" onPress={() => void bots.refetch()} />
          )}
          {bots.data?.length === 0 && <SettingsRow title="Space này chưa có bot." />}
          {bots.data?.map((bot) => (
            <SettingsRow
              key={bot.id}
              disabled={save.pending}
              title="Xuất file bot"
              detail={bot.name}
              onPress={() => save.run(bot.id)}
            />
          ))}
        </>
      )}
      <SettingsRow title="Tự vận hành" value="Chờ hướng dẫn" />
      <SettingsRow
        title="Vào cộng đồng AIKING"
        onPress={() => void openExternalUrl("https://zalo.me/g/qd14ki3pghxb5u3enjxh")}
      />
    </SettingsGroup>
  );
}
