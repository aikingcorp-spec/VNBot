import { decodeConnectionCode } from "./site-policy.mjs";

const $ = (id) => document.getElementById(id);

let state = null;
let busy = false;
let statusFailed = false;
const errors = {
  PAIR_AGAIN: "Mã không hợp lệ hoặc đã hết hạn. Hãy sao chép mã mới từ Cài đặt VNBot.",
  CODE_REQUIRED: "Hãy dán mã kết nối từ Cài đặt VNBot.",
  DISCONNECT_PENDING: "Hãy kiểm tra kết nối mạng rồi thử ngắt kết nối lại.",
  DISCONNECT_DISABLED: "Hãy nhờ quản trị viên bật đồng bộ rồi thử ngắt kết nối lại.",
  SYNC_DISABLED: "Hãy nhờ quản trị viên bật đồng bộ trình duyệt rồi thử lại.",
  COOKIE_READ_FAILED:
    "Chưa đọc được dữ liệu đăng nhập của một số trang. Hãy kiểm tra quyền truy cập trang trong Chrome rồi đồng bộ lại.",
  SITE_TOO_LARGE: "Dữ liệu trang quá lớn. Hãy chọn trang khác để đồng bộ.",
  STATUS_FAILED: "Chưa kiểm tra được kết nối.",
  ACTION_FAILED: "Chưa thực hiện được. Hãy kiểm tra kết nối rồi thử lại.",
  UNSUPPORTED_SITE: "Không hỗ trợ trang này. Hãy mở một trang web khác.",
  PARENT_EXCLUDED: "Hãy bỏ trang chính khỏi danh sách loại trừ trước.",
};
let actionError = "";
let pendingAllSitesConfirm = false;

function send(message) {
  return chrome.runtime.sendMessage(message);
}

function renderErrorBanner() {
  const banner = $("error-banner");
  const code = statusFailed ? "STATUS_FAILED" : actionError || state?.lastError;
  const text = code ? (Object.hasOwn(errors, code) ? errors[code] : errors.ACTION_FAILED) : "";
  $("retry-status-btn").classList.toggle("hidden", code !== "STATUS_FAILED");
  $("retry-status-btn").disabled = busy;
  if (!text) {
    banner.textContent = "";
    banner.classList.add("hidden");
  } else {
    banner.textContent = text;
    banner.classList.remove("hidden");
  }
}

function updateConnectPreview() {
  const raw = $("code-input").value.trim();
  const preview = $("connect-preview");
  const btn = $("connect-btn");
  if (!raw) {
    preview.classList.add("hidden");
    btn.disabled = busy;
    return;
  }
  const decoded = decodeConnectionCode(raw);
  if (!decoded) {
    preview.classList.add("hidden");
    btn.disabled = busy;
    return;
  }
  $("preview-server").textContent = decoded.apiUrl;
  const spaceRow = $("preview-space-row");
  if (decoded.spaceName) {
    $("preview-space").textContent = decoded.spaceName;
    spaceRow.classList.remove("hidden");
  } else {
    spaceRow.classList.add("hidden");
  }
  preview.classList.remove("hidden");
  btn.disabled = busy;
}

