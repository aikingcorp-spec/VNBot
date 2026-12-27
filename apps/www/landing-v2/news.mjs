import { desktopRelease } from "./distribution.mjs";

export const viNews = {
  title: "Có gì mới trong VNBot",
  description: "Những thay đổi mới nhất của VNBot.",
  eyebrow: "Có gì mới",
  h1: "Các bản cập nhật VNBot",
  releases: [
    {
      tag: desktopRelease.version,
      title: "VNBot 0.7.1: điều khiển trực tiếp bằng giọng nói, gợi ý nhắn tiếp và hướng dẫn trong app",
      items: [
        "Điều khiển trực tiếp trên Windows và Mac: nói để bot mở ứng dụng và bấm giúp bạn. Dùng được với Gemini hoặc gói ChatGPT.",
        "Bot trả lời ngay một câu rồi mới bắt tay vào việc, và gợi ý hai hoặc ba câu để bạn nhắn tiếp.",
        "Khi câu trả lời nhắc tới một cài đặt, bot kèm nút mở thẳng tới mục đó.",
        "Gõ /btw để hỏi riêng một câu mà không làm gián đoạn cuộc trò chuyện chính.",
        "Hướng dẫn trong app từ cơ bản đến nâng cao, mở lại được bất cứ lúc nào.",
        "Khi model hết hạn mức và có báo giờ dùng lại, bot tự làm tiếp đúng lúc đó.",
        "Thoát hoặc cập nhật app thì mọi phần chạy ngầm đều dừng hẳn trước.",
      ],
    },
    {
      tag: "0.7.0",
      title: "VNBot 0.7.0: plugin, chia sẻ trang và Antigravity cài sẵn trong app",
      items: [
        "Tìm và cài plugin trong danh mục chung, nhập plugin từ GitHub và tạo kỹ năng riêng cho bot.",
        "Cài và đăng nhập Antigravity ngay trong VNBot trên Windows, macOS và Linux, không cần mở Terminal.",
        "Chia sẻ trang cho Space khác trong cùng tổ chức với quyền Xem hoặc Tương tác, thu hồi khi cần.",
        "Tạo và thu hồi khóa API theo bot hoặc Space trong Cài đặt.",
        "Bot gửi được thành phẩm đến 50 MiB. Video lớn chỉ tải khi bạn bấm phát.",
        "Kết nối từ xa do chủ máy bật tắt trên chính máy giữ dữ liệu. Năm linh vật VNBot cho mọi bot.",
        "Hướng dẫn tiếng Việt mới cho tài khoản máy chủ, nâng cấp giữ dữ liệu, plugin, cuộc họp và OAuth.",
      ],
    },
    {
      tag: "0.6.1",
      title: "VNBot Desktop & 22 mẫu bot miễn phí",
      items: [
        "Toàn bộ 22 mẫu bot tiếng Việt trong Kho bot đều miễn phí trên VNBot Desktop.",
        "Bổ sung bộ cài Windows (.exe cho cá nhân, .msi cho IT), macOS Universal (.dmg) và Linux (.AppImage, .deb).",
        "VNBot Cloud đang hoàn thiện hạ tầng và sẽ sớm ra mắt.",
      ],
    },
  ],
};

export const enNews = {
  title: "What's new in VNBot",
  description: "The latest changes in VNBot.",
  eyebrow: "What's new",
  h1: "VNBot release notes",
  releases: [
    {
      tag: desktopRelease.version,
      title: "VNBot 0.7.1: live control by voice, suggested replies and in-app guides",
      items: [
        "Live control on Windows and Mac: speak, and the bot opens apps and clicks for you. Works with Gemini or your ChatGPT plan.",
        "Bots answer in one line before they start working, and suggest two or three things to say next.",
        "When an answer mentions a setting, the bot adds a button that opens it.",
        "Type /btw to ask a side question without interrupting the main chat.",
        "Guides inside the app, from the basics to advanced, that you can reopen any time.",
        "When a model hits its limit and says when it resets, the bot picks the work up again then.",
        "Quitting or updating the app stops everything running in the background first.",
      ],
    },
    {
      tag: "0.7.0",
      title: "VNBot 0.7.0: plugins, shared pages and in-app Antigravity",
      items: [
        "Browse and install plugins from the shared catalog, import plugins from GitHub and give bots their own skills.",
        "Install and sign in to Antigravity inside VNBot on Windows, macOS and Linux, with no Terminal.",
        "Share pages with another Space in your organization as View or Interact, and revoke access any time.",
        "Create and revoke API keys per bot or Space in Settings.",
        "Bots can deliver files up to 50 MiB. Large videos load only when you press play.",
        "Remote access is switched by the machine owner on the computer that holds the data. All bots use the five VNBot mascots.",
        "New Vietnamese guides for server accounts, upgrades that keep data, plugins, meetings and OAuth.",
      ],
    },
    {
      tag: "0.6.1",
      title: "VNBot Desktop & 22 free bot templates",
      items: [
        "All 22 Vietnamese role bots in Kho bot are now free on VNBot Desktop.",
        "Installers available for Windows (.exe for individuals, .msi for IT), macOS Universal (.dmg), and Linux (.AppImage, .deb).",
        "VNBot Cloud commercial plans are marked Coming soon.",
      ],
    },
  ],
};
