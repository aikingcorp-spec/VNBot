import type { MessageBlock, SignupSurveyRole } from "@rakazo/contracts";
import { SignupSurveyRoleSchema } from "@rakazo/contracts";
import { translateServerCopy } from "@rakazo/core";

const catalogs = {
  vi: {
    "Ask me one short question if you need something essential. Otherwise, get started.":
      "Nếu thiếu thông tin cần thiết, hỏi mình một câu ngắn. Nếu đã đủ, bạn bắt đầu luôn nhé.",
    "Help me make a first pass at this work: {goal}":
      "Bạn giúp mình thử làm một phần việc này nhé: {goal}",
    "Hi! I can help you study.": "Chào bạn! Bot có thể giúp bạn học.",
    "Make a study plan": "Lập kế hoạch học",
    "Help me plan my study time for a topic.": "Bạn giúp mình lên kế hoạch học một chủ đề nhé.",
    "Quiz me on my notes": "Tạo câu hỏi ôn tập",
    "Make a short quiz from my notes.": "Bạn tạo một bài ôn tập ngắn từ ghi chú của mình nhé.",
    "Compare sources on a topic": "So sánh nguồn tài liệu",
    "Help me compare two sources on a topic.":
      "Bạn giúp mình so sánh hai nguồn tài liệu về một chủ đề nhé.",
    "Hi! I can help with everyday things.": "Chào bạn! Bot có thể giúp bạn lo việc hằng ngày.",
    "Plan meals for the week": "Lên thực đơn trong tuần",
    "Help me make a weekly meal plan.": "Bạn giúp mình lên thực đơn cho cả tuần nhé.",
    "Make a packing list": "Lập danh sách đồ cần mang",
    "Make me a packing list for a trip.": "Bạn lập giúp mình danh sách đồ cần mang đi xa nhé.",
    "Plan a family outing": "Lên kế hoạch đi chơi cùng gia đình",
    "Help me plan a family outing.": "Bạn giúp mình lên kế hoạch đi chơi cùng gia đình nhé.",
    "Hi! I can help with technical work.": "Chào bạn! Bot có thể giúp bạn làm việc kỹ thuật.",
    "Explain an error message": "Giải thích thông báo lỗi",
    "Help me figure out what an error message means.": "Bạn giúp mình hiểu một thông báo lỗi nhé.",
    "Draft a testing checklist": "Lập danh sách kiểm thử",
    "Help me make a test checklist for a change.":
      "Bạn giúp mình lập danh sách kiểm thử cho một thay đổi nhé.",
    "Turn rough notes into a guide": "Viết hướng dẫn từ ghi chú",
    "Help me turn rough notes into a short guide for a teammate.":
      "Bạn giúp mình viết hướng dẫn ngắn cho đồng nghiệp từ ghi chú nhé.",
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
    "My shop sells ..., and customers often ask about ... (price, delivery fee, returns). Please draft short, friendly replies.":
      "Cửa hàng mình bán …, khách hay hỏi … (giá, phí giao hàng, đổi trả). Bạn soạn giúp mình vài câu trả lời ngắn gọn, thân thiện nhé.",
    "My shop sells ..., takes orders via ..., and delivers by .... Please make a checklist for handling each order.":
      "Cửa hàng mình bán …, nhận đơn qua …, giao hàng bằng …. Bạn lập giúp mình danh sách kiểm tra cho mỗi đơn hàng nhé.",
    "My main product is ..., priced around ..., and what makes it stand out is .... Please write an easy-to-read description for customers.":
      "Mình bán …, giá khoảng …, điểm nổi bật là …. Bạn viết giúp mình mô tả dễ đọc cho khách nhé.",
    "I sell ..., this customer asked or bought about ... days ago, and I want to follow up without being pushy. Please draft a message.":
      "Mình bán …, khách đã mua hoặc hỏi giá khoảng … ngày trước, muốn nhắn hỏi thăm nhẹ nhàng. Bạn soạn giúp mình nhé.",
    "We sell ..., customers reach us via ..., and the most common issue is .... Please make a daily customer care checklist.":
      "Bên mình bán …, khách hay liên hệ qua …, vấn đề hay gặp là …. Bạn lập giúp mình danh sách việc cần theo dõi hằng ngày nhé.",
    "The customer is unhappy about ..., and our policy is .... Please draft a calm reply that keeps the relationship.":
      "Khách đang phàn nàn về …, cách xử lý của bên mình là …. Bạn soạn giúp mình câu trả lời bình tĩnh và giữ được khách nhé.",
    "We sell ..., our main customers are ..., and the tone I want is .... Please plan seven days of posts.":
      "Bên mình bán …, khách chính là …, giọng văn mình muốn là …. Bạn lên giúp mình lịch bài đăng 7 ngày nhé.",
    "The product I want to post about is ..., the price or offer is ..., and customers often hesitate because .... Please draft a natural post.":
      "Sản phẩm mình muốn đăng là …, giá/ưu đãi …, khách hay băn khoăn …. Bạn viết giúp mình một bài tự nhiên nhé.",
    "My work is about ..., customers mostly watch on ..., and they care most about .... Please suggest three easy short video topics.":
      "Mình làm về …, khách hay xem trên …, điều khách quan tâm nhất là …. Bạn gợi ý 3 chủ đề video ngắn dễ quay nhé.",
    "This meeting was about ..., the attendees were ..., and the decision needed is .... I will paste the notes below:":
      "Cuộc họp này về …, người tham gia gồm …, việc cần chốt là …. Mình dán ghi chú bên dưới nhé:\n",
    "I need to track expenses for ..., the main categories are ..., and I want to review it ... (weekly/monthly). Please make a simple template.":
      "Mình cần theo dõi chi phí cho …, các khoản chính gồm …, muốn xem theo … (tuần/tháng). Bạn tạo mẫu đơn giản giúp mình nhé.",
    "I want to email ..., the main point is ..., and I need everyone to ... by .... Please draft it.":
      "Mình muốn gửi cho …, nội dung chính là …, cần mọi người làm gì trước ngày …. Bạn soạn giúp mình nhé.",
    "This week my main tasks are ..., the most important one is ..., and my free time each day is about .... Please help me plan the week.":
      "Tuần này mình có các việc chính là …, việc quan trọng nhất là …, thời gian mỗi ngày khoảng …. Bạn sắp giúp mình nhé.",
    "The sender is ..., I want to reply by ..., in a ... (polite/friendly) tone. I will paste the email below:":
      "Người gửi là …, mình muốn trả lời theo hướng …, giọng văn … (lịch sự/thân mật). Mình dán email bên dưới nhé:\n",
    "These notes are about ..., and my top priority is .... I will paste the notes below:":
      "Mình có ghi chú về …, ưu tiên việc nào trước là …. Mình dán ghi chú bên dưới nhé:\n",
  },
};

