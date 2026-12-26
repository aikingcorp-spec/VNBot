import type { AgentRuntimeEvent } from "@rakazo/adapter-kit";
import { abortableDelay, FIRST_DAY_PROMPT_MARKER } from "@rakazo/core";
import { FIRST_DAY_PROPOSALS_TOOL } from "../runs/tools/first-day-proposals.tool-definition.js";

function isVietnameseRun(prompt: string, systemPrompt?: string): boolean {
  if (prompt.includes("tiếng Việt")) return true;
  if (systemPrompt && /vietnamese|tiếng việt/i.test(systemPrompt)) return true;
  return /[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]/i.test(
    prompt.split("<current_time>")[0] ?? prompt,
  );
}

function extractOwnerLine(prompt: string): string {
  const beforeTags = (prompt.split(/<current_time>|<first_day_follow_up/)[0] ?? prompt).trim();
  const marker = "\nAnswer:";
  const answer = beforeTags.lastIndexOf(marker);
  if (answer >= 0) return beforeTags.slice(answer + marker.length).trim();
  const lines = beforeTags
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  return lines.at(-1) ?? beforeTags;
}

/** Emits a synthetic progress note, structured proposals, and follow-up turns for browser verification. */
export function scriptedFirstDayEvents(
  runId: string,
  prompt: string,
  signal: AbortSignal,
  systemPrompt?: string,
): AsyncIterable<AgentRuntimeEvent> | null {
  const isInitial = prompt.startsWith(FIRST_DAY_PROMPT_MARKER);
  const isAnswersFollowUp = prompt.includes('<first_day_follow_up stage="answers">');
  const isCorrectionFollowUp = prompt.includes('<first_day_follow_up stage="correction">');
  if (!isInitial && !isAnswersFollowUp && !isCorrectionFollowUp) return null;

  const isVi = isVietnameseRun(prompt, systemPrompt);

  if (isAnswersFollowUp) {
    return (async function* () {
      const ownerText = extractOwnerLine(prompt);
      if (/ignore-questions|skip questions|bỏ qua câu hỏi/i.test(ownerText)) {
        yield {
          type: "done",
          text: isVi
            ? "Được rồi, mình làm ngay việc bạn vừa nhờ nhé."
            : "Sure, I will focus on what you just asked for instead.",
        };
        return;
      }
      const savedFact = ownerText.slice(0, 240);
      yield {
        type: "tool",
        name: "remember",
        args: {
          shared: true,
          operations: [
            {
              action: "add",
              content: isVi
                ? `Thông tin cửa hàng chủ shop vừa xác nhận: ${savedFact}`
                : `Shop detail confirmed by owner: ${savedFact}`,
            },
          ],
        },
        executionId: `${runId}:remember:facts`,
      };
      yield {
        type: "text",
        text: isVi
          ? [
              "Mình đã lưu những điều bạn vừa nói để các bot trong không gian này cùng dùng.",
              "",
              "Một câu trả lời mẫu trước và sau khi có thông tin của bạn:",
              '- Trước: "Cửa hàng đổi trả trong [điền số ngày], phí giao hàng [điền mức phí]."',
              `- Sau: "Dạ, bên mình áp dụng theo thông tin bạn vừa dặn: ${savedFact}."`,
            ].join("\n")
          : [
              "I saved what you shared so every bot here can use it.",
              "",
              "One customer answer before and after:",
              '- Before: "Returns are within [fill in days], delivery fee is [fill in fee]."',
              `- After: "Here is what you confirmed: ${savedFact}."`,
            ].join("\n"),
      };
      yield {
        type: "ask",
        text: isVi
          ? "Câu trả lời này có đúng giọng của bạn chưa?"
          : "Does this answer sound like you?",
        actions: isVi
          ? [
              { id: "right", label: "Đúng ý rồi" },
              { id: "friendlier", label: "Thân thiện hơn" },
              { id: "shorter", label: "Ngắn gọn hơn" },
            ]
          : [
              { id: "right", label: "Sounds right" },
              { id: "friendlier", label: "Friendlier" },
              { id: "shorter", label: "Shorter" },
            ],
      };
    })();
  }

  if (isCorrectionFollowUp) {
    return (async function* () {
      const choice = extractOwnerLine(prompt).slice(0, 160);
      const isRight = /đúng ý|sounds right/i.test(choice);
      const isShorter = /ngắn|shorter/i.test(choice);
      const styleNote = isVi
        ? isRight
          ? "Giữ giọng trả lời khách như bản mẫu vừa duyệt."
          : isShorter
            ? "Trả lời khách ngắn gọn, đi thẳng vào ý chính."
            : "Trả lời khách thân thiện, gần gũi như đang nhắn trực tiếp."
        : isRight
          ? "Keep the approved customer reply tone."
          : isShorter
            ? "Keep customer replies short and straight to the point."
            : "Write customer replies in a warmer, friendlier tone.";
      yield {
        type: "tool",
        name: "remember",
        args: {
          shared: true,
          operations: [{ action: "add", content: styleNote }],
        },
        executionId: `${runId}:remember:style`,
      };
      yield {
        type: "done",
        text: isVi
          ? [
              isShorter
                ? 'Bản viết lại: "Dạ, phí giao hàng và đổi trả bên mình theo đúng thông tin bạn vừa dặn nhé!"'
                : 'Bản viết lại: "Chào bạn nha! Bên mình hỗ trợ giao hàng và đổi trả đúng như bạn vừa dặn, bạn cần mình tư vấn thêm cứ nhắn nhé."',
              "",
              `Từ giờ mình sẽ làm theo đúng ý bạn: ${styleNote} Bạn có thể xem và sửa những gì mình nhớ ở phần Trí nhớ trong Cài đặt.`,
            ].join("\n")
          : [
              isShorter
                ? 'Updated draft: "Shipping and returns follow the details you just confirmed."'
                : 'Updated draft: "Hi there! Shipping and returns follow the details you just confirmed—happy to help if you have any questions."',
              "",
              `From now on I will follow this style: ${styleNote} You can see and change what I remember in Settings under Memory.`,
            ].join("\n"),
      };
    })();
  }

  return (async function* () {
    yield {
      type: "progress",
      text: isVi
        ? "Phát hiện đầu tiên: mình đã đọc trang giới thiệu công khai và phần câu hỏi thường gặp."
        : "First finding: read the public overview and FAQ section.",
      activity: true,
    };
    await abortableDelay(1200, signal);
    if (signal.aborted) {
      yield { type: "done", text: "stopped" };
      return;
    }
    yield {
      type: "tool",
      name: FIRST_DAY_PROPOSALS_TOOL,
      args: {
        proposals: isVi
          ? [
              {
                name: "Chăm sóc khách hàng",
                reason: "Chưa có phần hỏi đáp ngắn về đổi trả và phí giao hàng.",
                first_task: "Trả lời câu hỏi thường gặp theo tài liệu hỏi đáp vừa soạn.",
              },
              {
                name: "Lên bài hằng tuần",
                reason: "Một chương trình ưu đãi cũ vẫn hiển thị dù đã quá hạn.",
                first_task: "Chuẩn bị bài đăng thay thế theo lịch 7 ngày đã soạn.",
              },
              {
                name: "Tổng hợp phản hồi",
                reason: "Giờ mở cửa khác nhau giữa trang chủ và trang liên hệ.",
                first_task: "Rà soát thông tin cửa hàng hằng tuần để báo sớm điểm lệch.",
              },
            ]
          : [
              {
                name: "Customer care",
                reason: "Shipping and return details are missing from the FAQ.",
                first_task: "Answer common customer questions using the drafted FAQ.",
              },
              {
                name: "Weekly posts",
                reason: "An expired promotion banner is still visible.",
                first_task: "Draft replacement posts from the seven-day content plan.",
              },
              {
                name: "Feedback summary",
                reason: "Opening hours differ between the home page and contact page.",
                first_task: "Check public shop info weekly and flag mismatches.",
              },
            ],
      },
      executionId: `${runId}:${FIRST_DAY_PROPOSALS_TOOL}`,
    };
    yield {
      type: "done",
      text: isVi
        ? [
            "Mình đã xem thông tin công khai bạn gửi (tài liệu mẫu kiểm thử).",
            "",
            "1. Ba điểm bạn có thể chưa để ý:",
            "- Giờ mở cửa ghi khác nhau giữa trang chủ và trang liên hệ (https://example.com/contact).",
            "- Một chương trình ưu đãi cũ vẫn hiển thị dù đã quá hạn (https://example.com/promo).",
            "- Chưa có phần hỏi đáp ngắn về đổi trả và phí giao hàng (https://example.com/faq).",
            "",
            "2. Tài liệu mình đã soạn sẵn (bản đầy đủ nằm trong trang và tệp):",
            '- Hỏi đáp: ví dụ "Cửa hàng đổi trả trong bao lâu? — [điền số ngày]".',
            "- Lịch 7 bài đăng: ví dụ bài ngày 1 giới thiệu sản phẩm chủ lực.",
            "",
            "3. Trang giới thiệu riêng tư cho khách đã sẵn sàng (chưa chia sẻ), có nút gọi điện và Zalo.",
            "",
            "4. Có vài chỗ chỉ bạn mới biết để mình trả lời khách cho đúng, bạn nhắn một dòng là đủ:",
            "- Phí giao hàng bên bạn tính thế nào?",
            "- Khách được đổi trả trong bao nhiêu ngày?",
            "- Giờ mở cửa chính xác là mấy giờ?",
          ].join("\n")
        : [
            "I reviewed the public information you shared (synthetic test data).",
            "",
            "1. Three things you may not have noticed:",
            "- Opening hours differ between the home page and contact page (https://example.com/contact).",
            "- An expired promotion banner is still visible (https://example.com/promo).",
            "- Shipping and return details are missing from the FAQ (https://example.com/faq).",
            "",
            "2. Drafts ready in pages/files (samples):",
            '- FAQ: "What is your return window? — [fill in days]".',
            "- 7-day posts: Day 1 highlights the main product.",
            "",
            "3. A private customer intro page is ready (not shared yet), with call and Zalo buttons.",
            "",
            "4. A few blanks only you can answer so I can reply to customers accurately (one line is enough):",
            "- What is your delivery fee?",
            "- How many days do customers have to return or exchange?",
            "- What are your exact opening hours?",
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
