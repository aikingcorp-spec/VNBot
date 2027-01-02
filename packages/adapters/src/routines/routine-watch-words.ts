import type { RoutineWatch } from "@rakazo/contracts";
import { serverCopyLocale, translateServerCopy } from "@rakazo/core";

/** What a watch says in chat, in the routine owner's language. */
export const WATCH_CATALOGS = {
  vi: {
    "The **{name}** routine's {label} check failed: {reason} I'll keep checking.":
      "Tác vụ **{name}** chưa kiểm tra được {label}. {reason} Tôi sẽ tiếp tục kiểm tra.",
    "I paused the **{name}** routine because its change check failed: {reason}\n\nReply here and I'll help fix it.":
      "Tôi đã tạm dừng tác vụ **{name}** vì không kiểm tra được thay đổi. {reason}\n\nHãy trả lời tại đây để tôi giúp bạn khắc phục.",
    "{name} routine: watching for changes": "Tác vụ {name} đang theo dõi thay đổi.",
    "{name} routine: no changes": "Tác vụ {name} chưa thấy thay đổi.",
    "Could not check the HTTPS endpoint.": "Không kết nối được với trang web.",
    "HTTPS check response is too large.": "Trang web gửi về quá nhiều dữ liệu.",
    "Tracked HTTP fields require a JSON response.":
      "Trang web cần trả về dữ liệu dạng JSON để bot đọc được các mục bạn theo dõi.",
    "HTTPS check JSON is too deeply nested.":
      "Dữ liệu JSON của trang web có quá nhiều lớp nên bot không đọc được.",
    "Could not check the product page.": "Không mở được trang sản phẩm.",
    "Could not read product availability from this page.":
      "Bot không xác định được sản phẩm còn hàng hay đã hết trên trang này.",
    "The previous watch reading is invalid.": "Không đọc được kết quả kiểm tra lần trước.",
    "The result is not JSON, so its tracked fields cannot be read.":
      "Kết quả không ở dạng JSON nên bot không đọc được các mục bạn theo dõi.",
    "The check returned incomplete output. Narrow the watched paths or reduce the command output.":
      "Kết quả kiểm tra bị thiếu. Hãy chọn ít tệp hơn hoặc giảm lượng dữ liệu mà lệnh trả về.",
    "The new owner must choose a different tool or replace the trigger before resuming this routine.":
      "Người phụ trách mới cần chọn công cụ khác hoặc thay điều kiện kích hoạt trước khi bật lại tác vụ.",
    "Check the MCP server connection and event access.":
      "Hãy kiểm tra kết nối với ứng dụng và quyền nhận sự kiện.",
    "MCP event response is too large.": "Ứng dụng gửi về quá nhiều dữ liệu sự kiện.",
    "The MCP server returned an invalid event response.":
      "Bot không đọc được dữ liệu sự kiện mà ứng dụng gửi về.",
    "The MCP server has reached its event limit.": "Ứng dụng đã đạt giới hạn nhận sự kiện.",
    "The MCP server rejected these event arguments.":
      "Ứng dụng không chấp nhận thông tin bạn nhập cho sự kiện này.",
    "This MCP event is no longer available.": "Ứng dụng không còn cung cấp sự kiện này.",
    "The MCP server returned an invalid event list.":
      "Bot không đọc được danh sách sự kiện mà ứng dụng gửi về.",
    "The MCP server returned too many event pages.": "Danh sách sự kiện của ứng dụng quá dài.",
    "MCP events are unavailable.": "Hiện chưa nhận được sự kiện từ ứng dụng.",
    "The MCP event catalog could not be read.": "Không đọc được danh sách sự kiện của ứng dụng.",
    "This MCP event does not support polling.": "Bot không thể tự kiểm tra sự kiện này theo lịch.",
    "The MCP server returned an invalid event batch.":
      "Bot không đọc được các sự kiện ứng dụng vừa gửi.",
    "This MCP server is unavailable to the bot.": "Bot chưa dùng được ứng dụng này.",
    "Fill in the required MCP event arguments.": "Hãy điền đủ thông tin bắt buộc cho sự kiện.",
    "Check the MCP event arguments.": "Hãy kiểm tra thông tin đã nhập cho sự kiện.",
    "The MCP server connection changed. Try again.":
      "Kết nối với ứng dụng đã thay đổi. Hãy thử lại.",
    "Reconnect the MCP server to receive events.": "Hãy kết nối lại ứng dụng để nhận sự kiện.",
    "Configure the final MCP server URL to receive events.":
      "Hãy nhập địa chỉ trực tiếp của ứng dụng để nhận sự kiện.",
    "This MCP server cannot be reached.": "Không kết nối được với ứng dụng này.",
    "Could not read MCP events.": "Không đọc được sự kiện từ ứng dụng.",
    "Could not read MCP events. Try again.": "Không đọc được sự kiện từ ứng dụng. Hãy thử lại.",
    "Could not check for MCP events.": "Không kiểm tra được sự kiện mới từ ứng dụng.",
    restock: "tình trạng còn hàng",
    "MCP event": "sự kiện từ ứng dụng",
    HTTPS: "trang web",
    "The saved MCP event cursor is invalid.":
      "Không đọc được vị trí đã lưu của lần kiểm tra trước.",
    "The MCP server is temporarily unavailable.": "Tạm thời chưa kết nối được với ứng dụng.",
    "This bot's computer is off in private chats.":
      "Bot không dùng được máy tính chung trong cuộc trò chuyện riêng.",
    "The change trigger's settings are not valid.": "Hãy kiểm tra lại cách theo dõi thay đổi.",
    "The routine's conditions cannot be read.": "Không đọc được điều kiện của tác vụ.",
    "The watched path must stay inside the bot's folder.": "Hãy chọn tệp trong thư mục của bot.",
    "This command is blocked.": "Lệnh này đã bị chặn.",
    "This bot has no computer to check.": "Bot chưa có máy tính để kiểm tra.",
    "No integrations are available to check.": "Chưa có ứng dụng nào được kết nối để kiểm tra.",
    "Could not look up the integration's tool.": "Không tìm được công cụ trong ứng dụng.",
    "The original integration is no longer available.":
      "Kết nối với ứng dụng ban đầu không còn dùng được.",
    "The installation is unavailable.": "Ứng dụng này không còn dùng được.",
    "This bot needs access to the app. Ask the person who manages the app to give it access.":
      "Bot này chưa được phép dùng ứng dụng. Hãy nhờ người quản lý ứng dụng cấp quyền cho bot này.",
    "I paused the **{name}** routine. {reason}": "Tôi đã tạm dừng tác vụ **{name}**. {reason}",
  },
};

