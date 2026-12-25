import type { AgentRuntimeEvent } from "@rakazo/adapter-kit";
import { abortableDelay, FIRST_DAY_PROMPT_MARKER } from "@rakazo/core";

/** Emits a synthetic progress note and first-day report for browser verification. */
export function scriptedFirstDayEvents(
  prompt: string,
  signal: AbortSignal,
): AsyncIterable<AgentRuntimeEvent> | null {
  if (!prompt.startsWith(FIRST_DAY_PROMPT_MARKER)) return null;
  return (async function* () {
    const isVi = prompt.includes("tiếng Việt");
    yield {
      type: "progress",
      text: isVi
        ? "Phát hiện đầu tiên: đã đọc trang giới thiệu công khai và phần câu hỏi thường gặp."
        : "First finding: read the public overview and FAQ section.",
      activity: true,
    };
    await abortableDelay(1200, signal);
    if (signal.aborted) {
      yield { type: "done", text: "stopped" };
      return;
    }
    yield {
      type: "done",
      text: isVi
        ? [
            "Mình đã xem thông tin công khai bạn gửi (tài liệu mẫu kiểm thử).",
            "",
            "Ba điểm bạn có thể chưa để ý:",
            "1. Giờ mở cửa ghi khác nhau giữa trang chủ và trang liên hệ (https://example.com/contact).",
            "2. Một chương trình ưu đãi cũ vẫn hiển thị dù đã quá hạn (https://example.com/promo).",
            "3. Chưa có phần hỏi đáp ngắn về đổi trả và phí giao hàng (https://example.com/faq).",
            "",
            "Mình đã soạn sẵn 10 câu hỏi khách hay hỏi (chỗ thiếu dữ liệu để trống), lịch 7 bài đăng theo giọng văn cửa hàng, và bản nháp trang giới thiệu riêng tư có nút gọi điện và Zalo.",
            "",
            "Ba bot mình đề xuất: Bot trả lời khách, Bot lên bài hằng tuần, và Bot tổng hợp phản hồi. Bạn bấm nút bên dưới nếu muốn tạo bot hoặc đặt lịch báo cáo sáng 8:00.",
          ].join("\n")
        : [
            "I reviewed the public information you shared (synthetic test data).",
            "",
            "Three things you may not have noticed:",
            "1. Opening hours differ between the home page and contact page (https://example.com/contact).",
            "2. An expired promotion banner is still visible (https://example.com/promo).",
            "3. Shipping and return details are missing from the FAQ (https://example.com/faq).",
            "",
            "I drafted ten likely customer questions with clear blanks for unknown facts, a seven-day post plan in the shop's tone, and a private introduction page with call and Zalo buttons.",
            "",
            "Three proposed bots: Customer reply bot, Weekly content bot, and Feedback summary bot. Click a button below to create one or schedule a daily 8:00 AM morning report.",
          ].join("\n"),
    };
  })();
}

/** A JSON object written in a message, or undefined for anything else, malformed text included. */
export function jsonObject(text: string): Record<string, unknown> | undefined {
  try {
    const value: unknown = JSON.parse(text);
    return value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}
