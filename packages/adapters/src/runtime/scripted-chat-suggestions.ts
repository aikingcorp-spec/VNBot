import type { AgentRunRequest, AgentRuntimeEvent } from "@rakazo/adapter-kit";

/** A complete Vietnamese exchange for the browser's offline suggestions journey. */
export function* scriptedChatSuggestions(
  request: AgentRunRequest,
): Generator<AgentRuntimeEvent, boolean> {
  if (request.runId.startsWith("chat-suggestions:")) {
    const messages = request.prompt.includes("Báo cáo")
      ? ["Làm bảng gửi sếp", "Tính cả phí giao hàng?"]
      : [];
    yield { type: "done", text: JSON.stringify(messages) };
    return true;
  }
  if (request.prompt.startsWith("Báo cáo ba phương án giao hàng cho cửa hàng")) {
    yield {
      type: "done",
      text: "Nhận tại cửa hàng miễn phí. Giao nội thành mất khoảng 30 phút. Gửi liên tỉnh thường mất 2 ngày.",
    };
    return true;
  }
  return false;
}
