import { useLingui } from "@lingui/react/macro";
import { useListSearch } from "@rakazo/chat-ui/hooks";
import type { LabFeature } from "@rakazo/contracts";
import { LAB_FEATURES } from "@rakazo/contracts";
import { labCopy } from "@rakazo/i18n/workspace-apps";
import { useEffect, useRef, useState } from "react";
import { desktopBridge } from "../../lib/platform/desktop";
import { useEventListener } from "../../lib/use-event-listener";
import type { SettingsSection } from "../shell/shell-overlay-url";
import { settingRow } from "./places/place-match";
import type { SettingsNavItem } from "./settings-nav";

type Result = {
  item: SettingsNavItem;
  label?: string;
  keywords?: string[];
  row?: string;
  allowed?: boolean;
  aliases?: string[];
};

export function useSettingsResults(
  items: SettingsNavItem[],
  labs: readonly LabFeature[],
  local: boolean,
  showServerAdmin: boolean,
  includeUnavailable = false,
) {
  const { t } = useLingui();
  const desktop = desktopBridge();
  const copy = labCopy();
  const sections: Result[] = items.map((item) => ({ item, keywords: item.keywords }));
  const results = sections.flatMap(({ item, keywords }) => {
    const rows: Result[] = [{ item, keywords }];
    const add = (
      row: string,
      label: string,
      aliases: string,
      allowed = true,
      ...terms: string[]
    ) => {
      if (allowed || includeUnavailable)
        rows.push({ item, row, label, allowed, aliases: aliases.split("|"), keywords: terms });
    };
    switch (item.id) {
      case "general":
        add("account", t`Account`, "tài khoản|tên|email|name", true, t`Name`, t`Email`);
        add(
          "server-admin",
          t`Server admin`,
          "quản trị máy chủ|set up admin",
          showServerAdmin,
          t`Set up admin`,
        );
        add(
          "point-and-ask",
          t`Point and Ask`,
          "trỏ và hỏi|keyboard shortcut|phím tắt|live control|menu bar|tray",
          Boolean(desktop?.pointAskSettings),
          t`Point Ask`,
          t`Keyboard shortcut`,
          t`Live control`,
          t`Menu bar`,
          t`Tray`,
        );
        add(
          "appearance",
          t`Appearance`,
          "giao diện|theme|dark mode|chế độ tối",
          true,
          t`Theme`,
          t`Dark mode`,
        );
        add(
          "sidebar-density",
          t`Sidebar density`,
          "mật độ thanh bên|compact|comfortable",
          true,
          t`Compact`,
          t`Comfortable`,
        );
        add("bot-style", t`Bot style`, "kiểu bot|avatar|ảnh đại diện", true, t`Avatar`);
        add(
          "crm-in-sidebar",
          t`CRM in sidebar`,
          "collections|bộ sưu tập|crm ở thanh bên",
          true,
          t`Collections`,
          "CRM",
        );
        add("language", t`Language`, "ngôn ngữ|tiếng việt|tiếng anh|đổi ngôn ngữ");
        add("timezone", t`Timezone`, "múi giờ|time zone");
        add("chat", t`Chat`, "hội thoại");
        add("send-with-enter", t`Send with Enter`, "gửi bằng enter|nhấn enter để gửi");
        add(
          "model-picker-in-chat",
          t`Model picker in chat`,
          "model picker|chat model picker|model selector in chat|chọn mô hình trong khung chat|bộ chọn mô hình ở thanh chat|chọn model trong chat|chọn mô hình ở ô nhập|model trên thanh chat|mô hình trên thanh chat|model ở thanh chat|mô hình ở thanh chat|model ở khung chat|model in the chat bar",
        );
        add(
          "short-replies-in-new-chats",
          t`Short replies in new chats`,
          "trả lời ngắn|tin nhắn ngắn",
          true,
          t`Short texts`,
        );
        add("stream-replies", t`Stream replies`, "hiện dần câu trả lời|trả lời từng chữ");
        add(
          "suggested-next-messages",
          t`Suggested next messages`,
          "suggested questions|follow-up suggestions|gợi ý câu tiếp theo|gợi ý câu hỏi|tắt gợi ý",
        );
        add(
          "show-tool-activity-and-thinking",
          t`Show tool activity and thinking`,
          "tool activity|hiện hoạt động công cụ và suy luận",
        );
        add("load-web-images-automatically", t`Load web images automatically`, "tự tải ảnh từ web");
        add(
          "notifications",
          t`Notifications`,
          "thông báo|âm thanh|sound",
          Boolean(desktop),
          t`Notification sounds`,
        );
        add(
          "security",
          t`Security`,
          "bảo mật|đổi mật khẩu|password|mật khẩu|passkeys|khóa truy cập",
          true,
          t`Password`,
          t`Passkeys`,
        );
        add(
          "data",
          t`Data`,
          "dữ liệu|import|export|nhập dữ liệu|xuất dữ liệu",
          true,
          t`Import`,
          t`Export`,
        );
        break;
      case "confirmations":
        add(
          "mode",
          t`Mode`,
          "approval mode|permissions|chế độ phê duyệt|quyền hạn",
          true,
          t`Approval mode`,
          t`Permissions`,
        );
        break;
      case "organization":
        add("members", t`Members`, "thành viên|invite|mời thành viên", true, t`Invite`);
        break;
      case "computer":
        add(
          "let-bots-use-this-computer",
          t`Let bots use this computer`,
          "computer access|cho bot dùng máy tính này",
          local,
          t`Computer access`,
        );
        add("your-devices", t`Your devices`, "thiết bị của bạn");
        break;
      case "voice":
        add(
          "provider",
          t`Provider`,
          "live voice|voice provider|nhà cung cấp giọng nói",
          true,
          t`Live voice`,
          t`Voice provider`,
        );
        add("speech-model", t`Speech model`, "mô hình giọng nói");
        add(
          "detect-call-language-automatically",
          t`Detect call language automatically`,
          "tự nhận diện ngôn ngữ cuộc gọi",
        );
        break;
      case "labs":
        for (const feature of includeUnavailable ? LAB_FEATURES : labs)
          add(
            feature,
            copy[feature].title,
            {
              mail: "mail|thư",
              calendar: "calendar|lịch",
              dashboard: "dashboard|approvals|waiting|bảng tổng hợp|chờ duyệt",
            }[feature],
            labs.includes(feature),
            copy[feature].description,
          );
        break;
    }
    return rows;
  });
  return { results, sections };
}

