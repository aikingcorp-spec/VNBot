import { i18n } from "@lingui/core";
import {
  COMPUTER_RECOVERY_REQUIRED_ERROR,
  CONNECTOR_AUTH_UNAVAILABLE,
  MCP_CURRENT_SPACE_REQUIRED,
  MCP_OAUTH_CLIENT_REQUIRED,
} from "@rakazo/contracts";
import { MODEL_IMAGE_INPUT_ERROR } from "@rakazo/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { messages as vi } from "../locales/vi/messages.po";
import { authErrorText, errorText, liveVoiceErrorText } from "./user-error.js";

beforeEach(() => {
  i18n.load("en", {});
  i18n.activate("en");
});

afterEach(() => i18n.activate("en"));

it("gives Vietnamese recovery steps when the network cannot send any more codes today", () => {
  i18n.load("vi", vi);
  i18n.activate("vi");
  expect(errorText({ code: "PHONE_NETWORK_DAILY_LIMIT", message: "Rate limited" })).toBe(
    "Mạng này đã hết lượt gửi mã hôm nay. Hãy thử vào ngày mai hoặc dùng mạng khác.",
  );
});

it.each([
  "GROUP_DELETE_FORBIDDEN",
  "COMPUTER_OWNER_REQUIRED",
  "COMPUTER_CHANGED",
  "COMPUTER_WAKE_UNAVAILABLE",
  "COMPUTER_ALLOWANCE_EXHAUSTED",
  "APP_ACCESS_REQUIRED",
  "TRIGGER_ACCOUNT_MISSING",
  "APPROVAL_EACH_TIME",
  "CHAT_ALREADY_LINKED",
  "EMAIL_SAVE_DISABLED",
  "LIST_SHARING_OWNER_REQUIRED",
  "VOICE_SETTINGS_CHANGED",
  "VOICE_SIGN_IN_REQUIRED",
  "VOICE_TIME_EXHAUSTED",
])("uses the same guidance for %s over RPC and a direct refusal", (kind) => {
  const direct = errorText({ code: kind, message: "Server detail" });
  expect(direct).not.toBe("Server detail");
  expect(errorText({ code: "FORBIDDEN", data: { kind }, message: "Other detail" })).toBe(direct);
});

it("keeps unknown browser and provider text out of a call failure", () => {
  expect(liveVoiceErrorText({ code: "UNKNOWN", error: "Private detail" })).toBe(
    liveVoiceErrorText(undefined),
  );
  expect(liveVoiceErrorText({ code: "VOICE_SETTINGS_CHANGED" })).not.toBe(
    liveVoiceErrorText(undefined),
  );
});

describe("authErrorText", () => {
  it("asks for a valid email when the server rejects its format", () => {
    expect(authErrorText({ code: "INVALID_EMAIL" }, "Fallback")).toBe("Enter a valid email");
  });

  it("maps PASSWORD_AUTH_DISABLED before the server message", () => {
    expect(
      authErrorText({ code: "PASSWORD_AUTH_DISABLED", message: "Server message" }, "Fallback"),
    ).toBe("Password sign-in is turned off on this server");
  });

  it("maps email code failures", () => {
    expect(authErrorText({ code: "INVALID_OTP", message: "Invalid OTP" }, "Fallback")).toBe(
      "Invalid code",
    );
    for (const code of ["OTP_EXPIRED", "TOO_MANY_ATTEMPTS"]) {
      expect(authErrorText({ code, message: "Server message" }, "Fallback")).toBe(
        "Request a new code",
      );
    }
    expect(
      authErrorText(
        { code: "TOO_MANY_REQUESTS", message: "Too many attempts. Try again later." },
        "Fallback",
      ),
    ).toBe("Too many attempts. Try again in a few minutes.");
    expect(authErrorText({ status: 429, message: "Rate limited" }, "Fallback")).toBe(
      "Too many attempts. Try again in a few minutes.",
    );
  });

  it("replaces Better Auth's raw too-short password message with the limit", () => {
    expect(
      authErrorText({ code: "PASSWORD_TOO_SHORT", message: "Password too short" }, "Fallback"),
    ).toBe("Password must be at least 8 characters");
    expect(authErrorText({ code: "PASSWORD_TOO_SHORT", minLength: 12 }, "Fallback")).toBe(
      "Password must be at least 12 characters",
    );
  });

  it("replaces Better Auth's raw too-long password message with the limit", () => {
    expect(
      authErrorText({ code: "PASSWORD_TOO_LONG", message: "Password too long" }, "Fallback"),
    ).toBe("Password must be 128 characters or fewer");
  });

  it("maps EMAIL_NOT_INVITED to the not approved notice", () => {
    expect(
      authErrorText(
        { code: "EMAIL_NOT_INVITED", message: "This email is not invited yet" },
        "Fallback",
      ),
    ).toBe("This email is not approved for VNBot yet");
  });

  it.each([
    ["EMAIL_INVITE_UNAVAILABLE", "Không thể hoàn tất đăng nhập. Vui lòng thử lại."],
    ["EMAIL_DELIVERY_UNAVAILABLE", "Hiện chưa thể gửi mã. Vui lòng thử lại sau."],
    ["IDENTITY_EXCHANGE_REJECTED", "Không thể hoàn tất đăng nhập. Yêu cầu mã mới."],
    ["REMOTE_DEVICE_CONFLICT", "Không thể hoàn tất đăng nhập. Liên hệ hỗ trợ."],
    ["REMOTE_DEVICE_REVOKED", "Không thể hoàn tất đăng nhập. Liên hệ hỗ trợ."],
  ])("shows translated recovery copy for %s", (code, expected) => {
    i18n.load("vi", vi);
    i18n.activate("vi");
    expect(authErrorText({ code, message: "private upstream diagnostics" }, "Fallback")).toBe(
      expected,
    );
  });

  it("says when a deactivated account tries to sign in", () => {
    expect(authErrorText({ code: "ACCOUNT_DEACTIVATED" }, "Fallback")).toBe(
      "This account is deactivated",
    );
  });

  it("keeps messages from older servers", () => {
    expect(authErrorText({ message: "Registration is closed" }, "Fallback")).toBe(
      "Registration is closed",
    );
  });
});

