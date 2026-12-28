import type { Prisma } from "../generated/prisma/client.js";

export const VI = {
  ticket_id: "Mã",
  title: "Tiêu đề",
  status: "Trạng thái",
  todo: "Cần làm",
  doing: "Đang làm",
  review: "Chờ duyệt",
  blocked: "Đang vướng",
  done: "Đã xong",
  closed: "Không làm",
  priority: "Ưu tiên",
  low: "Thấp",
  normal: "Bình thường",
  high: "Cao",
  urgent: "Gấp",
  assignee: "Người phụ trách",
  description: "Mô tả",
  comments: "Bình luận",
  board: "Bảng",
  table: "Danh sách",
};
const EN: typeof VI = {
  ticket_id: "ID",
  title: "Title",
  status: "Status",
  todo: "To do",
  doing: "In progress",
  review: "In review",
  blocked: "Blocked",
  done: "Done",
  closed: "Won't do",
  priority: "Priority",
  low: "Low",
  normal: "Normal",
  high: "High",
  urgent: "Urgent",
  assignee: "Assignee",
  description: "Description",
  comments: "Comments",
  board: "Board",
  table: "Table",
};

/** The Collection an old task board becomes. Its column names are stored, so they are written in the owner's language; without one VNBot speaks Vietnamese. */
export function migratedBoardShape(locale: string | null | undefined): {
  fields: Prisma.InputJsonValue;
  views: Prisma.InputJsonValue;
  name: string;
} {
  const words = !locale || locale.toLowerCase().startsWith("vi") ? VI : EN;
  const options = (ids: readonly (keyof typeof VI)[]) =>
    ids.map((id) => ({ id, label: words[id] }));
  return {
    name: words.board,
    fields: [
      { id: "ticket_id", name: words.ticket_id, type: "text" },
      { id: "title", name: words.title, type: "text", primary: true, required: true },
      {
        id: "status",
        name: words.status,
        type: "select",
        options: options(["todo", "doing", "review", "blocked", "done", "closed"]),
      },
      {
        id: "priority",
        name: words.priority,
        type: "select",
        options: options(["low", "normal", "high", "urgent"]),
      },
      { id: "assignee", name: words.assignee, type: "text" },
      { id: "description", name: words.description, type: "text" },
      { id: "comments", name: words.comments, type: "text" },
    ],
    views: [
      { id: "board", name: words.board, type: "board", groupByFieldId: "status" },
      { id: "table", name: words.table, type: "table" },
    ],
  };
}
