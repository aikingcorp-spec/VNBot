import { useLingui } from "@lingui/react/macro";
import type { Me } from "@rakazo/contracts";
import { useBilling } from "../../../components/billing/SubscriptionGate";
import { desktopBridge } from "../../../lib/platform/desktop";
import { useSpacePolicy } from "../../../lib/spaces/space-policy";
import type { SettingsSection } from "../../shell/shell-overlay-url";
import { useSettingsAccess } from "../settings-access";
import { useSettingsNavItems } from "../settings-nav";
import { useSettingsResults } from "../settings-search";
import type { Place } from "./place-match";

const sectionTerms: Partial<Record<SettingsSection, string>> = {
  general: "cài đặt chung|chung",
  activity: "activity log|nhật ký hoạt động",
  spaces: "không gian",
  organization: "tổ chức",
  models: "mô hình AI|AI models",
  voice: "giọng nói",
  memory:
    "trí nhớ|bộ nhớ|ghi nhớ|nhớ gì|bot nhớ|quên đi|xóa trí nhớ|what you remember|remembers about me",
  confirmations: "approvals|phê duyệt|hỏi trước|xin phép",
  messaging:
    "nhắn tin|ứng dụng nhắn tin|telegram|zalo|whatsapp|kết nối telegram|kết nối zalo|kết nối whatsapp|connect telegram|connect whatsapp",
  vault: "kho bảo mật|kho khóa",
  computer:
    "computer settings|cài đặt máy tính|computers and phones|computers|máy tính và điện thoại|ghép nối điện thoại|pair phone|phone access",
  connection: "remote access|truy cập từ xa",
  billing:
    "thanh toán|gói dịch vụ|gia hạn|gia hạn gói|nâng cấp gói|đổi gói|hủy gói|mua gói|hóa đơn|upgrade plan",
  benefits: "quyền lợi",
  usage:
    "mức sử dụng|chi phí|credits|bao nhiêu credits|còn credits|hết credits|số credits|dùng bao nhiêu",
  wallet: "ví",
  updates: "cập nhật",
  labs: "thử nghiệm",
};

export type PlaceScope = {
  me: Me;
  messaging: boolean;
  canEdit: boolean;
  canGroup: boolean;
  botChat: boolean;
};