export function useSettingsSearch(
  items: SettingsNavItem[],
  labs: readonly LabFeature[],
  local: boolean,
  section: SettingsSection,
  showServerAdmin: boolean,
) {
  const { results, sections } = useSettingsResults(items, labs, local, showServerAdmin);
  const { query, setQuery, visible } = useListSearch(results, {
    text: ({ item, label, keywords }) => [
      label ?? item.label,
      label ? undefined : item.description,
      ...(keywords ?? []),
    ],
  });
  const active = Boolean(query.trim());
  const searchInput = useRef<HTMLInputElement>(null);
  const [jump, setJump] = useState<{ id: SettingsSection; label?: string } | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  useEventListener(jump ? document : null, "focusin", () => setJump(null));
  useEffect(() => {
    const body = scrollRef.current;
    if (!jump || jump.id !== section || !body) return;
    if (active) {
      setJump(null);
      return;
    }
    body.scrollTop = 0;
    if (!jump.label) {
      setJump(null);
      return;
    }
    const reveal = () => {
      const target = settingRow(body, jump.label!);
      if (!target) return false;
      target.scrollIntoView?.({ block: "center" });
      target
        .querySelector<HTMLElement>("button:not(:disabled),input:not(:disabled),a[href]")
        ?.focus({ preventScroll: true });
      setJump(null);
      return true;
    };
    // Desktop preferences can arrive after the section has mounted.
    if (reveal()) return;
    const observer = new MutationObserver(() => {
      if (reveal()) observer.disconnect();
    });
    observer.observe(body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [active, jump, section]);

  function select(id: SettingsSection, label?: string) {
    setJump(active ? { id, label } : null);
    setQuery("");
  }
  return {
    query,
    setQuery,
    active,
    visible: active ? visible : sections,
    select,
    scrollRef,
    searchInput,
  };
}
