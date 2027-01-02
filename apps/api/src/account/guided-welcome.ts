import type { MessageBlock, SignupSurveyRole } from "@rakazo/contracts";
import { SignupSurveyRoleSchema } from "@rakazo/contracts";
import { translateServerCopy } from "@rakazo/core";

const catalogs = {
  vi: {
    "Help me get started with this: {goal}": "Bạn giúp mình bắt đầu việc này nhé: {goal}",
    "Please help me {task} and ask me if you need anything.":
      "Bạn giúp mình {task} nhé, thiếu gì thì hỏi mình một câu.",
    "Build a small bot team for my work": "Lập đội bot cho công việc của mình",
    "Please suggest a team of two or three bots that fits my work, create it once I agree, then let one of them try a task right away.":
      "Bạn đề xuất cho mình một đội hai đến ba bot vừa với công việc của mình, mình đồng ý thì tạo rồi cho một bot làm thử một việc luôn nhé.",
    "Hi! I can help you study.": "Chào bạn! Bot có thể giúp bạn học.",
    "Make a study plan": "Lập kế hoạch học",
    "Make a quiz from my notes": "Tạo câu hỏi ôn tập",
    "Compare sources on a topic": "So sánh nguồn tài liệu",
    "Hi! I can help with everyday things.": "Chào bạn! Bot có thể giúp bạn lo việc hằng ngày.",
    "Plan meals for the week": "Lên thực đơn trong tuần",
    "Make a packing list": "Lập danh sách đồ cần mang",
    "Plan a family outing": "Lên kế hoạch đi chơi cùng gia đình",
    "Hi! I can help with technical work.": "Chào bạn! Bot có thể giúp bạn làm việc kỹ thuật.",
    "Explain an error message": "Giải thích thông báo lỗi",
    "Draft a testing checklist": "Lập danh sách kiểm thử",
    "Turn rough notes into a guide": "Viết hướng dẫn từ ghi chú",
    "Hi! I can help with your shop.": "Chào bạn! Bot có thể giúp bạn quản lý cửa hàng.",
    "Hi! I can help you take care of customers.":
      "Chào bạn! Bot có thể giúp bạn chăm sóc khách hàng.",
    "Hi! I can help you plan and write content.":
      "Chào bạn! Bot có thể giúp bạn lên kế hoạch và viết nội dung.",
    "Hi! I can help you with office work.": "Chào bạn! Bot có thể giúp bạn xử lý việc văn phòng.",
    "Hi! Pick something to start with.": "Chào bạn! Chọn một việc để bot giúp bạn nhé.",
    "Here are a few tasks you can do on your own.": "Đây là vài việc bot có thể giúp bạn làm.",
    "Here are a few tasks to help your team.": "Đây là vài việc bot có thể giúp nhóm bạn.",
    "Here are a few tasks to help at work.": "Đây là vài việc bot có thể giúp bạn ở công ty.",
    "You’d like help with: {goal}": "Bạn muốn bot giúp: {goal}",
    "Draft answers to customer questions": "Soạn câu trả lời cho khách",
    "Make an order checklist": "Lập danh sách việc cần làm cho đơn hàng",
    "Write a product description": "Viết mô tả sản phẩm",
    "Draft a message to follow up with a customer": "Soạn tin nhắn hỏi thăm khách",
    "Make a customer care checklist": "Lập danh sách việc chăm sóc khách hàng",
    "Draft a reply to a customer complaint": "Soạn phản hồi khi khách phàn nàn",
    "Plan a week of posts": "Lên lịch bài đăng cho một tuần",
    "Draft a product post": "Viết bài giới thiệu sản phẩm",
    "Suggest three topics for a short video": "Gợi ý ba chủ đề cho video ngắn",
    "Summarize meeting notes": "Tóm tắt ghi chú cuộc họp",
    "Make an expense tracking template": "Tạo mẫu theo dõi chi phí",
    "Draft an email to my team": "Soạn email gửi cho nhóm",
    "Plan my week": "Lên kế hoạch cho tuần này",
    "Draft a reply to an email": "Soạn thư trả lời email",
    "Turn notes into a to-do list": "Chuyển ghi chú thành danh sách việc cần làm",
  },
};

