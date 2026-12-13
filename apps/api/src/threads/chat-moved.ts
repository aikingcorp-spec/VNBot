import { ClientError } from "@rakazo/core";

/** Compare only against the authorized target. Older clients do not send a thread id. */
export function assertShownThread(actual: string | undefined, expected?: string) {
  if (expected && expected !== actual)
    throw new ClientError(
      "CONFLICT",
      "Cuộc trò chuyện đã thay đổi. Mở lại cuộc trò chuyện và kiểm tra bản nháp trước khi gửi.",
      "CHAT_MOVED",
    );
}
