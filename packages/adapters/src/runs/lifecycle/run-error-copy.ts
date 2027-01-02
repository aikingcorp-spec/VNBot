import { PREPAID_COMPUTER_EXHAUSTED, PREPAID_COMPUTER_EXPIRED } from "@rakazo/contracts";
import { normalizeRunError, serverCopyLocale, translateServerCopy } from "@rakazo/core";

/** These refusals are written and saved in Vietnamese, unlike every other run error. */
const prepaidRefusalsInEnglish: Readonly<Record<string, string>> = {
  [PREPAID_COMPUTER_EXPIRED]: "Your VNBot plan has expired. Open Billing to renew it.",
  [PREPAID_COMPUTER_EXHAUSTED]:
    "You have used all the cloud computer time in your plan. Open Billing to upgrade.",
};

/** A prepaid refusal as the person reads it; any other text comes back unchanged. */
export function prepaidRefusalText(savedLocale: unknown, message: string): string {
  return serverCopyLocale(savedLocale) === "vi"
    ? message
    : (prepaidRefusalsInEnglish[message] ?? message);
}

/** The words the apps show for the same failures, for alerts the server writes itself. */
const catalogs: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  vi: {
    "Could not confirm the group message. Check that the account is signed in, groups are enabled and the bot is still in the group.":
      "Chưa xác nhận được tin nhắn đã gửi vào nhóm. Hãy kiểm tra tài khoản còn đăng nhập, đã bật trò chuyện nhóm và bot vẫn ở trong nhóm.",
    "Review AI data sharing in Account settings before continuing.":
      "Xem lại mục chia sẻ dữ liệu với AI trong cài đặt tài khoản rồi thử lại.",
    "No computer hours left.": "Đã hết hạn mức máy bot.",
    "This computer stopped working. Recover the computer to rebuild it.":
      "Máy bot đã ngừng hoạt động. Chọn Khôi phục máy bot để tạo lại.",
    "This computer's system is damaged. Recover the computer to rebuild it.":
      "Hệ thống của máy bot đã bị hỏng. Chọn Khôi phục máy bot để tạo lại.",
    "The computer stopped responding. Try again.": "Máy bot không phản hồi. Hãy thử lại.",
    "The computer did not start. Try again.": "Máy bot chưa khởi động được. Hãy thử lại.",
    "Could not prepare the bot's computer. Check computer settings.":
      "Chưa chuẩn bị được máy bot. Hãy kiểm tra cài đặt máy bot.",
    "Something went wrong. Try again.": "Đã có lỗi xảy ra. Hãy thử lại.",
    "Chat context is inconsistent. Try again or start a new chat.":
      "Ngữ cảnh trò chuyện bị lỗi. Hãy thử lại hoặc bắt đầu cuộc trò chuyện mới.",
    "Too many computer requests. Try again later.":
      "Máy bot đang nhận quá nhiều yêu cầu. Hãy thử lại sau.",
    "Computers are unavailable right now. Try again later.":
      "Máy bot chưa sẵn sàng. Hãy thử lại sau.",
    "This connection's request limit is too small. Choose another model.":
      "Giới hạn yêu cầu của kết nối này quá nhỏ. Bạn hãy chọn mô hình khác.",
    "Image input is not configured for this model.": "Mô hình này chưa được bật đọc ảnh.",
    "This model cannot read images. Choose a model that supports images.":
      "Mô hình này không đọc được ảnh. Hãy chọn mô hình có hỗ trợ ảnh.",
    "This model's image limit is {limit}. Send fewer images or choose another model.":
      "Mô hình này nhận tối đa {limit} ảnh. Hãy gửi ít ảnh hơn hoặc chọn mô hình khác.",
    "Your OpenRouter": "OpenRouter của bạn",
    "Your OpenAI": "OpenAI của bạn",
    "Your Anthropic": "Anthropic của bạn",
    "Your model provider": "Nhà cung cấp mô hình của bạn",
    "Connect a model in Settings before running bots.":
      "Bạn hãy kết nối mô hình trong Cài đặt trước khi chạy bot.",
    "Your model provider signed you out. Sign in again to keep using it.":
      "Nhà cung cấp mô hình đã kết thúc phiên đăng nhập của bạn. Hãy đăng nhập lại để dùng tiếp.",
    "Not enough model credits. Add credits in Billing or connect your own API key.":
      "Bạn hãy kết nối mô hình trong Cài đặt trước khi chạy bot.",
    "Connect your own API key in Models or choose VNBot credits in Billing.":
      "Bạn hãy kết nối mô hình trong Cài đặt trước khi chạy bot.",
    "The model provider returned an error.": "Nhà cung cấp mô hình trả về lỗi.",
    "This model is temporarily unavailable. Try again after {time}.":
      "Mô hình này tạm thời chưa dùng được. Thử lại sau {time}.",
    "{provider} is rate limiting requests. Try again shortly.":
      "{provider} đang giới hạn số yêu cầu. Bạn hãy thử lại sau một lát.",
    "{summary} Resets {date}.": "{summary} Đặt lại vào {date}.",
    "{provider} rejected the API key. Check your connection settings.":
      "{provider} từ chối khóa API. Hãy kiểm tra cài đặt kết nối.",
    "{provider} can't run this model.": "{provider} không thể chạy mô hình này.",
    "{provider} denied access to this model.": "{provider} từ chối quyền truy cập mô hình này.",
    "The model provider blocked this request. Rephrase it or choose another model.":
      "Nhà cung cấp mô hình đã chặn yêu cầu này. Hãy viết lại yêu cầu hoặc chọn mô hình khác.",
    "The model returned an unusable response. Try again.":
      "Mô hình trả về phản hồi không dùng được. Bạn hãy thử lại.",
    "The model hit its output limit before finishing its reply.":
      "Mô hình đã đạt giới hạn đầu ra trước khi trả lời xong.",
    "This model's context window is too small. Choose another model.":
      "Cửa sổ ngữ cảnh của mô hình này quá nhỏ. Bạn hãy chọn mô hình khác.",
    "This request is too large for the model. Send less content or choose a model with a larger context window.":
      "Yêu cầu này quá lớn đối với mô hình. Hãy gửi ít nội dung hơn hoặc chọn mô hình có cửa sổ ngữ cảnh lớn hơn.",
    "The model provider rejected the request as too large. Send less content or choose another model.":
      "Nhà cung cấp mô hình đã từ chối yêu cầu vì quá lớn. Hãy gửi ít nội dung hơn hoặc chọn mô hình khác.",
    "The model endpoint is paused. Resume it with your provider or choose another model.":
      "Endpoint của mô hình đang tạm dừng. Hãy bật lại ở nhà cung cấp hoặc chọn mô hình khác.",
    "This server's tool result does not fit the model. Turn off Keep tool results whole for that server, or choose another model.":
      "Kết quả công cụ của máy chủ này không vừa giới hạn mô hình. Tắt Giữ nguyên kết quả công cụ cho máy chủ đó hoặc chọn mô hình khác.",
    "{provider} took too long to respond. Try again.":
      "{provider} phản hồi quá lâu. Bạn hãy thử lại.",
    "{provider} couldn't be reached. Check that it's running.":
      "Không thể kết nối tới {provider}. Bạn hãy kiểm tra xem dịch vụ có đang chạy không.",
    "{provider} is overloaded right now. Try again in a moment.":
      "{provider} đang quá tải. Bạn hãy thử lại sau một lát.",
    "This conversation is too long for the model. Retrying won't help. Start a new chat or shorten your message.":
      "Cuộc trò chuyện quá dài đối với mô hình. Thử lại cũng không giải quyết được. Bạn hãy bắt đầu cuộc trò chuyện mới hoặc rút ngắn tin nhắn.",
    "{provider} key hit its limit.": "Khóa {provider} đã đạt giới hạn.",
    "{provider} key hit its daily limit.": "Khóa {provider} đã đạt giới hạn hằng ngày.",
    "{provider} key hit its weekly limit.": "Khóa {provider} đã đạt giới hạn hằng tuần.",
    "{provider} key hit its monthly limit.": "Khóa {provider} đã đạt giới hạn hằng tháng.",
    "{provider} reached its credit limit.": "{provider} đã hết hạn mức credit.",
    "{provider} reached its daily credit limit.": "{provider} đã hết hạn mức credit hằng ngày.",
    "{provider} reached its weekly credit limit.": "{provider} đã hết hạn mức credit hằng tuần.",
    "{provider} reached its monthly credit limit.": "{provider} đã hết hạn mức credit hằng tháng.",
    "{provider} reached its spending limit.": "{provider} đã đạt giới hạn chi tiêu.",
    "{provider} reached its daily spending limit.":
      "{provider} đã đạt giới hạn chi tiêu hằng ngày.",
    "{provider} reached its weekly spending limit.":
      "{provider} đã đạt giới hạn chi tiêu hằng tuần.",
    "{provider} reached its monthly spending limit.":
      "{provider} đã đạt giới hạn chi tiêu hằng tháng.",
    "{summary} Your backup models also failed.":
      "{summary} Các mô hình dự phòng của bạn cũng gặp lỗi.",
    "{summary} No backup model was usable for this request.":
      "{summary} Không có mô hình dự phòng nào dùng được cho yêu cầu này.",
    "{summary} Backup models failed or were unavailable for this request.":
      "{summary} Các mô hình dự phòng gặp lỗi hoặc không khả dụng cho yêu cầu này.",
    "Unknown model for that provider":
      "Không tìm thấy mô hình này ở nhà cung cấp đã chọn. Hãy chọn mô hình khác.",
    "This model is not available with your current sign-in. Choose another model in Settings.":
      "Mô hình này không dùng được với tài khoản AI hiện tại. Hãy chọn mô hình khác.",
    "This model provider is not allowed on this server.":
      "Máy chủ này chưa cho phép nhà cung cấp AI đã chọn. Hãy nhờ chủ Không gian kiểm tra.",
    "{provider} is temporarily unavailable. Try again in a moment.":
      "{provider} đang gặp sự cố tạm thời. Hãy thử lại sau ít phút.",
    "The tools finished, but the model did not write a final answer. Rephrase the request and try again.":
      "Các bước đã chạy xong nhưng AI chưa viết câu trả lời. Hãy diễn đạt lại yêu cầu rồi thử lại.",
    "The model did not run the approved action. Try again.":
      "AI chưa thực hiện việc bạn đã duyệt. Hãy thử lại.",
    "This model has no reliable price. Connect your own API key to use it.":
      "Mô hình này chưa có giá rõ ràng. Hãy kết nối khóa API của bạn để dùng.",
    "Usage limit reached. Contact support to continue.":
      "Đã hết hạn mức sử dụng. Hãy liên hệ hỗ trợ để dùng tiếp.",
    "Subscribe in Billing to keep running bots.":
      "Hãy đăng ký gói trong Thanh toán để bot chạy tiếp.",
    "The originating conversation no longer authorizes this task.":
      "Cuộc trò chuyện giao việc này không còn cho phép bot làm tiếp.",
    "Your computer provider account needs an active plan or more credit.":
      "Tài khoản của bạn ở nhà cung cấp máy bot cần có gói đang hoạt động hoặc cần nạp thêm tiền.",
    "Not enough memory to start this computer. Stop another computer, then try again.":
      "Không đủ bộ nhớ để khởi động máy bot này. Hãy dừng một máy bot khác rồi thử lại.",
    "This computer's files are too large for it to start. Recover the computer to start again from its last save.":
      "Tệp trên máy bot quá lớn nên máy không khởi động được. Chọn Khôi phục máy bot để chạy lại từ bản lưu gần nhất.",
  },
};

/** A failed run's saved error as the person reads it. A language without a catalog keeps the original. */
export function runErrorNotificationBody(savedLocale: unknown, message: string): string {
  const locale = serverCopyLocale(savedLocale);
  if (!catalogs[locale]) return prepaidRefusalText(locale, message);
  const translate = (text: string, values?: Record<string, string | number>) =>
    translateServerCopy(locale, catalogs, text, values);
  // Some app advice comes back from the classifier untranslated.
  return translate(normalizeRunError(message, translate, locale).summary);
}
