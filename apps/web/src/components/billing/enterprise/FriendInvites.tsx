// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import { Trans, useLingui } from "@lingui/react/macro";
import type { BillingStatus } from "@rakazo/contracts";
import {
  Button,
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  toast,
} from "@rakazo/ui-web";
import { Check, Copy } from "lucide-react";
import type { ReactNode } from "react";
import { useId, useState } from "react";
import { formatCredits } from "../../../lib/billing/enterprise/credits";
import { invitedCode } from "../../../lib/billing/referral";
import { useCopyText } from "../../../lib/copy-text";
import { useSave, useSpaceQueries } from "../../../lib/query/query";
import { SettingsGroup, SettingsRow } from "../../settings/SettingsRows";

type Invites = NonNullable<BillingStatus["friendInvites"]>;

/** What inviting friends brought so far, with the way into the invite screen. */
export function FriendInvitesSummary({ invites }: { invites: Invites }) {
  const { i18n } = useLingui();
  const [open, setOpen] = useState(false);
  const earned = formatCredits(invites.earnedCredits, i18n.locale || "vi");
  const { used, limit } = invites;
  return (
    <SettingsGroup>
      <SettingsRow
        label={<Trans>Mời bạn</Trans>}
        description={<InviteTotals earned={earned} used={used} limit={limit} />}
        control={
          <Button variant="outline" onClick={() => setOpen(true)}>
            {invites.url ? <Trans>Mời bạn</Trans> : <Trans>Xem</Trans>}
          </Button>
        }
      />
      {open ? <FriendInvitesDialog invites={invites} onClose={() => setOpen(false)} /> : null}
    </SettingsGroup>
  );
}

function InviteTotals({ earned, used, limit }: { earned: string; used: number; limit: number }) {
  return (
    <span data-testid="friend-invites-total" className="flex flex-col tabular-nums">
      <span>
        <Trans>Đã nhận {earned} credits</Trans>
      </span>
      <span>
        <Trans>
          Đã dùng {used}/{limit} lượt mời
        </Trans>
      </span>
    </span>
  );
}

export function FriendInvitesDialog({
  invites,
  onClose,
}: {
  invites: Invites;
  onClose: () => void;
}) {
  const { t, i18n } = useLingui();
  const locale = i18n.locale || "vi";
  const [copied, copy] = useCopyText();
  const { url, used, limit, credits, trialDays, giftMonths, friendCredits, canClaim } = invites;
  const amount = (value: number) => formatCredits(value, locale);
  const earned = amount(invites.earnedCredits);
  const trial = amount(credits.trial);
  const standard = amount(credits.standard);
  const pro = amount(credits.pro);
  const welcome = friendCredits && amount(friendCredits);
  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            <Trans>Mời bạn dùng VNBot</Trans>
          </DialogTitle>
        </DialogHeader>
        <dl className="divide-y divide-border rounded-lg border border-border px-3.5 text-body-sm">
          <InviteRow label={t`Bạn ấy bắt đầu dùng thử`}>
            {trialDays ? (
              <Trans>
                {trial} credits và {trialDays} ngày
              </Trans>
            ) : (
              <Trans>{trial} credits</Trans>
            )}
          </InviteRow>
          <InviteRow label={t`Bạn ấy mua gói Standard`}>
            <Trans>{standard} credits</Trans>
          </InviteRow>
          <InviteRow label={t`Bạn ấy mua gói Pro`}>
            <Trans>{pro} credits</Trans>
          </InviteRow>
        </dl>
        <div className="space-y-1 text-body-sm text-muted-foreground">
          <p>
            <Trans>Đây là tổng số bạn nhận cho mỗi người, tính theo gói đầu tiên họ mua.</Trans>
          </p>
          <p>
            <Trans>Credits được tặng dùng trong {giftMonths} tháng.</Trans>
          </p>
          {welcome ? (
            <p>
              <Trans>Người được mời cũng nhận {welcome} credits khi mua gói đầu tiên.</Trans>
            </p>
          ) : null}
        </div>
        <InviteTotals earned={earned} used={used} limit={limit} />
        {url ? (
          <div className="flex gap-2">
            <Input
              readOnly
              aria-label={t`Liên kết mời`}
              value={url}
              onFocus={(event) => event.currentTarget.select()}
            />
            <Button onClick={() => copy(url)}>
              {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
              {copied ? <Trans>Đã chép</Trans> : <Trans>Chép</Trans>}
            </Button>
          </div>
        ) : (
          <p className="text-body-sm text-muted-foreground">
            <Trans>Bạn đã dùng hết lượt mời.</Trans>
          </p>
        )}
        {canClaim ? <ClaimInvite /> : null}
      </DialogContent>
    </Dialog>
  );
}

function InviteRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 py-2.5">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="shrink-0 font-medium tabular-nums">{children}</dd>
    </div>
  );
}

/** Names who invited this organization, for a friend who did not come through the link. */
function ClaimInvite() {
  const { t } = useLingui();
  const id = useId();
  const queries = useSpaceQueries();
  const [text, setText] = useState("");
  const code = invitedCode(text);
  const claim = useSave({
    save: async (value: string, rpc) => {
      const { claimed } = await rpc.billing.claimReferral({ code: value });
      return claimed === true;
    },
    stale: [queries.billing.status.key()],
    onSaved: (claimed) => {
      if (claimed) toast.success(t`Đã ghi nhận người mời bạn.`);
      else toast.error(t`Mã này không dùng được. Kiểm tra lại mã hoặc liên kết mời.`);
    },
    failed: t`Chưa lưu được mã mời. Thử lại sau.`,
  });
  return (
    <form
      className="space-y-1 border-t border-border pt-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (code) claim.run(code);
      }}
    >
      <Label htmlFor={id}>
        <Trans>Có người mời bạn?</Trans>
      </Label>
      <div className="flex gap-2">
        <Input
          id={id}
          value={text}
          autoComplete="off"
          placeholder={t`Mã hoặc liên kết mời`}
          onChange={(event) => setText(event.target.value)}
        />
        <Button type="submit" variant="outline" disabled={!code || claim.pending}>
          <Trans>Dùng mã</Trans>
        </Button>
      </div>
    </form>
  );
}
