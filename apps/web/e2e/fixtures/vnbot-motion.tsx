import "../../src/styles.css";
import type { LogoAvatarActivity } from "@rakazo/core";
import { BotAvatar, VNBOT_SHAPES } from "@rakazo/ui-web";
import { CircleAlert, CircleHelp } from "lucide-react";
import { createRoot } from "react-dom/client";

const params = new URLSearchParams(window.location.search);
const theme = params.get("theme") === "dark" ? "dark" : "light";
document.documentElement.dataset.theme = theme;

const STATES: {
  key: string;
  label: string;
  activity: LogoAvatarActivity;
  status?: string;
  shapeIndex: number;
  color: string;
  detail: string;
}[] = [
  { key: "idle", label: "Rảnh", activity: "idle", shapeIndex: 0, color: "#93A460", detail: "Chờ lệnh" },
  {
    key: "thinking",
    label: "Đang nghĩ",
    activity: "thinking",
    shapeIndex: 1,
    color: "#6E9A4A",
    detail: "Đang cân nhắc đơn hàng",
  },
  {
    key: "reading",
    label: "Đang đọc",
    activity: "reading",
    shapeIndex: 2,
    color: "#F1E6CF",
    detail: "Đang đọc báo cáo kho",
  },
  {
    key: "writing",
    label: "Đang viết",
    activity: "writing",
    shapeIndex: 3,
    color: "#3F5694",
    detail: "Đang soạn tin trả lời khách",
  },
  {
    key: "computer",
    label: "Dùng máy tính",
    activity: "computer",
    shapeIndex: 4,
    color: "#F2A0B8",
    detail: "Đang mở bảng doanh thu",
  },
  {
    key: "working",
    label: "Đang làm",
    activity: "working",
    shapeIndex: 5,
    color: "#A9C8EC",
    detail: "Đang xử lý yêu cầu",
  },
  {
    key: "waiting",
    label: "Chờ bạn",
    activity: "waiting",
    status: "waiting_input",
    shapeIndex: 6,
    color: "#C8322B",
    detail: "Cần trả lời",
  },
  {
    key: "error",
    label: "Lỗi",
    activity: "error",
    status: "failed",
    shapeIndex: 7,
    color: "#F2B705",
    detail: "Lỗi",
  },
  {
    key: "done",
    label: "Xong",
    activity: "idle",
    status: "completed",
    shapeIndex: 0,
    color: "#1FA7A0",
    detail: "Đã hoàn thành",
  },
];

const FLEET_COLORS = [
  "#93A460",
  "#6E9A4A",
  "#F1E6CF",
  "#3F5694",
  "#F2A0B8",
  "#A9C8EC",
  "#C8322B",
  "#F2B705",
];

