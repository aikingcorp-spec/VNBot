// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import { useLingui } from "@lingui/react/macro";
import type { BillingStatus } from "@rakazo/contracts";
import {
  keptCreditsNotice,
  PREPAID_BOT_EXPORT_DETAIL,
  prepaidRecoveryOptionsAvailable,
} from "@rakazo/contracts";
import { VNBOT_HELP } from "@rakazo/core";
import { prepaidTrialInviteCopy } from "@rakazo/i18n/billing";
import { Button } from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { Suspense, useState } from "react";
import { downloadArtifactBytes } from "../../../lib/pages/artifact-open";
import { useSave, useSpaceQueries } from "../../../lib/query/query";
import { VNBOT_COMMUNITY_URL } from "../../../lib/vnbot-links";
import { InviteDialog } from "../../../pages/shell/organization-dialogs";
import { SettingsCard } from "../../settings/SettingsRows";

export function ContinuePrepaid({
  status,
  onPlans,
}: {
  status: BillingStatus;
  onPlans: () => void;
}) {
  const [inviting, setInviting] = useState(false);
  const { i18n } = useLingui();
  const { prepaidTrialInvite } = status;
  const [exporting, setExporting] = useState(false);
  const queries = useSpaceQueries();
  const bots = useQuery({ ...queries.bots.list.queryOptions(), enabled: exporting });
  const save = useSave({
    save: (botId: string, rpc) => rpc.botShares.exportFile({ botId }),
    onSaved: (file) =>
      downloadArtifactBytes(
        "vnbot.bot.json",
        "application/json",
        new TextEncoder().encode(JSON.stringify(file)),
      ),
  });
  const inviteCopy = prepaidTrialInvite && prepaidTrialInviteCopy(prepaidTrialInvite, i18n.locale);
  const inviteUrl = prepaidTrialInvite?.url;
  const inviteOffer = prepaidTrialInvite && inviteCopy && (
    <div className="flex flex-wrap items-center gap-2">
      {inviteUrl && (
        <>
          <Button variant="outline" onClick={() => setInviting(true)}>
            {inviteCopy.action}
          </Button>
          {inviteCopy.allowance && (
            <span className="text-body-sm text-muted-foreground">{inviteCopy.allowance}</span>
          )}
          {inviting && (
            <Suspense>
              <InviteDialog
                referral={{ ...prepaidTrialInvite, url: inviteUrl }}
                onClose={() => setInviting(false)}
              />
            </Suspense>
          )}
        </>
      )}
      <span className="text-body-sm text-muted-foreground">{inviteCopy.progress}</span>
    </div>
  );
  // Where friends bring credits, inviting has its own section.
  if (!prepaidRecoveryOptionsAvailable(status))
    return status.friendInvites ? null : inviteOffer || null;
  const keptCredits = keptCreditsNotice(status);
  return (
    <SettingsCard className="space-y-3 bg-background p-5 text-foreground">
      <h2 className="text-heading3">Cách tiếp tục</h2>
      {status.state === "active" && (
        <p className="text-body">
          {status.computerCredits ? "Bạn đã dùng hết credits." : "Bạn đã hết hạn mức máy Cloud."}{" "}
          Gia hạn cùng gói và kỳ chỉ áp dụng từ kỳ sau. Nếu đổi gói hoặc kỳ, hãy xem thời điểm áp
          dụng trên đơn trước khi quét QR.
        </p>
      )}
      {keptCredits && <p className="text-body">{keptCredits}</p>}
      {status.retentionEndsAt && status.state === "canceled" && (
        <p>Hạn giữ dữ liệu: {new Date(status.retentionEndsAt).toLocaleDateString("vi-VN")}.</p>
      )}
      <div className="flex flex-wrap items-center gap-3">
        {inviteOffer}
        <Button onClick={onPlans}>Tiếp tục với VNBot Cloud</Button>
        <Button
          variant="outline"
          aria-expanded={exporting}
          onClick={() => setExporting(!exporting)}
        >
          Đưa bot về máy của bạn
        </Button>
        <Button
          variant="outline"
          nativeButton={false}
          render={<a href={VNBOT_HELP.moveFromCloud} />}
        >
          Hướng dẫn tự vận hành
        </Button>
        <a className="underline" href={VNBOT_COMMUNITY_URL}>
          Vào cộng đồng AIKING
        </a>
      </div>
      {!exporting && (
        <p className="text-body-sm text-muted-foreground">
          Bạn có thể xuất cấu hình bot. Tệp làm việc và trí nhớ vẫn ở máy cũ.
        </p>
      )}
      {exporting && (
        <div className="space-y-2">
          <p>{PREPAID_BOT_EXPORT_DETAIL}</p>
          <p>
            Bạn có thể khôi phục phiên bản Mẫu bot đã sở hữu trong cùng Organization. Trước khi
            chuyển sang app trên máy của bạn hoặc Docker, hãy tải file bot và sao lưu riêng dữ liệu
            cần giữ.
          </p>
          {bots.isLoading && <p>Đang tải danh sách bot…</p>}
          {bots.isError && <p role="alert">Không tải được danh sách bot.</p>}
          {bots.data?.length === 0 && <p>Space này chưa có bot.</p>}
          {bots.data?.map((bot) => (
            <Button
              key={bot.id}
              variant="outline"
              disabled={save.pending}
              onClick={() => save.run(bot.id)}
            >
              Tải file bot <span className="text-muted-foreground">{bot.name}</span>
            </Button>
          ))}
          {save.error && <p role="alert">Không xuất được file bot.</p>}
        </div>
      )}
    </SettingsCard>
  );
}
