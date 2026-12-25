import { useLingui } from "@lingui/react/macro";
import { useTimeout } from "@rakazo/chat-ui/hooks";
import type { Bot, BotAvatarSet, LabFeature } from "@rakazo/contracts";
import { canManageOrganizationMembers } from "@rakazo/core";
import { bestEffort } from "@rakazo/logging/best-effort";
import {
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
  ListSearchInput,
  SectionHeading,
} from "@rakazo/ui-web";
import { useIsMobile } from "@rakazo/ui-web/hooks/use-mobile";
import { useQuery } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, XIcon } from "lucide-react";
import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { AuditLog } from "../../components/audit/AuditLog";
import { BenefitsPanel } from "../../components/billing/Benefits";
import { PlanUsage } from "../../components/billing/PlanUsage";
import {
  CloudComputerSizes,
  useCloudComputers,
} from "../../components/computers/CloudComputerSizes";
import {
  ComputerDeviceSettings,
  userDevicesQuery,
  useThisComputer,
} from "../../components/computers/ComputerDeviceSettings";
import { computersAreUnavailable } from "../../components/computers/ComputersUnavailableHint";
import { PhonePairingSettings } from "../../components/computers/PhonePairingSettings";
import { RemoteSettings } from "../../components/RemoteSettings";
import { ApprovalRulesSettings } from "../../components/settings/ApprovalRulesSettings";
import { SETTINGS_CONTENT_WIDTH } from "../../components/settings/SettingsRows";
import { VaultSettings } from "../../components/vault/VaultSettings";
import { canChooseOwnComputer } from "../../lib/computers/computer-sandbox";
import { useDesktopPhoneAccess } from "../../lib/platform/use-desktop-phone-access";
import { useQueryUserId } from "../../lib/query/query";
import type { RpcClient } from "../../lib/query/rpc";
import { rpc, selectedSpaceId } from "../../lib/query/rpc";
import { SpaceRpcProvider } from "../../lib/query/space-rpc";
import { setRemoteEdition, useRemoteEdition } from "../../lib/remote-edition";
import { useOrganizations } from "../../lib/spaces/organizations";
import { ModelSettingsOverlay } from "../model-settings/ModelSettingsOverlay";
import type { SettingsSpace } from "../shell/create-delete-dialogs";
import type { SettingsSection } from "../shell/shell-overlay-url";
import {
  ComputerSettingsPanel,
  GeneralSettingsPanels,
  UpdatesSettingsPanel,
} from "./AccountSettingsOverlay";
import { BillingSettingsPanel } from "./BillingSettingsPanel";
import { LabsSettingsPanel } from "./LabsSettingsPanel";
import { MemorySettingsOverlay } from "./MemorySettingsOverlay";
import { MessagingSettingsPanel } from "./MessagingSettingsPanel";
import type { OrganizationPage } from "./OrganizationSettingsPanel";
import { OrganizationOptionsMenu, OrganizationSettingsPanel } from "./OrganizationSettingsPanel";
import { PaymentWalletSettingsPanel } from "./PaymentWalletSettingsPanel";
import { SpaceSettingsPanel } from "./SpaceSettingsPanel";
import { SpacesSettingsPanel } from "./SpacesSettingsPanel";
import { useSettingsNavItems } from "./settings-nav";
import { useSettingsSearch } from "./settings-search";
import { UsageSettingsPanel } from "./UsageSettingsPanel";
import { VoiceSettingsOverlay } from "./VoiceSettingsOverlay";