it("recognizes image compatibility errors from old clients and new servers", () => {
  expect(errorText(new Error(MODEL_IMAGE_INPUT_ERROR))).toBe(MODEL_IMAGE_INPUT_ERROR);
  expect(errorText(`  ${MODEL_IMAGE_INPUT_ERROR}  `)).toBe(MODEL_IMAGE_INPUT_ERROR);
});

it("shows copy for an app whose auth is not set up, never the provider response", () => {
  const error = Object.assign(new Error('400 {"error":{"slug":"ToolRouterV2_NoManagedAuth"}}'), {
    code: CONNECTOR_AUTH_UNAVAILABLE,
  });
  expect(errorText(error, "Could not connect")).toBe(
    "This app needs its own sign-in setup to connect.",
  );
});

it("asks for an OAuth client ID when the server cannot register one", () => {
  const error = Object.assign(new Error("Incompatible auth server"), {
    code: MCP_OAUTH_CLIENT_REQUIRED,
  });
  expect(errorText(error, "Could not sign in")).toBe("Needs an OAuth client ID");
});

it("asks for the current space in Vietnamese when it is missing from an MCP connection", () => {
  i18n.load("vi", vi);
  i18n.activate("vi");
  expect(errorText({ code: MCP_CURRENT_SPACE_REQUIRED })).toBe("Hãy chọn cả không gian hiện tại.");
});

it("says the server's own refusals in Vietnamese, with the name or number they carry", () => {
  i18n.load("vi", vi);
  i18n.activate("vi");
  const refusal = (message: string) => Object.assign(new Error(message), { code: "BAD_REQUEST" });
  expect(errorText(refusal("A label with that name already exists"))).toBe(
    i18n._("A label with that name already exists"),
  );
  expect(errorText(refusal("A label with that name already exists"))).not.toMatch(/already/);
  expect(errorText(refusal("You can have up to 3 organizations."))).toBe(
    "Bạn có thể có tối đa 3 tổ chức.",
  );
});

it("keeps a recovery conflict separate from a model or key problem", () => {
  expect(errorText({ code: "CONFLICT", message: COMPUTER_RECOVERY_REQUIRED_ERROR })).toBe(
    COMPUTER_RECOVERY_REQUIRED_ERROR,
  );
});

describe("a sentence the server wrote", () => {
  const answer = (message: string, status = 400) => Object.assign(new Error(message), { status });

  it("keeps unknown provider details out of Vietnamese UI", () => {
    i18n.load("vi", vi);
    i18n.activate("vi");
    expect(
      errorText(answer("Connector gmail is not configured"), "Không thể ủy quyền", "provider"),
    ).toBe("Không thể ủy quyền");
    expect(errorText(answer("Not Found", 404), "Không tải được", "provider")).toBe(
      "Không tải được",
    );
  });

  it("keeps text the app wrote itself, and technical detail, as before", () => {
    i18n.load("vi", vi);
    i18n.activate("vi");
    expect(errorText(new Error("Đã hủy đăng nhập."), "Không thể kết nối")).toBe(
      "Đã hủy đăng nhập.",
    );
    expect(errorText("Thêm tên máy chủ.", "Không thể kết nối")).toBe("Thêm tên máy chủ.");
    expect(errorText(answer("Internal server error", 500), "Không thể kết nối")).toBe(
      "Không thể kết nối",
    );
  });

  it("shows the server's sentence alone in English", () => {
    expect(errorText(answer("Connector gmail is not configured"), "Could not authorize")).toBe(
      "Connector gmail is not configured",
    );
  });
});