export function usePlaces({ me, messaging, canEdit, canGroup, botChat }: PlaceScope) {
  const { t } = useLingui();
  const policy = useSpacePolicy(me.spaceId);
  const { limits } = policy;
  const billing = useBilling();
  const access = useSettingsAccess({
    billingEnabled: me.billingEnabled,
    hasPaidPlan: billing.status?.state === "active",
    canCreateSpace: me.canCreateSpace !== false,
    computerSettingsEnabled: Boolean(me.computerSettingsEnabled),
    isMachineOwner: Boolean(me.isMachineOwner),
  });
  const nav = useSettingsNavItems({
    isMachineOwner: true,
    organization: true,
    connection: true,
    activity: true,
    messaging: true,
    wallet: true,
    computer: true,
    billing: true,
    updates: true,
    labs: true,
    phoneAccess: access.hasPhoneAccess,
  });
  const labs = me.labsAvailable ?? [];
  const { results } = useSettingsResults(
    nav,
    labs,
    Boolean(access.thisComputer),
    Boolean(me.serverAdminSetup),
    true,
  );
  const enabled: Partial<Record<SettingsSection, boolean>> = {
    messaging,
    activity: access.showActivity,
    organization: access.showOrganization,
    connection: access.showConnection,
    computer: access.showComputer || access.hasPhoneAccess,
    updates: access.showUpdates,
    billing: me.billingEnabled && billing.status?.canManage !== false,
    wallet: Boolean(me.paymentWalletProvider),
    labs: labs.length > 0,
    models: access.organization?.policy?.allowPersonalModels !== false,
  };
  const places: Place[] = results.map(({ item, row, label, keywords, aliases, allowed }) => ({
    id: row ? `${item.id}.${row}` : item.id,
    section: item.id,
    row: label,
    tip: row ? undefined : item.description,
    label:
      label ??
      (item.id === "computer" && !access.hasPhoneAccess ? t`Computer settings` : item.label),
    aliases: [
      row ?? item.id,
      ...(row ? [] : (sectionTerms[item.id]?.split("|") ?? [])),
      ...(aliases ?? []),
      ...(keywords ?? []),
    ],
    allowed:
      allowed !== false &&
      (row !== "short-replies-in-new-chats" || me.chatPreferences?.shortReplies !== undefined) &&
      (row !== "suggested-next-messages" || me.chatPreferences?.chatSuggestions !== undefined) &&
      (row !== "notifications" || me.chatPreferences?.notificationSounds !== undefined) &&
      enabled[item.id] !== false &&
      !(item.id === "computer" && access.hasPhoneAccess && row && !access.showComputer),
  }));
  const add = (
    id: string,
    label: string,
    aliases: string,
    allowed: boolean,
    selector: string,
    tip?: string,
  ) => {
    places.push({ id, label, aliases: aliases.split("|"), allowed, selector, tip });
  };
  add(
    "space",
    t`Space`,
    "current space|không gian hiện tại|space settings",
    Boolean(me.spaceId),
    '[data-testid="settings-header"] [data-slot="dialog-title"]',
  );
  add(
    "message",
    t`Give a task and attach files`,
    "send a message|attach files|giao việc|đính kèm tệp|gửi tin nhắn",
    botChat && !me.needsModel,
    '[data-testid="composer-bar"]',
    t`Describe the result you want and use + to attach files.`,
  );
  add(
    "model",
    t`Choose a model`,
    "model|bot model|choose a model|AI model|chọn mô hình|mô hình của bot|đổi model",
    botChat && canEdit && !limits.model && !me.needsModel,
    '[data-onboarding-target="chat-model"]',
    t`Choose the AI model this bot uses to reply.`,
  );
  add(
    "instructions",
    t`Instructions`,
    "instructions|bot instructions|chỉ dẫn|hướng dẫn bot|chỉ dẫn của bot",
    botChat && canEdit,
    '[data-testid="bot-settings"] textarea[id$="-instructions"]',
  );
  add(
    "bot",
    t`Add a bot`,
    "new bot|add a bot|add bot|create bot|thêm bot|tạo bot|bot mới",
    !limits.botsLocked,
    '[data-testid="create-bot-dialog"] input',
    t`Give a new bot its own job.`,
  );
  add(
    "app",
    t`Connect an app`,
    "apps|integrations|connect an app|connect app|ứng dụng|kết nối ứng dụng|tích hợp|kết nối gmail|kết nối google|kết nối facebook|kết nối slack|kết nối notion|connect gmail|connect google",
    !policy.appsLocked,
    '[data-slot="dialog-title"][data-onboarding-target="app"]',
    t`Connect an app so your bot can work with it.`,
  );
  add(
    "routine",
    t`Set a schedule`,
    "routines|routine|schedule work|schedule|lịch làm việc|hẹn giờ|đặt lịch|lên lịch",
    botChat && canEdit,
    '[data-onboarding-target="routine"]',
    t`Set a time for your bot to repeat a task.`,
  );
  add(
    "skills",
    t`Skills`,
    "skills|skill|kỹ năng|dạy bot",
    !limits.toolsLimited && access.organization?.policy?.allowPersonalPlugins !== false,
    '[data-testid="skills-add-menu"]',
    t`Teach your bot a way of working it can reuse.`,
  );
  add(
    "mcp",
    t`MCP servers`,
    "mcp|mcp server|mcp servers|add mcp|máy chủ mcp|thêm mcp|kết nối mcp",
    !limits.toolsLimited && access.organization?.policy?.allowPersonalMcp !== false,
    '[data-testid="mcp-servers"] [data-slot="dialog-title"]',
    t`Connect tools outside the app list through MCP.`,
  );
  add(
    "group",
    t`New group chat`,
    "group|group chat|new group chat|chat nhóm|tạo nhóm|nhóm chat|trò chuyện nhóm",
    canGroup,
    '[data-onboarding-target="group-name"]',
    t`Bring several bots into one conversation.`,
  );
  add(
    "bot-computer",
    t`Bot computer`,
    "bot computer|bot's computer|máy bot|máy tính của bot",
    botChat &&
      !me.memberComputerDisabled &&
      (me.sandboxProvider !== "none" || Boolean(me.teamComputerConfigured)),
    '[data-testid="computer-preview-open"]',
    t`See what your bot is doing on its computer.`,
  );
  add(
    "install",
    t`Download VNBot`,
    "install vnbot|download vnbot|cài vnbot|tải vnbot",
    !desktopBridge() && !/Android|iPhone|iPad|iPod/i.test(navigator.userAgent),
    "",
    t`Download VNBot to use it on this computer.`,
  );
  return policy.isPending ? [] : places;
}