export function SettingsOverlay({
  space,
  spaces = [],
  onOpenSpace,
  onNewSpace,
  onRenameSpace,
  onDeleteSpace,
  email,
  name,
  section: requestedSection,
  initialModelProvider,
  onClearInitialModelProvider,
  onSectionChange,
  onNameSaved,
  timezone,
  onTimezoneChange,
  botAvatarSet,
  onBotAvatarSetChange,
  onAccountImported,
  onImportAgent,
  onOpenBot,
  labs,
  labsAvailable,
  onLabToggle,
  billingEnabled = false,
  hasPaidPlan = false,
  showServerAdmin = false,
  sandboxProvider,
  onSandboxProviderChange,
  computerSettingsEnabled = false,
  canConfigureComputers = false,
  isMachineOwner = true,
  canCreateSpace = isMachineOwner,
  messagingEnabled = false,
  paymentWalletProvider = null,
  onClose,
  onVoiceStatusMaybeChanged,
  onLeftSpace,
  shellRpc,
}: {
  /** The space the Space page edits; it need not be the selected space. */
  space?: SettingsSpace | null;
  spaces?: { id: string; name: string }[];
  onOpenSpace?: (spaceId: string) => void;
  onNewSpace?: () => void;
  onRenameSpace?: (spaceId: string, name: string, client: RpcClient) => Promise<void>;
  onDeleteSpace?: (spaceId: string) => Promise<void>;
  email?: string | null;
  name: string;
  section: SettingsSection;
  /** Opens Models directly on this provider's connection setup form. */
  initialModelProvider?: string | null;
  onClearInitialModelProvider?: () => void;
  onSectionChange: (section: SettingsSection) => void;
  onNameSaved?: () => Promise<void>;
  timezone: string | null;
  onTimezoneChange: (timezone: string, client: RpcClient) => Promise<void>;
  botAvatarSet?: BotAvatarSet;
  onBotAvatarSetChange?: (set: BotAvatarSet) => Promise<void>;
  onAccountImported?: () => Promise<void>;
  onImportAgent?: () => void;
  onOpenBot?: (bot: Bot) => void;
  labs: readonly LabFeature[];
  /** The Labs features this account can switch; Labs is hidden when there are none. */
  labsAvailable: readonly LabFeature[];
  onLabToggle: (feature: LabFeature, enabled: boolean, client: RpcClient) => Promise<void>;
  billingEnabled?: boolean;
  hasPaidPlan?: boolean;
  showServerAdmin?: boolean;
  sandboxProvider?: string | null;
  onSandboxProviderChange?: (sandboxProvider: string) => void;
  /** Admins choose where new computers run. */
  computerSettingsEnabled?: boolean;
  canConfigureComputers?: boolean;
  /** Only the machine owner manages server updates on a dedicated installation. */
  isMachineOwner?: boolean;
  /** False when the signed-in user is a guest on someone else's host or space. */
  canCreateSpace?: boolean;
  messagingEnabled?: boolean;
  /** The wallet this deployment lets bots spend from; none hides Wallet. */
  paymentWalletProvider?: { id: string; name: string } | null;
  onClose: () => void;
  onVoiceStatusMaybeChanged?: () => void | Promise<void>;
  /** After leaving a space, with the space the server moved this person to (or null if none remain). */
  onLeftSpace?: (spaceId: string, activeSpaceId: string | null) => void;
  /** Pinned to the space this window shows; billing acts on it. */
  shellRpc: RpcClient;
}) {
  const { t } = useLingui();
  const panelRef = useRef<HTMLDivElement>(null);
  const navRef = useRef<HTMLElement>(null);
  // Phones show the section list and one section in turn; wider windows show both.
  const [listOpen, setListOpen] = useState(requestedSection === "general");
  const requestedByUser = useRef<SettingsSection | null>(null);
  const prevRequestedSection = useRef(requestedSection);
  const changeSection = useCallback(
    (next: SettingsSection) => {
      requestedByUser.current = next;
      onSectionChange(next);
    },
    [onSectionChange],
  );
  useLayoutEffect(() => {
    const previous = prevRequestedSection.current;
    prevRequestedSection.current = requestedSection;
    if (previous === requestedSection) return;
    const fromUser = requestedByUser.current === requestedSection;
    requestedByUser.current = null;
    if (!fromUser && requestedSection === "general") setListOpen(true);
  }, [requestedSection]);
  const usageRef = useRef<HTMLDivElement>(null);
  const [memoryBusy, setMemoryBusy] = useState(false);
  const [voiceBusy, setVoiceBusy] = useState(false);
  // A new object holds the hint for another four seconds; null lets it go.
  const [recoveryHold, setRecoveryHold] = useState<object | null>(null);
  const keepComputerRecovery = recoveryHold !== null;
  const edition = useRemoteEdition();
  const { organizations, activeOrganizationId } = useOrganizations();
  const organization = organizations.find((candidate) => candidate.id === activeOrganizationId);
  const managesOrganization = Boolean(organization && canManageOrganizationMembers(organization));
  const showOrganization =
    managesOrganization && ((billingEnabled && hasPaidPlan) || edition === "team");
  const [organizationPage, setOrganizationPage] = useState<OrganizationPage>("main");
  // Hosted plans already open from any device; this page links machines people run themselves.
  const showConnection =
    canCreateSpace && edition !== "free" && (edition === "team" || !billingEnabled);
  const showActivity = isMachineOwner && edition === "team";
  useEffect(() => {
    if (!canCreateSpace && !managesOrganization) return;
    let active = true;
    void bestEffort(
      "read the remote edition",
      rpc.remoteHosts?.list?.().then((portal) => {
        if (active && portal?.edition !== undefined) setRemoteEdition(portal.edition);
      }),
    );
    return () => {
      active = false;
    };
  }, [canCreateSpace, managesOrganization]);
  const showComputerSetup =
    computerSettingsEnabled &&
    (canConfigureComputers ||
      canChooseOwnComputer(sandboxProvider) ||
      keepComputerRecovery ||
      computersAreUnavailable(sandboxProvider));
  const cloud = useCloudComputers();
  const devices = useQuery(userDevicesQuery(useQueryUserId()));
  const { thisComputer, plainHttp } = useThisComputer();
  // With computer settings on, the tab always shows, so someone with none can see how to add one.
  const showComputer =
    computerSettingsEnabled ||
    showComputerSetup ||
    Boolean(cloud.data) ||
    cloud.isError ||
    (devices.data?.devices.length ?? 0) > 0 ||
    (devices.data?.phones.length ?? 0) > 0 ||
    devices.isError ||
    thisComputer !== null ||
    plainHttp;
  const showUpdates = isMachineOwner;
  const { phoneAccess } = useDesktopPhoneAccess();
  const hasPhoneAccess = Boolean(phoneAccess);
  const navItems = useSettingsNavItems({
    organization: showOrganization,
    isMachineOwner,
    activity: showActivity,
    connection: showConnection,
    phoneAccess: hasPhoneAccess,
    messaging: messagingEnabled,
    wallet: Boolean(paymentWalletProvider),
    computer: showComputer,
    billing: billingEnabled,
    updates: showUpdates,
    labs: labsAvailable.length > 0,
  });

  const computerTab = navItems.find((item) => item.id === "computer");
  // A section that isn't available yet (billing before its flag loads) shows General until it is.
  const section =
    (requestedSection === "connection" && !showConnection) ||
    (requestedSection === "updates" && !showUpdates) ||
    (requestedSection === "activity" && !showActivity) ||
    (requestedSection === "computer" && !computerTab) ||
    (requestedSection === "billing" && !billingEnabled) ||
    (requestedSection === "wallet" && !paymentWalletProvider) ||
    (requestedSection === "organization" && !showOrganization) ||
    (requestedSection === "labs" && labsAvailable.length === 0)
      ? "general"
      : requestedSection;
  const search = useSettingsSearch(
    navItems,
    labsAvailable,
    Boolean(thisComputer),
    section,
    showServerAdmin,
  );
  const panelBusy = memoryBusy || voiceBusy;
  // Settings are the account's, so they name no Space and the server reads the default one. Only
  // a Space's own page names its Space; billing and the organization follow the one open.
  const spaceId =
    section === "space"
      ? (space?.id ?? null)
      : section === "billing" || section === "organization"
        ? undefined
        : null;
  const releaseComputerRecovery = useCallback(() => setRecoveryHold(null), []);
  const holdComputerRecovery = useCallback(() => setRecoveryHold({}), []);
  useTimeout(releaseComputerRecovery, recoveryHold ? 4000 : null, recoveryHold);

  useEffect(() => {
    if (section !== "computer") releaseComputerRecovery();
  }, [section, releaseComputerRecovery]);

  useEffect(() => {
    if (section !== "organization") setOrganizationPage("main");
    if (section === "usage") usageRef.current?.focus();
  }, [section]);

  const sectionTitle =
    section === "space"
      ? (space?.name ?? t`Space`)
      : (navItems.find((item) => item.id === section)?.label ??
        (section === "general" ? t`General` : t`Settings`));

  const sectionDescription =
    section === "space" ? undefined : navItems.find((item) => item.id === section)?.description;

  const closeLabel =
    section === "models"
      ? t`Close model settings`
      : section === "memory"
        ? t`Close memory settings`
        : section === "voice"
          ? t`Close voice settings`
          : t`Close user settings`;

  async function refreshVoiceStatus() {
    await onVoiceStatusMaybeChanged?.();
  }

  // Leaving is immediate, so the URL updates in the same tick; voice readiness refreshes behind it.
  function leaveSettings(next: () => void) {
    if (panelBusy) return;
    void refreshVoiceStatus();
    next();
  }

  function requestClose() {
    leaveSettings(onClose);
  }

  const phone = useIsMobile();
  const listShown = phone && (listOpen || search.active);
  const goBack =
    section === "space"
      ? () => changeSection("spaces")
      : phone && !(section === "organization" && organizationPage !== "main")
        ? () => setListOpen(true)
        : undefined;

  return (
    <Dialog
      open
      onOpenChange={(open, details) => {
        if (open) return;
        if (panelBusy) {
          details.cancel();
          return;
        }
        requestClose();
      }}
    >
      <DialogContent
        ref={panelRef}
        onKeyDown={(event) => {
          if (
            event.key === "/" &&
            !event.metaKey &&
            !event.ctrlKey &&
            !event.altKey &&
            !(event.target as HTMLElement).closest("input,textarea,select,[contenteditable=true]")
          ) {
            event.preventDefault();
            // The input must be on screen before it can take focus.
            flushSync(() => setListOpen(true));
            search.searchInput.current?.focus();
          }
          if (event.target !== search.searchInput.current) return;
          if (event.key === "Escape" && search.query) {
            event.stopPropagation();
            event.preventDefault();
            search.setQuery("");
          }
          if (
            !event.nativeEvent.isComposing &&
            search.active &&
            (event.key === "Enter" || event.key === "ArrowDown")
          ) {
            event.preventDefault();
            const first = navRef.current?.querySelector<HTMLButtonElement>("button");
            if (event.key === "Enter") first?.click();
            else first?.focus();
          }
        }}
        data-testid="user-settings"
        data-settings-section={section}
        showCloseButton={false}
        initialFocus={() =>
          section === "usage" ? (usageRef.current ?? panelRef.current) : panelRef.current
        }
        className="flex h-[min(760px,calc(100%-2rem))] max-h-[calc(100%-2rem)] w-[min(936px,calc(100%-2rem))] flex-col gap-0 overflow-hidden rounded-2xl p-0 md:pointer-fine:max-h-[calc(100%-5rem)] sm:max-w-[936px] max-md:h-full max-md:max-h-none max-md:w-full max-md:max-w-none max-md:rounded-none max-md:pt-[env(safe-area-inset-top)] max-md:pb-[env(safe-area-inset-bottom)]"
      >
        <div className="flex min-h-0 flex-1 flex-col md:flex-row">
          <div
            className={`min-h-0 flex-1 flex-col px-3 md:w-[216px] md:flex-none md:border-e md:border-border md:bg-sidebar ${
              phone && !listShown ? "hidden" : "flex"
            }`}
          >
            {listShown ? (
              <div className="flex shrink-0 items-center justify-between ps-2.5 pt-3">
                <DialogTitle className="text-heading2 font-medium text-foreground">
                  {t`Settings`}
                </DialogTitle>
                <DialogClose
                  aria-label={closeLabel}
                  disabled={panelBusy}
                  render={<Button variant="ghost" size="icon-lg" />}
                >
                  <XIcon />
                </DialogClose>
              </div>
            ) : null}
            <div className="shrink-0 pt-3">
              <ListSearchInput
                type="search"
                inputRef={search.searchInput}
                query={search.query}
                setQuery={search.setQuery}
                label={t`Search settings`}
                placeholder={t`Search settings`}
              />
            </div>
            <nav
              ref={navRef}
              data-testid="settings-nav"
              aria-label={t`Settings`}
              className="flex min-h-0 min-w-0 flex-1 flex-col gap-1 overflow-y-auto overscroll-contain py-3"
            >
              {search.active && !search.visible.length ? (
                <span
                  role="status"
                  className="px-2 py-2 text-body-sm text-muted-foreground"
                >{t`No settings found`}</span>
              ) : null}
              {search.visible.map(({ item, label }, index) => {
                const Icon = item.icon;
                // A space's page is reached from Spaces, so Spaces stays marked.
                const active =
                  !search.active && item.id === (section === "space" ? "spaces" : section);
                return (
                  <Fragment key={JSON.stringify([item.id, label])}>
                    {!search.active && search.visible[index - 1]?.item.group !== item.group && (
                      <SectionHeading variant="label" className="mt-2 shrink-0 self-start px-2.5">
                        {item.group}
                      </SectionHeading>
                    )}
                    <button
                      type="button"
                      data-testid={label ? undefined : `settings-nav-${item.id}`}
                      aria-current={active ? "page" : undefined}
                      disabled={panelBusy}
                      onClick={() => {
                        if (item.id === "organization") setOrganizationPage("main");
                        search.select(item.id, label);
                        setListOpen(false);
                        changeSection(item.id);
                      }}
                      className={`flex shrink-0 items-center gap-2.5 rounded-lg px-2.5 py-2 text-start text-body text-foreground transition-colors disabled:pointer-events-none disabled:opacity-50 max-md:min-h-12 ${
                        active
                          ? "md:bg-accent md:text-accent-foreground"
                          : "hover:bg-accent md:text-muted-foreground md:hover:text-foreground"
                      }`}
                    >
                      <Icon className="size-4 shrink-0" strokeWidth={1.75} />
                      <span className="min-w-0 flex-1">
                        {label ?? item.label}
                        {label ? (
                          <span className="block text-caption text-muted-foreground">
                            {item.label}
                          </span>
                        ) : null}
                      </span>
                      <ChevronRight className="size-4 shrink-0 text-muted-foreground md:hidden rtl:rotate-180" />
                    </button>
                  </Fragment>
                );
              })}
            </nav>
          </div>

          <div className={`min-h-0 min-w-0 flex-1 flex-col ${listShown ? "hidden" : "flex"}`}>
            <div
              data-testid="settings-header"
              className="flex shrink-0 items-start justify-between gap-4 border-b border-border px-4 py-3 sm:px-8 sm:pb-5 sm:pt-7"
            >
              <div className="flex min-w-0 items-center gap-2">
                {goBack ? (
                  <Button
                    variant="ghost"
                    size={phone ? "icon-lg" : "icon-sm"}
                    className="-ms-2 shrink-0"
                    aria-label={t`Back`}
                    disabled={panelBusy}
                    onClick={goBack}
                  >
                    <ChevronLeft className="rtl:rotate-180" />
                  </Button>
                ) : null}
                <div className="min-w-0">
                  {/* The list names the dialog while it is the pane on screen. */}
                  {listShown ? null : (
                    <DialogTitle className="break-words text-heading2 font-medium text-foreground">
                      {sectionTitle}
                    </DialogTitle>
                  )}
                  {sectionDescription ? (
                    <DialogDescription className="mt-1 text-body text-muted-foreground">
                      {sectionDescription}
                    </DialogDescription>
                  ) : null}
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                {section === "organization" && organizationPage === "main" && (
                  <OrganizationOptionsMenu onActivityLog={() => setOrganizationPage("log")} />
                )}
                <DialogClose
                  aria-label={closeLabel}
                  disabled={panelBusy}
                  render={<Button variant="ghost" size="icon-sm" />}
                >
                  <XIcon />
                </DialogClose>
              </div>
            </div>

            <SpaceRpcProvider spaceId={spaceId}>
              <div
                key={spaceId ?? "selected"}
                ref={search.scrollRef}
                data-testid="settings-scroll"
                className={`min-h-0 flex-1 ${
                  section === "memory"
                    ? "flex flex-col overflow-hidden"
                    : "rk-scroll overflow-y-auto overscroll-contain px-4 pb-6 pt-6 sm:px-8 sm:pb-8"
                }`}
              >
                {/* Memory scrolls its own body and applies the same width there; Usage's table needs the room. */}
                <div
                  className={
                    section === "memory" || section === "usage"
                      ? "contents"
                      : SETTINGS_CONTENT_WIDTH
                  }
                >
                  {section === "general" ? (
                    <GeneralSettingsPanels
                      isMachineOwner={isMachineOwner}
                      onSectionChange={changeSection}
                      email={email}
                      name={name}
                      onNameSaved={onNameSaved}
                      timezone={timezone}
                      onTimezoneChange={onTimezoneChange}
                      botAvatarSet={botAvatarSet}
                      onBotAvatarSetChange={onBotAvatarSetChange}
                      onAccountImported={onAccountImported}
                      onImportAgent={onImportAgent}
                      onOpenBot={onOpenBot}
                    />
                  ) : null}
                  {section === "spaces" ? (
                    <SpacesSettingsPanel
                      spaces={spaces}
                      onOpenSpace={(spaceId) => onOpenSpace?.(spaceId)}
                      onNewSpace={
                        canCreateSpace && onNewSpace ? () => leaveSettings(onNewSpace) : undefined
                      }
                    />
                  ) : null}
                  {section === "organization" && (
                    <OrganizationSettingsPanel
                      page={organizationPage}
                      onPageChange={setOrganizationPage}
                      onBusyChange={setVoiceBusy}
                    />
                  )}
                  {section === "connection" && showConnection ? <RemoteSettings /> : null}
                  {section === "space" && space ? (
                    <SpaceSettingsPanel
                      key={space.id}
                      space={space}
                      lone={spaces.length <= 1}
                      onRename={(name, client) =>
                        onRenameSpace?.(space.id, name, client) ?? Promise.resolve()
                      }
                      onDelete={() => onDeleteSpace?.(space.id) ?? Promise.resolve()}
                      onLeft={(activeSpaceId) => onLeftSpace?.(space.id, activeSpaceId)}
                      onClose={requestClose}
                      onBusyChange={setVoiceBusy}
                      // Billing acts on the Space the app shows, so only its plan is offered.
                      onUpgrade={
                        billingEnabled && space.id === selectedSpaceId()
                          ? () => changeSection("billing")
                          : undefined
                      }
                    />
                  ) : null}
                  {section === "confirmations" ? <ApprovalRulesSettings scope="account" /> : null}
                  {section === "vault" ? <VaultSettings scope="account" /> : null}
                  {section === "messaging" ? (
                    <MessagingSettingsPanel isMachineOwner={isMachineOwner} />
                  ) : null}
                  {section === "wallet" && paymentWalletProvider ? (
                    <PaymentWalletSettingsPanel provider={paymentWalletProvider} />
                  ) : null}
                  {section === "usage" ? (
                    <>
                      <PlanUsage />
                      <UsageSettingsPanel panelRef={usageRef} />
                    </>
                  ) : null}
                  {section === "computer" ? (
                    <div className="space-y-8">
                      {hasPhoneAccess ? <PhonePairingSettings /> : null}
                      <ComputerSettingsPanel
                        setup={showComputerSetup}
                        sandboxProvider={sandboxProvider}
                        onSandboxProviderChange={(next) => {
                          onSandboxProviderChange?.(next);
                          holdComputerRecovery();
                        }}
                        onRecoveryDismissed={releaseComputerRecovery}
                        computerSettingsEnabled={computerSettingsEnabled}
                      >
                        <CloudComputerSizes
                          onUpgrade={billingEnabled ? () => changeSection("billing") : undefined}
                        />
                      </ComputerSettingsPanel>
                      <ComputerDeviceSettings />
                    </div>
                  ) : null}
                  {section === "labs" ? (
                    <LabsSettingsPanel
                      labs={labs}
                      available={labsAvailable}
                      onLabToggle={onLabToggle}
                    />
                  ) : null}
                  {section === "billing" && billingEnabled ? (
                    <>
                      <BillingSettingsPanel client={shellRpc} />
                      <Button variant="link" onClick={() => changeSection("benefits")}>
                        Xem quyền lợi của gói →
                      </Button>
                    </>
                  ) : null}
                  {section === "benefits" ? <BenefitsPanel client={shellRpc} /> : null}
                  {section === "activity" && showActivity ? (
                    <ActivityLogSettingsPanel onBack={() => changeSection("general")} />
                  ) : null}
                  {section === "updates" && showUpdates ? <UpdatesSettingsPanel /> : null}
                  {section === "models" ? (
                    <ModelSettingsOverlay
                      embedded
                      scope="account"
                      initialProvider={initialModelProvider}
                      onClearInitialProvider={onClearInitialModelProvider}
                      onClose={requestClose}
                    />
                  ) : null}
                  {section === "memory" ? (
                    <MemorySettingsOverlay onBusyChange={setMemoryBusy} />
                  ) : null}
                  {section === "voice" ? (
                    <VoiceSettingsOverlay
                      embedded
                      scope="account"
                      onClose={requestClose}
                      onBusyChange={setVoiceBusy}
                    />
                  ) : null}
                </div>
              </div>
            </SpaceRpcProvider>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function ActivityLogSettingsPanel({ onBack }: { onBack: () => void }) {
  const { organizations, activeOrganizationId } = useOrganizations();
  const organization = organizations.find((candidate) => candidate.id === activeOrganizationId);
  if (!organization) return null;
  return (
    <AuditLog
      organizationId={organization.id}
      spaceId={organization.defaultSpaceId}
      onBack={onBack}
      embedded
    />
  );
}
