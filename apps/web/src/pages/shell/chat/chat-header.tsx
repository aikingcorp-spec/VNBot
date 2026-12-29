import { useLingui } from "@lingui/react/macro";
import type { Bot, Group, ThreadSnapshot } from "@rakazo/contracts";
import { MEETING_CALENDAR_RETURN_PARAM } from "@rakazo/contracts";
import { meetingDestination, shownBotThreadId } from "@rakazo/core";
import { BotAvatar, Button, cn, GroupAvatar } from "@rakazo/ui-web";
import { useIsMobile } from "@rakazo/ui-web/hooks/use-mobile";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Gift, Menu, Monitor, PackagePlus, Video } from "lucide-react";
import { Suspense, useEffect, useState } from "react";
import { useParams, useSearchParams } from "react-router-dom";
import { useBilling } from "../../../components/billing/SubscriptionGate";
import { lazyOverlay } from "../../../components/ErrorBoundary";
import { IconTooltip } from "../../../components/IconTooltip";
import { WindowChrome } from "../../../components/WindowChrome";
import { desktopBridge, windowChromeKind } from "../../../lib/platform/desktop";
import { usePreloadRecoveryState } from "../../../lib/platform/preload-recovery";
import { useSpaceQueries } from "../../../lib/query/query";
import { AvatarDownloadMenu } from "../bots/avatar-download-menu";
import { canRecordMeeting } from "../meetings/recording-support";
import { FriendInvitesDialog, InviteDialog } from "../organization-dialogs";
import { ChatCartButton } from "./cart/chat-cart";
import { MessagePinsMenu } from "./message-pins";

const MeetingsDialog = lazyOverlay(() =>
  import("../meetings/meetings-dialog").then((module) => module.default),
);

/** The floating header over the transcript: navigation, the chat's name, meetings and invite. */
export function ChatHeader({
  inGroup,
  active,
  activeGroup,
  activeSnapshot,
  meetingsEnabled,
  panelOpen,
  onTemplateUpdate,
  onBack,
  onShowComputer,
  onOpenNavigation,
  onTogglePanel,
}: {
  inGroup: boolean;
  active: Bot | undefined;
  activeGroup: Group | undefined;
  activeSnapshot: ThreadSnapshot | null;
  meetingsEnabled?: boolean;
  panelOpen: boolean;
  onTemplateUpdate?: (id: string) => void;
  onBack?: () => void;
  onShowComputer?: () => void;
  onOpenNavigation: () => void;
  onTogglePanel: () => void;
}) {
  const { t } = useLingui();
  const billing = useBilling().status;
  const referral = billing?.referral;
  const friendInvites = billing?.friendInvites;
  const [inviteOpen, setInviteOpen] = useState(false);
  const macChrome = windowChromeKind(desktopBridge()) === "darwin";
  return (
    <div
      data-testid="chat-header"
      className="pointer-events-none absolute inset-x-0 top-0 z-10 grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-1.5 px-3 py-[13px] md:grid-cols-[1fr_minmax(0,auto)_1fr] md:gap-2 md:px-[22px] md:pt-2 md:pb-4.5 [&_button]:pointer-events-auto"
    >
      <div className="flex items-center gap-1 md:gap-2">
        {macChrome ? <WindowChrome className="md:hidden" /> : null}
        <Button
          variant="floating"
          size="icon-lg"
          data-navigation-trigger=""
          aria-label={onBack ? t`Back` : t`Open navigation`}
          onClick={onBack ?? onOpenNavigation}
          className={onBack ? "app-no-drag" : "app-no-drag md:hidden"}
        >
          {onBack ? (
            <ArrowLeft className="size-4 rtl:rotate-180" />
          ) : (
            <Menu strokeWidth={1.75} className="size-4" />
          )}
        </Button>
        <MessagePinsMenu />
      </div>
      {/* With no bot or group the chip has nothing to open, so it is left out. */}
      {inGroup || active ? (
        <Button
          variant="floating"
          size="lg"
          data-testid="bot-settings-trigger"
          aria-expanded={panelOpen}
          onClick={onTogglePanel}
          className="app-no-drag min-w-0 max-w-full justify-self-center gap-1 ps-1.5 pe-2 md:gap-2 md:pe-3.5"
        >
          {inGroup ? (
            <GroupAvatar
              members={activeSnapshot?.members ?? activeGroup?.members ?? []}
              size={26}
            />
          ) : active ? (
            <AvatarDownloadMenu name={active.name}>
              <BotAvatar
                isPrimary={active.isPrimary}
                avatarSet={active.avatarSet}
                color={active.color}
                identity={active.id}
                size={26}
                status={active.status}
              />
            </AvatarDownloadMenu>
          ) : null}
          <span className="flex min-w-0 flex-col text-start md:flex-row md:items-center md:gap-2">
            <span
              className={cn(
                "block truncate text-body-lg font-medium text-foreground",
                // Two lines share the chip on a phone.
                onBack && "max-md:leading-tight",
              )}
              dir="auto"
            >
              {inGroup
                ? (activeGroup?.name ?? activeSnapshot?.groupName ?? t`Group`)
                : active?.name}
            </span>
            {onBack ? (
              <span className="truncate text-label leading-tight text-muted-foreground md:shrink-0">
                {t`Thread`}
              </span>
            ) : null}
          </span>
        </Button>
      ) : (
        <div />
      )}
      <div className="flex items-center justify-self-end gap-1 md:gap-2">
        {onShowComputer ? (
          <IconTooltip label={t`Return to computer`}>
            <Button
              variant="floating"
              size="icon-lg"
              aria-label={t`Return to computer`}
              onClick={onShowComputer}
              className="app-no-drag"
            >
              <Monitor className="size-4" aria-hidden="true" />
            </Button>
          </IconTooltip>
        ) : null}
        <ChatCartButton />
        {active && !inGroup && onTemplateUpdate ? (
          <TemplateUpdate botId={active.id} onOpen={onTemplateUpdate} />
        ) : null}
        {(meetingsEnabled || canRecordMeeting()) && !inGroup && active ? (
          <MeetingsControl
            key={active.id}
            bot={meetingDestination(
              active,
              shownBotThreadId(active.id, activeSnapshot, active.threadId),
            )}
          />
        ) : null}
        {(referral || friendInvites) && !inGroup && active ? (
          <IconTooltip label={t`Invite a friend`}>
            <Button
              variant="floating"
              size="icon-lg"
              aria-label={t`Invite a friend`}
              onClick={() => setInviteOpen(true)}
              className="app-no-drag"
            >
              <Gift strokeWidth={1.75} className="size-4" />
            </Button>
          </IconTooltip>
        ) : null}
      </div>
      {inviteOpen && (referral || friendInvites) ? (
        <Suspense>
          {friendInvites ? (
            <FriendInvitesDialog invites={friendInvites} onClose={() => setInviteOpen(false)} />
          ) : referral ? (
            <InviteDialog referral={referral} onClose={() => setInviteOpen(false)} />
          ) : null}
        </Suspense>
      ) : null}
    </div>
  );
}