it("names the computer permission setting shown in navigation", () => {
  expect(errorText({ code: "HOST_COMPUTER_PERMISSION_DENIED", message: "refused" })).toContain(
    "Settings → Bot computer",
  );
});

it.each([
  ["rate", "Too many requests. Try again later.", "Có quá nhiều yêu cầu. Vui lòng thử lại sau."],
  [
    "key",
    "The API key is invalid. Check the connection.",
    "Khóa API không hợp lệ. Hãy kiểm tra lại kết nối.",
  ],
  ["credit", "The service has run out of credit.", "Dịch vụ đã hết hạn mức."],
  [
    "timeout",
    "The service took too long to respond. Try again.",
    "Dịch vụ phản hồi quá chậm. Vui lòng thử lại.",
  ],
  ["access", "This connection needs more permissions.", "Bạn chưa cấp đủ quyền cho kết nối này."],
  ["unknown", "Something went wrong. Try again.", "Đã có lỗi xảy ra. Hãy thử lại."],
])("E04/E05 localizes %s for both languages", (code, english, expected) => {
  expect(errorText({ code, message: "opaque detail" }, undefined, "provider")).toBe(english);
  i18n.load("vi", vi);
  i18n.activate("vi");
  expect(
    errorText(
      { code: "BAD_REQUEST", data: { kind: code }, message: "opaque detail" },
      undefined,
      "provider",
    ),
  ).toBe(expected);
  expect(errorText({ code, message: "opaque detail" }, undefined, "provider")).toBe(expected);
  expect(errorText({ kind: code, message: "opaque detail" }, undefined, "provider")).toBe(expected);
});

it("shows the localized phone refusal and the account message supplied by the delivery channel", () => {
  const error = { code: "PHONE_NUMBER_INVALID", message: "invalid" };
  expect(errorText(error)).toBe("Enter a valid phone number.");
  i18n.load("vi", vi);
  i18n.activate("vi");
  expect(errorText(error)).toBe("Số điện thoại không hợp lệ.");
  expect(
    errorText({
      code: "PHONE_ACCOUNT_MISSING",
      status: 400,
      message: "Số này chưa có tài khoản. Vui lòng nhập số khác.",
    }),
  ).toBe("Số này chưa có tài khoản. Vui lòng nhập số khác.");
});

it.each([
  ["en", "Billing is not available yet"],
  ["vi", "Sắp ra mắt"],
])("localizes disabled prepaid billing in %s", (locale, expected) => {
  i18n.load("vi", vi);
  i18n.activate(locale);
  for (const message of ["Billing is not enabled", "Prepaid billing is not enabled"]) {
    expect(errorText(Object.assign(new Error(message), { status: 404 }))).toBe(expected);
    expect(errorText({ code: "NOT_FOUND", message })).toBe(expected);
    expect(errorText(message, "Fallback", "provider")).toBe(expected);
  }
});

it("keeps the Vietnamese server sentence as written", () => {
  i18n.load("vi", vi);
  i18n.activate("vi");
  const message = "Mã đã hết hạn. Hãy yêu cầu mã mới.";
  expect(errorText(Object.assign(new Error(message), { status: 400 }))).toBe(message);
  expect(errorText({ code: "HOST_COMPUTER_PERMISSION_DENIED" })).toContain("Cài đặt → Máy bot");
});

it.each([
  [
    "Private model endpoints need MCP_ALLOW_PRIVATE_ENDPOINT=true on the API and worker.",
    "This private model server is blocked. Ask your administrator to allow the connection.",
    "Máy chủ AI riêng đang bị chặn. Hãy nhờ quản trị viên cho phép kết nối.",
  ],
  [
    "Could not read the deployment environment file at /srv/example/.env: EACCES",
    "VNBot cannot read the update settings. Ask your server administrator to check access.",
    "VNBot không đọc được cài đặt cập nhật. Hãy nhờ quản trị viên máy chủ kiểm tra quyền truy cập.",
  ],
])("explains a server refusal without exposing configuration (%s)", (message, en, vietnamese) => {
  const error = { code: "BAD_REQUEST", message };
  expect(errorText(error)).toBe(en);
  i18n.loadAndActivate({ locale: "vi", messages: vi });
  expect(errorText(error)).toBe(vietnamese);
});