function MotionFixture() {
  return (
    <div className="min-h-screen bg-background text-foreground">
      <div className="mx-auto flex max-w-5xl flex-col gap-6 p-4 md:p-6">
        <section>
          <h1 className="mb-3 text-heading2 font-medium">Bảng trạng thái mascot VNBot</h1>
          <div
            data-testid="state-grid"
            className="grid grid-cols-3 gap-3 md:grid-cols-5"
          >
            {STATES.map((state) => (
              <div
                key={state.key}
                data-state-card={state.key}
                className="flex flex-col items-center gap-2 rounded-2xl border border-border bg-card p-3 text-center"
              >
                <div className="flex h-20 items-center justify-center">
                  <BotAvatar
                    avatarSet="vnbot"
                    color={`${state.color}::shape_${state.shapeIndex}`}
                    identity={`state-${state.key}`}
                    activity={state.activity}
                    status={state.status}
                    size={56}
                  />
                </div>
                <div className="space-y-0.5">
                  <div className="text-body-sm font-medium text-foreground">{state.label}</div>
                  <div
                    className={`flex items-center justify-center gap-1 text-caption ${
                      state.key === "error"
                        ? "font-medium text-destructive"
                        : state.key === "waiting"
                          ? "font-medium text-warning"
                          : "text-muted-foreground"
                    }`}
                  >
                    {state.key === "error" ? (
                      <CircleAlert size={12} aria-hidden="true" />
                    ) : state.key === "waiting" ? (
                      <CircleHelp size={12} aria-hidden="true" />
                    ) : null}
                    <span>{state.detail}</span>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </section>

        <section className="grid gap-4 md:grid-cols-[260px_minmax(0,1fr)]">
          <div className="rounded-2xl border border-border bg-sidebar p-2">
            <div className="px-2 py-1.5 text-label font-medium text-muted-foreground">
              Danh sách bot
            </div>
            <div data-testid="sidebar-preview" className="flex flex-col gap-0.5">
              {STATES.slice(0, 6).map((state) => (
                <div
                  key={state.key}
                  className="flex items-center gap-3 rounded-xl px-2.5 py-2"
                >
                  <BotAvatar
                    avatarSet="vnbot"
                    color={`${state.color}::shape_${state.shapeIndex}`}
                    identity={`side-${state.key}`}
                    activity={state.activity}
                    status={state.status}
                    size={38}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-body-sm font-medium">{state.label}</div>
                    <div className="truncate text-label text-muted-foreground">{state.detail}</div>
                  </div>
                </div>
              ))}
              {STATES.slice(6, 8).map((state) => (
                <div
                  key={state.key}
                  className="flex items-center gap-3 rounded-xl bg-sidebar-accent px-2.5 py-2"
                >
                  <BotAvatar
                    avatarSet="vnbot"
                    color={`${state.color}::shape_${state.shapeIndex}`}
                    identity={`side-${state.key}`}
                    activity={state.activity}
                    status={state.status}
                    size={38}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-body-sm font-medium">{state.label}</div>
                    <div
                      className={`flex items-center gap-1 text-label font-medium ${
                        state.key === "error" ? "text-destructive" : "text-warning"
                      }`}
                    >
                      {state.key === "error" ? (
                        <CircleAlert size={12} aria-hidden="true" />
                      ) : (
                        <CircleHelp size={12} aria-hidden="true" />
                      )}
                      <span className="truncate">{state.detail}</span>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="flex flex-col gap-4">
            <div className="rounded-2xl border border-border bg-card p-4">
              <div className="mb-3 text-label font-medium text-muted-foreground">
                Thanh tiêu đề khi đang xử lý việc dài
              </div>
              <div className="flex flex-wrap items-center justify-center gap-3">
                <div
                  data-testid="header-working-preview"
                  className="inline-flex min-h-11 items-center gap-2.5 rounded-full border border-border bg-background ps-2.5 pe-4 py-1.5 shadow-sm"
                >
                  <BotAvatar
                    avatarSet="vnbot"
                    color="#3F5694::shape_3"
                    identity="header-bot"
                    activity="writing"
                    status="running"
                    size={34}
                  />
                  <span className="flex min-w-0 flex-col text-start">
                    <span className="truncate text-body-lg font-medium leading-tight">Trợ lý bán hàng</span>
                    <span className="truncate text-label leading-tight text-muted-foreground">
                      Đang soạn tin trả lời khách
                    </span>
                  </span>
                </div>
              </div>
            </div>

            <div className="rounded-2xl border border-border bg-card p-4">
              <div className="mb-3 text-label font-medium text-muted-foreground">
                Dòng đang làm trong khung chat
              </div>
              <div className="flex min-h-14 items-center gap-3.5 px-2 py-1.5">
                <BotAvatar
                  avatarSet="vnbot"
                  color="#F2A0B8::shape_4"
                  identity="working-line-bot"
                  activity="computer"
                  status="running"
                  size={44}
                />
                <span className="text-body-lg text-muted-foreground">Đang mở bảng doanh thu</span>
              </div>
            </div>

            <div className="rounded-2xl border border-border bg-card p-6">
              <div className="flex flex-col items-center justify-center gap-3 text-center">
                <BotAvatar
                  avatarSet="vnbot"
                  color="#93A460::shape_0"
                  identity="empty-bot"
                  activity="idle"
                  size={88}
                />
                <div className="space-y-1">
                  <div className="text-heading3 font-medium">Trợ lý cửa hàng</div>
                  <div className="text-body-sm text-muted-foreground">Nhắn gì đó để bắt đầu</div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Offscreen list of 60 bots to confirm pausing when scrolled out of view. */}
        <section style={{ marginTop: 1800 }}>
          <div data-testid="fleet-60" className="grid grid-cols-6 gap-2 md:grid-cols-10">
            {Array.from({ length: 60 }, (_, index) => {
              const shapeIndex = index % VNBOT_SHAPES.length;
              const state = STATES[index % STATES.length]!;
              return (
                <div
                  key={index}
                  className="flex flex-col items-center gap-1 rounded-lg border border-border p-1.5"
                >
                  <BotAvatar
                    avatarSet="vnbot"
                    color={`${FLEET_COLORS[shapeIndex]}::shape_${shapeIndex}`}
                    identity={`fleet-${index}`}
                    activity={state.activity}
                    status={state.status}
                    size={36}
                  />
                </div>
              );
            })}
          </div>
        </section>
      </div>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<MotionFixture />);
