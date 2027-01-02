// This module runs at build time. Desktop artifacts and a server release have
// independent release cycles; a desktop installer cannot deploy a VPS.
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { resolveCustomerRelease } from "@rakazo/updater/server-release";

const here = dirname(fileURLToPath(import.meta.url));

export const CLOUD_COMMERCIAL_ENABLED = process.env.LANDING_CLOUD_COMMERCIAL_ENABLED === "true";

// Advance only after the installers are published. The desktop build can be ahead.
const publishedVersion = "0.7.2";
const desktopVersion = (process.env.LANDING_DESKTOP_VERSION || publishedVersion).replace(/^v/, "");
const desktopBaseUrl = (process.env.LANDING_DESKTOP_BASE_URL || "https://dl.vnbot.run/desktop").replace(/\/+$/, "");

function loadChecksums() {
  if (process.env.LANDING_DESKTOP_CHECKSUMS_JSON) {
    try {
      const parsed = JSON.parse(process.env.LANDING_DESKTOP_CHECKSUMS_JSON);
      if (parsed && typeof parsed === "object") return parsed;
    } catch {
      // Ignore malformed env checksum map during build
    }
  }
  const localPath = join(here, "checksums.json");
  if (existsSync(localPath)) {
    try {
      const parsed = JSON.parse(readFileSync(localPath, "utf8"));
      if (parsed && typeof parsed === "object") return parsed;
    } catch {
      // Ignore malformed local checksum map
    }
  }
  return {};
}

const checksums = loadChecksums();

const rawFormats = [
  {
    id: "win-exe",
    os: "windows",
    recommended: true,
    filename: `VNBot-Setup-${desktopVersion}.exe`,
    labelVi: "Windows (.exe, khuyên dùng)",
    labelEn: "Windows (.exe, recommended)",
    hintVi: "Cài trên máy cá nhân chạy Windows 64-bit",
    hintEn: "For personal computers running 64-bit Windows",
  },
  {
    id: "win-msi",
    os: "windows",
    recommended: false,
    filename: `VNBot-${desktopVersion}.msi`,
    labelVi: "Windows (.msi cho IT)",
    labelEn: "Windows (.msi for IT)",
    hintVi: "Dùng khi bộ phận IT yêu cầu gói MSI",
    hintEn: "Use when your IT team requests an MSI package",
  },
  {
    id: "mac-dmg",
    os: "mac",
    recommended: true,
    filename: `VNBot-${desktopVersion}-universal.dmg`,
    labelVi: "macOS (.dmg Universal)",
    labelEn: "macOS (.dmg Universal)",
    hintVi: "Hỗ trợ cả Apple Silicon (M1–M4) & Intel",
    hintEn: "Supports Apple Silicon (M1–M4) & Intel",
  },
  {
    id: "linux-appimage",
    os: "linux",
    recommended: true,
    filename: `VNBot-${desktopVersion}.AppImage`,
    labelVi: "Linux (.AppImage)",
    labelEn: "Linux (.AppImage)",
    hintVi: "Tệp chạy trực tiếp cho Linux x86-64",
    hintEn: "Portable binary for x86-64 Linux",
  },
  {
    id: "linux-deb",
    os: "linux",
    recommended: false,
    filename: `vnbot_${desktopVersion}_amd64.deb`,
    labelVi: "Linux (.deb Ubuntu/Debian)",
    labelEn: "Linux (.deb Ubuntu/Debian)",
    hintVi: "Gói cài đặt chuẩn cho Ubuntu, Debian, Linux Mint",
    hintEn: "Native package for Ubuntu, Debian, Linux Mint",
  },
];

export const desktopRelease = {
  version: desktopVersion,
  baseUrl: desktopBaseUrl,
  sha256sumsUrl: `${desktopBaseUrl}/SHA256SUMS.txt`,
  previewNotice: process.env.LANDING_DESKTOP_PREVIEW_NOTICE?.trim() || null,
  formats: rawFormats.map((f) => ({
    ...f,
    url: `${desktopBaseUrl}/${f.filename}`,
    sha256: typeof checksums[f.filename] === "string" ? checksums[f.filename] : null,
  })),
};

const formatUrl = (id) => desktopRelease.formats.find((f) => f.id === id)?.url;

export const landingLinks = {
  start: "https://cloud.vnbot.run/sign-up",
  signIn: "https://cloud.vnbot.run/sign-in",
  help: "https://vnbot.run/help",
  support: "https://vnbot.run/support/",
  catalog: "https://vnbot.run/kho-bot",
  zaloGroup: "https://zalo.me/g/qd14ki3pghxb5u3enjxh",
  fanpage: "https://www.facebook.com/profile.php?id=61574988445270",
  aiking: "https://aikingx.com",
  workshop: "https://store.vnbot.run/su-kien/bot-la-gi-tu-chatbot-den-doi-bot-agent",
  store: "https://store.vnbot.run/",
  downloads: {
    windowsMsi: formatUrl("win-msi"),
    windows: formatUrl("win-exe"),
    mac: formatUrl("mac-dmg"),
    linux: formatUrl("linux-appimage"),
    linuxDeb: formatUrl("linux-deb"),
    sha256sums: desktopRelease.sha256sumsUrl,
  },
};

const server = process.env.LANDING_SERVER_COMPOSE_URL
  ? await resolveCustomerRelease(process.env.LANDING_SERVER_COMPOSE_URL)
  : null;

export const serverRelease = server && {
  version: new URL(server.compose).pathname.split("/")[2],
  composeUrl: server.compose,
  firewallUrl: server.firewall,
  composeSha256: server.composeSha256,
  firewallSha256: server.firewallSha256,
  deployUrl: server.deploy,
};