function TemplateUpdate({ botId, onOpen }: { botId: string; onOpen: (id: string) => void }) {
  const { t } = useLingui();
  const catalog = useQuery({
    ...useSpaceQueries().bots.templates.queryOptions(),
    refetchOnMount: true,
    staleTime: 60_000,
  });
  const newer = catalog.data?.find((item) => item.botId === botId && item.previous);
  const label = t`Có bản mới`;
  const phone = useIsMobile();
  return newer ? (
    <Button
      variant="floating"
      size={phone ? "icon-lg" : "sm"}
      aria-label={label}
      onClick={() => onOpen(newer.id)}
    >
      {phone ? <PackagePlus aria-hidden /> : label}
    </Button>
  ) : null;
}
function MeetingsControl({ bot }: { bot: ReturnType<typeof meetingDestination> }) {
  const botId = bot.id;
  const { t } = useLingui();
  const { botId: routeBotId } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const returningToCalendar =
    routeBotId === botId && searchParams.get(MEETING_CALENDAR_RETURN_PARAM) === "1";
  const [view, setView] = usePreloadRecoveryState<"closed" | "meetings" | "calendar">(
    `meetings:${botId}`,
    returningToCalendar ? "calendar" : "closed",
  );
  useEffect(() => {
    if (!returningToCalendar) return;
    setView("calendar");
    const next = new URLSearchParams(searchParams);
    next.delete(MEETING_CALENDAR_RETURN_PARAM);
    setSearchParams(next, { replace: true });
  }, [returningToCalendar, searchParams, setSearchParams, setView]);
  return (
    <>
      <IconTooltip label={t`Meetings`}>
        <Button
          variant="floating"
          size="icon-lg"
          aria-label={t`Meetings`}
          onClick={() => setView("meetings")}
          className="app-no-drag"
        >
          <Video strokeWidth={1.75} className="size-4" />
        </Button>
      </IconTooltip>
      {view !== "closed" ? (
        <Suspense>
          <MeetingsDialog
            bot={bot}
            showCalendar={view === "calendar"}
            onToggleCalendar={() => setView(view === "calendar" ? "meetings" : "calendar")}
            onClose={() => setView("closed")}
          />
        </Suspense>
      ) : null}
    </>
  );
}