export function watchFailureText(
  locale: unknown,
  reason: string,
  watch: RoutineWatch | null,
): string {
  if (serverCopyLocale(locale) !== "vi") return reason;
  const status = /^HTTPS check returned status (\d{3})\.$/.exec(reason)?.[1];
  if (status) return `Trang web báo lỗi ${status}.`;
  const productStatus = /^Product page check returned status (\d{3})\.$/.exec(reason)?.[1];
  if (productStatus) return `Trang sản phẩm báo lỗi ${productStatus}.`;
  if (reason.startsWith("Nothing exists at "))
    return reason.replace("Nothing exists at ", "Không tìm thấy tệp hoặc thư mục tại ");
  if (reason.startsWith("Could not list the watched files"))
    return reason
      .replace("Could not list the watched files", "Không đọc được danh sách tệp đang theo dõi")
      .replace("(exit ", "(mã lỗi ");
  if (reason.startsWith("Could not start the bot's computer: "))
    return "Không khởi động được máy tính của bot.";
  if (reason.startsWith("The check could not run on the computer: "))
    return "Máy tính không chạy được bước kiểm tra.";
  const size = /^The check returned more than (\d+) MiB\./.exec(reason)?.[1];
  if (size)
    return `Kết quả kiểm tra vượt quá ${size} MiB. Hãy chọn ít tệp hơn hoặc giảm lượng dữ liệu mà lệnh trả về.`;
  if (watch?.kind === "tool") {
    if (
      reason.endsWith(" can change data, so a change trigger can't run it. Pick a read-only tool.")
    )
      return `Công cụ ${watch.tool} có thể thay đổi dữ liệu. Hãy chọn công cụ chỉ đọc dữ liệu để kiểm tra tự động.`;
    if (reason.endsWith(" is blocked, so a change trigger can't run it."))
      return `Công cụ ${watch.tool} đã bị chặn nên bot không thể dùng để kiểm tra tự động.`;
    if (reason.endsWith(" needs approval under this space's rules, and a change check cannot ask."))
      return `Không gian này yêu cầu xác nhận khi dùng ${watch.tool}. Bot không thể xin xác nhận khi kiểm tra tự động.`;
  }
  if (reason.startsWith("No connected integration has a tool named "))
    return "Không tìm thấy công cụ này trong các ứng dụng đã kết nối.";
  if (reason.startsWith("Could not list the integration's tools: "))
    return "Không đọc được danh sách công cụ của ứng dụng.";
  if (reason.startsWith("The check command is refused by the desktop-protection guard: "))
    return "Máy tính đã chặn lệnh kiểm tra để bảo vệ thiết bị.";
  if (watch?.kind === "tool" && reason.startsWith(`${watch.tool} failed: `))
    return reason.replace(`${watch.tool} failed: `, "Ứng dụng báo lỗi khi kiểm tra: ");
  if (reason.startsWith("The check command exited with "))
    return reason.replace("The check command exited with ", "Lệnh kiểm tra trả về mã ");
  return translateServerCopy(locale, WATCH_CATALOGS, reason);
}