type StarterOption = { label: string; draft: string };

const general: { greeting: string; options: StarterOption[] } = {
  greeting: "Hi! Pick something to start with.",
  options: [
    {
      label: "Plan my week",
      draft:
        "This week my main tasks are ..., the most important one is ..., and my free time each day is about .... Please help me plan the week.",
    },
    {
      label: "Draft a reply to an email",
      draft:
        "The sender is ..., I want to reply by ..., in a ... (polite/friendly) tone. I will paste the email below:",
    },
    {
      label: "Turn notes into a to-do list",
      draft: "These notes are about ..., and my top priority is .... I will paste the notes below:",
    },
  ],
};

const byRole: Record<SignupSurveyRole, { greeting: string; options: StarterOption[] }> = {
  shop: {
    greeting: "Hi! I can help with your shop.",
    options: [
      {
        label: "Draft answers to customer questions",
        draft:
          "My shop sells ..., and customers often ask about ... (price, delivery fee, returns). Please draft short, friendly replies.",
      },
      {
        label: "Make an order checklist",
        draft:
          "My shop sells ..., takes orders via ..., and delivers by .... Please make a checklist for handling each order.",
      },
      {
        label: "Write a product description",
        draft:
          "My main product is ..., priced around ..., and what makes it stand out is .... Please write an easy-to-read description for customers.",
      },
    ],
  },
  sales: {
    greeting: "Hi! I can help you take care of customers.",
    options: [
      {
        label: "Draft a message to follow up with a customer",
        draft:
          "I sell ..., this customer asked or bought about ... days ago, and I want to follow up without being pushy. Please draft a message.",
      },
      {
        label: "Make a customer care checklist",
        draft:
          "We sell ..., customers reach us via ..., and the most common issue is .... Please make a daily customer care checklist.",
      },
      {
        label: "Draft a reply to a customer complaint",
        draft:
          "The customer is unhappy about ..., and our policy is .... Please draft a calm reply that keeps the relationship.",
      },
    ],
  },
  marketing: {
    greeting: "Hi! I can help you plan and write content.",
    options: [
      {
        label: "Plan a week of posts",
        draft:
          "We sell ..., our main customers are ..., and the tone I want is .... Please plan seven days of posts.",
      },
      {
        label: "Draft a product post",
        draft:
          "The product I want to post about is ..., the price or offer is ..., and customers often hesitate because .... Please draft a natural post.",
      },
      {
        label: "Suggest three topics for a short video",
        draft:
          "My work is about ..., customers mostly watch on ..., and they care most about .... Please suggest three easy short video topics.",
      },
    ],
  },
  office: {
    greeting: "Hi! I can help you with office work.",
    options: [
      {
        label: "Summarize meeting notes",
        draft:
          "This meeting was about ..., the attendees were ..., and the decision needed is .... I will paste the notes below:",
      },
      {
        label: "Make an expense tracking template",
        draft:
          "I need to track expenses for ..., the main categories are ..., and I want to review it ... (weekly/monthly). Please make a simple template.",
      },
      {
        label: "Draft an email to my team",
        draft:
          "I want to email ..., the main point is ..., and I need everyone to ... by .... Please draft it.",
      },
    ],
  },
  study: {
    greeting: "Hi! I can help you study.",
    options: [
      { label: "Make a study plan", draft: "Help me plan my study time for a topic." },
      { label: "Quiz me on my notes", draft: "Make a short quiz from my notes." },
      { label: "Compare sources on a topic", draft: "Help me compare two sources on a topic." },
    ],
  },
  personal: {
    greeting: "Hi! I can help with everyday things.",
    options: [
      { label: "Plan meals for the week", draft: "Help me make a weekly meal plan." },
      { label: "Make a packing list", draft: "Make me a packing list for a trip." },
      { label: "Plan a family outing", draft: "Help me plan a family outing." },
    ],
  },
  technical: {
    greeting: "Hi! I can help with technical work.",
    options: [
      {
        label: "Explain an error message",
        draft: "Help me figure out what an error message means.",
      },
      { label: "Draft a testing checklist", draft: "Help me make a test checklist for a change." },
      {
        label: "Turn rough notes into a guide",
        draft: "Help me turn rough notes into a short guide for a teammate.",
      },
    ],
  },
  other: general,
  unspecified: general,
};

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
  const starters =
    role.data === "other" && goal
      ? [
          {
            label: "Help me make a first pass at this work: {goal}",
            draft: "Help me make a first pass at this work: {goal}",
          },
          ...options.slice(1),
        ]
      : options;
  const ask = t(
    "Ask me one short question if you need something essential. Otherwise, get started.",
  );
  return {
    kind: "choice",
    sendOnClick: true,
    draft: true,
    question: team ? `${t(greeting)} ${t(team)}` : t(greeting),
    subtitle: survey.reason
      ? t("You’d like help with: {goal}", { goal: survey.reason })
      : undefined,
    options: starters.map(({ label, draft }, index) => ({
      id: ["day", "inbox", "research"][index] ?? "day",
      letter: String.fromCharCode(65 + index),
      label: t(label, goal ? { goal } : undefined),
      prompt: [
        t(draft, goal ? { goal } : undefined),
        goal && draft !== "Help me make a first pass at this work: {goal}"
          ? t("You’d like help with: {goal}", { goal })
          : undefined,
        ask,
      ]
        .filter(Boolean)
        .join("\n\n"),
    })),
  };
}