const BUILD_TEAM = "Build a small bot team for my work";

const general: { greeting: string; options: string[] } = {
  greeting: "Hi! Pick something to start with.",
  options: ["Plan my week", "Draft a reply to an email", "Turn notes into a to-do list"],
};

const byRole: Record<SignupSurveyRole, { greeting: string; options: string[] }> = {
  shop: {
    greeting: "Hi! I can help with your shop.",
    options: [
      "Draft answers to customer questions",
      "Make an order checklist",
      "Write a product description",
    ],
  },
  sales: {
    greeting: "Hi! I can help you take care of customers.",
    options: [
      "Draft a message to follow up with a customer",
      "Make a customer care checklist",
      "Draft a reply to a customer complaint",
    ],
  },
  marketing: {
    greeting: "Hi! I can help you plan and write content.",
    options: [
      "Plan a week of posts",
      "Draft a product post",
      "Suggest three topics for a short video",
    ],
  },
  office: {
    greeting: "Hi! I can help you with office work.",
    options: [
      "Summarize meeting notes",
      "Make an expense tracking template",
      "Draft an email to my team",
    ],
  },
  study: {
    greeting: "Hi! I can help you study.",
    options: ["Make a study plan", "Make a quiz from my notes", "Compare sources on a topic"],
  },
  personal: {
    greeting: "Hi! I can help with everyday things.",
    options: ["Plan meals for the week", "Make a packing list", "Plan a family outing"],
  },
  technical: {
    greeting: "Hi! I can help with technical work.",
    options: [
      "Explain an error message",
      "Draft a testing checklist",
      "Turn rough notes into a guide",
    ],
  },
  other: general,
  unspecified: general,
};

/** People who came to work see what VNBot does best first: a team, made for them in one press. */
const teamRoles = new Set<SignupSurveyRole>(["shop", "sales", "marketing", "office"]);

const teamCopy: Readonly<Record<string, string>> = {
  "1": "Here are a few tasks you can do on your own.",
  "2-10": "Here are a few tasks to help your team.",
  "11-50": "Here are a few tasks to help at work.",
};

export function guidedWelcome(
  survey: { role: string | null; teamSize: string | null; reason: string | null },
  locale: string | null,
): Extract<MessageBlock, { kind: "choice" }> | null {
  const role = SignupSurveyRoleSchema.safeParse(survey.role);
  if (!role.success) return null;
  const { greeting, options } = byRole[role.data];
  const t = (message: string, values?: Record<string, string>) =>
    translateServerCopy(locale, catalogs, message, values);
  const team = survey.teamSize ? teamCopy[survey.teamSize] : undefined;
  const goal = survey.reason?.trim();

  const custom =
    role.data === "other" && goal
      ? t("Help me get started with this: {goal}", { goal })
      : undefined;
  return {
    kind: "choice",
    sendOnClick: true,
    draft: true,
    question: team ? `${t(greeting)} ${t(team)}` : t(greeting),
    subtitle: survey.reason
      ? t("You’d like help with: {goal}", { goal: survey.reason })
      : undefined,

    options: [...(teamRoles.has(role.data) ? [BUILD_TEAM] : []), ...options]
      .slice(0, 3)
      .map((option, index) => {
        const label = t(option);
        const task = label.charAt(0).toLowerCase() + label.slice(1);
        return {
          id: ["day", "inbox", "research"][index] ?? "day",
          letter: String.fromCharCode(65 + index),
          label: index === 0 && custom ? custom : label,
          prompt:
            index === 0 && custom
              ? custom
              : option === BUILD_TEAM
                ? t(
                    "Please suggest a team of two or three bots that fits my work, create it once I agree, then let one of them try a task right away.",
                  )
                : t("Please help me {task} and ask me if you need anything.", { task }),
        };
      }),
  };
}
