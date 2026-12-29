import type { AgentRunRequest } from "@rakazo/adapter-kit";
export function scriptedNavigation(lower: string): AgentRunRequest["script"] {
  if (lower.includes("bật bộ chọn mô hình ở thanh chat"))
    return [
      {
        assistant: "Bạn tự bật ở mục này nhé.\n\nVNBot → Chọn mô hình trong khung chat",
        complete: true,
      },
    ];
  if (lower.includes("thêm máy chủ mcp mẫu"))
    return [
      {
        toolCalls: [
          { name: "connect_app", args: { name: "Example", app: "https://192.0.2.1/mcp" } },
        ],
      },
    ];
  if (lower.includes("mcp approval card")) {
    return [
      {
        assistant: "i will register that server for your approval.",
        toolCalls: [
          {
            name: "add_mcp_server",
            args: { name: "Fixture MCP", transport: "stdio", command: "echo", assignToSelf: true },
          },
        ],
      },
    ];
  }
}