function relativeTime(iso) {
  if (!iso) return "";
  const diffSec = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 1000));
  if (diffSec < 60) return "Vừa xong";
  const mins = Math.round(diffSec / 60);
  if (mins < 60) return `${mins} phút trước`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs} giờ trước`;
  return `${Math.round(hrs / 24)} ngày trước`;
}

function render() {
  renderErrorBanner();
  if (!state) return;
  const connectView = $("connect-view");
  const connectedView = $("connected-view");
  const pendingDisconnectView = $("pending-disconnect-view");
  const pill = $("status-pill");
  const heading = $("heading");

  if (!state.connected) {
    heading.textContent = "Đồng bộ trình duyệt";
    pill.classList.add("hidden");
    pendingDisconnectView.classList.add("hidden");
    connectView.classList.remove("hidden");
    connectedView.classList.add("hidden");
    updateConnectPreview();
    return;
  }

  const config = state.config;
  const status = state.status;
  heading.textContent = config.spaceName || "Đồng bộ trình duyệt";
  pill.classList.toggle("hidden", Boolean(config.pendingDisconnect));

  if (config.pendingDisconnect) {
    connectView.classList.add("hidden");
    connectedView.classList.add("hidden");
    pendingDisconnectView.classList.remove("hidden");
    $("retry-disconnect-btn").disabled = busy;
    $("clear-local-btn").disabled = busy;
    return;
  }

  pendingDisconnectView.classList.add("hidden");
  pill.textContent = config.paused ? "Tạm dừng" : state.syncing ? "Đang đồng bộ" : "Đã kết nối";
  connectView.classList.add("hidden");
  connectedView.classList.remove("hidden");

  const card = $("current-site-card");
  if (state.currentTab) {
    card.classList.remove("hidden");
    $("current-site-host").textContent = state.currentTab.siteKey;
    $("current-site-sub").textContent = state.currentTab.allowed
      ? "Đang đồng bộ với VNBot"
      : "Chưa đồng bộ";
    const btn = $("toggle-site-btn");
    btn.disabled = busy;
    btn.textContent = state.currentTab.allowed
      ? config.mode === "all"
        ? "Loại trừ"
        : "Dừng"
      : "Đồng bộ trang";
  } else {
    card.classList.add("hidden");
  }

  $("sync-now-btn").disabled = busy || config.paused;
  const pauseBtn = $("pause-btn");
  pauseBtn.disabled = busy;
  pauseBtn.textContent = config.paused ? "Tiếp tục" : "Tạm dừng";

  $("last-sync").textContent = relativeTime(status?.connection?.lastSyncedAt);

  const sites = status?.sites ?? [];
  const list = $("sites-list");
  list.replaceChildren();
  for (const site of sites) {
    const li = document.createElement("li");
    li.className = "site-item";
    const meta = document.createElement("div");
    meta.className = "site-meta";
    const host = document.createElement("div");
    host.className = "host";
    host.textContent = site.siteKey;
    const sub = document.createElement("div");
    sub.className = "muted";
    sub.textContent = `${site.cookieCount} cookie, ${site.storageCount} mục`;
    meta.append(host, sub);

    const remove = document.createElement("button");
    remove.className = "btn ghost sm";
    remove.type = "button";
    remove.textContent = "Gỡ";
    remove.disabled = busy;
    remove.addEventListener("click", () => {
      void runAction(() => send({ type: "removeSite", siteKey: site.siteKey }));
    });
    li.append(meta, remove);
    list.append(li);
  }
  $("empty-sites").classList.toggle("hidden", sites.length > 0);

  const modeSelect = $("mode-select");
  modeSelect.value = pendingAllSitesConfirm ? "all" : config.mode === "all" ? "all" : "allowlist";
  modeSelect.disabled = busy;
  $("confirm-all-sites").classList.toggle("hidden", !pendingAllSitesConfirm);
  $("confirm-all-btn").disabled = busy;
  $("cancel-all-btn").disabled = busy;
  $("disconnect-btn").disabled = busy;
}

async function refresh() {
  busy = true;
  render();
  try {
    const next = await send({ type: "getState" });
    statusFailed = typeof next?.connected !== "boolean" || next.ok === false;
    if (!statusFailed) {
      state = next;
      if (
        !next.connected &&
        (actionError === "DISCONNECT_PENDING" || actionError === "DISCONNECT_DISABLED")
      ) {
        actionError = "";
      }
    }
  } catch {
    statusFailed = true;
  } finally {
    busy = false;
    render();
  }
}

async function runAction(fn) {
  busy = true;
  actionError = "";
  render();
  try {
    const res = await fn();
    actionError = res?.ok ? "" : res?.error || "ACTION_FAILED";
  } catch {
    actionError = "ACTION_FAILED";
  } finally {
    await refresh();
  }
}

$("retry-status-btn").addEventListener("click", () => {
  actionError = "";
  void refresh();
});

$("code-input").addEventListener("input", () => {
  actionError = "";
  renderErrorBanner();
  updateConnectPreview();
});

$("connect-btn").addEventListener("click", () => {
  const code = $("code-input").value.trim();
  if (!code) {
    actionError = "CODE_REQUIRED";
    renderErrorBanner();
    return;
  }
  if (!decodeConnectionCode(code)) {
    actionError = "PAIR_AGAIN";
    renderErrorBanner();
    return;
  }
  void runAction(async () => {
    const res = await send({ type: "connect", connectionCode: code });
    if (res?.ok) {
      $("code-input").value = "";
      updateConnectPreview();
    }
    return res;
  });
});

$("toggle-site-btn").addEventListener("click", () => {
  if (!state?.currentTab) return;
  void runAction(() =>
    send({
      type: "toggleSite",
      siteKey: state.currentTab.siteKey,
      origin: state.currentTab.origin,
      tabId: state.currentTab.tabId,
      enabled: !state.currentTab.allowed,
    }),
  );
});

$("sync-now-btn").addEventListener("click", () => {
  void runAction(() => send({ type: "syncNow" }));
});

$("pause-btn").addEventListener("click", () => {
  if (!state?.config) return;
  void runAction(() => send({ type: "setPaused", paused: !state.config.paused }));
});

$("mode-select").addEventListener("change", (event) => {
  const next = event.target.value;
  if (next === "all" && state?.config?.mode !== "all") {
    pendingAllSitesConfirm = true;
    render();
    return;
  }
  pendingAllSitesConfirm = false;
  void runAction(() => send({ type: "setMode", mode: next }));
});

$("confirm-all-btn").addEventListener("click", () => {
  pendingAllSitesConfirm = false;
  void runAction(() => send({ type: "setMode", mode: "all" }));
});

$("cancel-all-btn").addEventListener("click", () => {
  pendingAllSitesConfirm = false;
  render();
});

$("disconnect-btn").addEventListener("click", () => {
  void runAction(() => send({ type: "disconnect" }));
});

$("retry-disconnect-btn").addEventListener("click", () => {
  void runAction(() => send({ type: "disconnect" }));
});

$("clear-local-btn").addEventListener("click", () => {
  void runAction(() => send({ type: "forceClearLocal" }));
});

void refresh();
