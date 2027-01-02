import { useLingui } from "@lingui/react/macro";
import type { Bot, Group, ThreadSnapshot } from "@rakazo/contracts";
import { MEETING_CALENDAR_RETURN_PARAM } from "@rakazo/contracts";
import { isRunWaitingOnUser, meetingDestination, shownBotThreadId } from "@rakazo/core";
import { BotAvatar, Button, cn, GroupAvatar } from "@rakazo/ui-web";
import { useIsMobile } from "@rakazo/ui-web/hooks/use-mobile";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowLeft,
  CircleAlert,
  CircleHelp,
  Gift,
  Menu,
  Monitor,
  PackagePlus,
  Video,
} from "lucide-react";
import { Suspense, useEffect, useState } from "react";
import { useParams, useSearchParams } from "react-router-dom";
import { useBilling } from "../../../components/billing/SubscriptionGate";
import { lazyOverlay } from "../../../components/ErrorBoundary";
import { IconTooltip } from "../../../components/IconTooltip";
import { WindowChrome } from "../../../components/WindowChrome";
import { chatWorkingState } from "../../../lib/chat/chat-activity-label";
import { compactRosterStatusLabel } from "../../../lib/chat/roster-status";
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
  running,
  showToolActivity = false,
  workingRoutine,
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
  running?: boolean;
  showToolActivity?: boolean;
  workingRoutine?: string;
  meetingsEnabled?: boolean;
  panelOpen: boolean;
  onTemplateUpdate?: (id: string) => void;
  onBack?: () => void;
  onShowComputer?: () => void;
  onOpenNavigation: () => void;
  onTogglePanel: () => void;
}) {
  const { t } = useLingui();
  const phone = useIsMobile();
  const billing = useBilling().status;
  const referral = billing?.referral;
  const friendInvites = billing?.friendInvites;
  const [inviteOpen, setInviteOpen] = useState(false);
  const macChrome = windowChromeKind(desktopBridge()) === "darwin";
  const waiting = !inGroup && Boolean(active && isRunWaitingOnUser(active.status));
  const failed = !inGroup && active?.status === "failed";
  const activityLabel =
    !inGroup && running
      ? chatWorkingState(activeSnapshot?.messages ?? [], showToolActivity, workingRoutine)
          .workingLabel
      : undefined;
  const headerStatusText =
    !inGroup && active
      ? running && activityLabel
        ? activityLabel
        : waiting || failed
          ? compactRosterStatusLabel(active.status)
          : null
      : null;
  const emphasized = !inGroup && Boolean(headerStatusText);
  const botAvatarSize = emphasized ? (phone ? 30 : 34) : 26;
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
          data-bot-status={
            headerStatusText ? (failed ? "error" : waiting ? "waiting" : "working") : undefined
          }
          aria-expanded={panelOpen}
          onClick={onTogglePanel}
          className={cn(
            "app-no-drag min-w-0 max-w-full justify-self-center gap-1.5 ps-1.5 pe-2.5 md:gap-2 md:pe-3.5",
            emphasized && "h-auto min-h-11 gap-2.5 ps-2.5 py-1.5 md:gap-2.5 md:pe-4",
          )}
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
                size={botAvatarSize}
                status={active.status}
              />
            </AvatarDownloadMenu>
          ) : null}
          <span
            className={cn(
              "flex min-w-0 flex-col text-start",
              !emphasized && "md:flex-row md:items-center md:gap-2",
            )}
          >
            <span
              className={cn(
                "block truncate text-body-lg font-medium text-foreground",
                // Two lines share the chip on a phone or while status is shown.
                (onBack || emphasized) && "leading-tight",
              )}
              dir="auto"
            >
              {inGroup
                ? (activeGroup?.name ?? activeSnapshot?.groupName ?? t`Group`)
                : active?.name}
            </span>
            {headerStatusText ? (
              <span
                data-testid="chat-header-activity"
                dir="auto"
                className={cn(
                  "flex min-w-0 items-center gap-1 text-label leading-tight",
                  failed
                    ? "font-medium text-foreground"
                    : waiting
                      ? "font-medium text-warning"
                      : "text-muted-foreground",
                )}
              >
                {failed ? (
                  <CircleAlert size={12} className="shrink-0 text-destructive" aria-hidden="true" />
                ) : waiting ? (
                  <CircleHelp size={12} className="shrink-0" aria-hidden="true" />
                ) : null}
                <span className="truncate">{headerStatusText}</span>
              </span>
            ) : onBack ? (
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