export function downloadOptions(lang) {
  const vi = lang !== "en";
  return [
    ...desktopRelease.formats.map((f) => ({
      id: f.id,
      os: f.os,
      recommended: f.recommended,
      filename: f.filename,
      label: vi ? f.labelVi : f.labelEn,
      hint: vi ? f.hintVi : f.hintEn,
      href: f.url,
      sha256: f.sha256,
    })),
    {
      id: "docker",
      os: "server",
      label: vi ? "Docker (VPS Linux)" : "Docker (Linux VPS)",
      hint: vi ? "Tự vận hành trên máy chủ" : "Self-host on your server",
      href: serverRelease?.composeUrl ?? null,
    },
    {
      id: "hostinger",
      os: "server",
      label: server ? (vi ? "Triển khai trên Hostinger" : "Deploy on Hostinger") : "Hostinger",
      hint: "Docker Manager",
      href: serverRelease?.deployUrl ?? null,
    },
  ];
}

const verifyCommands = desktopRelease.formats.map(({ os, filename }) => {
  if (os === "windows") {
    return { os: filename.endsWith(".exe") ? "Windows EXE (PowerShell)" : "Windows MSI (PowerShell)", cmd: `Get-FileHash .\\${filename} -Algorithm SHA256` };
  }
  if (os === "mac") return { os: "macOS (Terminal)", cmd: `shasum -a 256 ${filename}` };
  return { os: filename.endsWith(".deb") ? "Linux (.deb)" : "Linux (AppImage)", cmd: `sha256sum ${filename}` };
});

export const downloadsSectionCopy = {
  vi: {
    eyebrow: "Tải về miễn phí",
    title: `Tải VNBot ${desktopRelease.version} cho máy của bạn`,
    sub: "Chọn bộ cài theo hệ điều hành. Nếu máy không cho cài, hãy mở địa chỉ HTTPS của máy chủ VNBot do quản trị viên cấp trong trình duyệt.",
    recommendedBadge: "Khuyên dùng",
    sha256Label: "SHA-256",
    sha256PendingLabel: "Xem mã băm trong SHA256SUMS.txt",
    sha256Heading: "Kiểm tra toàn vẹn SHA-256",
    sha256Note: "Trong thư mục tải về, chạy lệnh cho tệp đã tải. Đối chiếu mã với dòng cùng tên và phiên bản trong SHA256SUMS.txt. Nếu thiếu mã hoặc mã không khớp, đừng mở tệp.",
    sha256ListLabel: "Mở danh sách SHA256SUMS.txt",
    verifyCommands,
    unsignedTitle: "Hướng dẫn mở bộ cài trên Windows, macOS và Linux",
    unsignedItems: [
      {
        title: "Windows (SmartScreen)",
        text: "Dùng .exe trừ khi IT yêu cầu .msi. Chỉ tiếp tục nếu mã SHA-256 khớp và máy cho phép cài. Nếu Windows SmartScreen hiện thông báo \"Windows protected your PC\", bấm \"More info\" (Thông tin thêm) rồi chọn \"Run anyway\" (Vẫn chạy).",
      },
      {
        title: "macOS (Gatekeeper)",
        text: "Mở tệp .dmg và kéo VNBot vào Applications. Nếu macOS báo nhà phát triển chưa xác minh, nhấp chuột phải (hoặc giữ Control + nhấp) vào VNBot.app → chọn Open, hoặc vào System Settings → Privacy & Security → chọn Open Anyway.",
      },
      {
        title: "Linux (.AppImage / .deb)",
        text: `Với .AppImage: chạy chmod +x VNBot-${desktopRelease.version}.AppImage && ./VNBot-${desktopRelease.version}.AppImage. Với Ubuntu/Debian (.deb): chạy sudo apt install ./vnbot_${desktopRelease.version}_amd64.deb.`,
      },
    ],
  },
  en: {
    eyebrow: "Free download",
    title: `Download VNBot ${desktopRelease.version} for your computer`,
    sub: "Choose the installer for your OS. If installation is blocked, open the VNBot server HTTPS address provided by your administrator in a browser.",
    recommendedBadge: "Recommended",
    sha256Label: "SHA-256",
    sha256PendingLabel: "Published in SHA256SUMS.txt",
    sha256Heading: "Verify SHA-256 checksum",
    sha256Note: "In your download folder, run the command for your file. Compare the result with the same filename and version in SHA256SUMS.txt. If the hash is missing or differs, do not run the file.",
    sha256ListLabel: "Open SHA256SUMS.txt",
    verifyCommands,
    unsignedTitle: "How to open installers safely on Windows, macOS, and Linux",
    unsignedItems: [
      {
        title: "Windows (SmartScreen)",
        text: "Use the .exe unless IT requests the .msi. Proceed only if the SHA-256 hash matches and your device permits installation. If Windows SmartScreen shows \"Windows protected your PC\", click \"More info\" and then \"Run anyway\".",
      },
      {
        title: "macOS (Gatekeeper)",
        text: "Open the .dmg and drag VNBot into Applications. If macOS warns about an unidentified developer, right-click (or Control-click) VNBot.app → choose Open, or go to System Settings → Privacy & Security → Open Anyway.",
      },
      {
        title: "Linux (.AppImage / .deb)",
        text: `For .AppImage: run chmod +x VNBot-${desktopRelease.version}.AppImage && ./VNBot-${desktopRelease.version}.AppImage. For Ubuntu/Debian (.deb): run sudo apt install ./vnbot_${desktopRelease.version}_amd64.deb.`,
      },
    ],
  },
};

