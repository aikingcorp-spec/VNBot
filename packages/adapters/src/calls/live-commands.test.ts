import { expect, it } from "vitest";
import { instantSteps, mediaRequest } from "./live-commands.js";

it.each([
  ["đóng tab", "ctrl+w", "cmd+w"],
  ["mở tab mới", "ctrl+t", "cmd+t"],
  ["quay lại", "alt+left", "cmd+left"],
  ["màn hình nền", "win+d", "fn+f11"],
  ["thu nhỏ cửa sổ", "win+down", "cmd+m"],
  ["xuống cuối trang", "ctrl+end", "cmd+down"],
  ["qua tab bên phải", "ctrl+tab", "ctrl+tab"],
  ["dán", "ctrl+v", "cmd+v"],
])("chooses the native shortcut for %j", (words, windows, mac) => {
  expect(instantSteps(words)).toEqual([{ kind: "press", keys: windows }]);
  expect(instantSteps(words, "darwin")).toEqual([{ kind: "press", keys: mac }]);
});

it("opens Finder or Explorer and keeps later instructions on the same platform", () => {
  expect(instantSteps("mở thư mục", "win32")).toEqual([{ kind: "press", keys: "win+e" }]);
  expect(instantSteps("mở thư mục rồi mở ghi chú", "darwin")).toEqual([
    { kind: "open", app: "Finder" },
    { kind: "open", app: "Notes" },
  ]);
});

it.each([
  ["Mở Facebook", "url https://www.facebook.com"],
  ["mở một tab Facebook trên trang này đi", "url https://www.facebook.com"],
  ["Mở tab Facebook giúp anh nhé.", "url https://www.facebook.com"],
  ["em ơi vào trang Shopee", "url https://shopee.vn"],
  ["mở vnexpress.net", "url https://vnexpress.net"],
  ["mở tab mới", "press ctrl+t"],
  ["Mở cho anh một tab mới", "press ctrl+t"],
  ["đóng tab này", "press ctrl+w"],
  ["mở thêm một tab mới nữa đi", "press ctrl+t"],
  ["đóng cửa sổ này", "press alt+f4"],
  ["xuống chút nữa", "scroll 5"],
  ["lên chút", "scroll -5"],
  ["bấm phím Enter", "press enter"],
  ["qua tab bên phải", "press ctrl+tab"],
  ["quay lại", "press alt+left"],
  ["tải lại trang", "press f5"],
  ["cuộn xuống", "scroll 5"],
  ["lướt xuống tiếp đi", "scroll 5"],
  ["cuộn lên", "scroll -5"],
  ["xuống cuối trang", "press ctrl+end"],
  ["cuộn xuống ba lần", "scroll 21"],
  ["mở Zalo", "open zalo"],
  ["mở Zalo lên cho anh", "open zalo"],
  ["Mở ứng dụng Chrome", "open Google Chrome"],
  ["bấm nút Đăng nhập", "clickName đăng nhập"],
  ["gõ Xin chào Khoa", "type Xin chào Khoa"],
  ["viết chữ Cảm ơn chị", "type Cảm ơn chị"],
  ["tìm áo thun trên Shopee", "url https://shopee.vn/search?keyword=%C3%A1o%20thun"],
  ["Mở Chrome rồi vào Facebook", "open Google Chrome | url https://www.facebook.com"],
  ["Open YouTube", "url https://www.youtube.com"],
])("does %j without a model", (request, steps) => {
  const said = instantSteps(request)?.map(({ kind, ...step }) =>
    [kind, ...Object.values(step)].join(" "),
  );
  expect(said?.join(" | ")).toBe(steps);
});

it.each([
  "bấm vào cái đó",
  "chuyển sang tab Facebook",
  "chọn bài đầu tiên",
  "mở thư mới nhất của chị Lan",
  "tìm áo thun",
  "mở Chrome rồi đăng bài mới",
  "mở tab đơn hàng",
  "trả lời tin nhắn này là chiều anh qua",
  "đừng mở Facebook",
  "sao nó không mở Facebook",
  "viết thêm một đoạn cảm ơn",
  "nhập tên khách là chị Lan",
])("leaves %j to a look at the screen", (request) => {
  expect(instantSteps(request)).toBeUndefined();
});

it("answers at once however often the same words are repeated", () => {
  for (const words of [" ở tab này", " giúp anh", " một chút", " tab mới", " rồi mở x"])
    expect(instantSteps(`mở x${words.repeat(190)} z`)?.length ?? 0).toBeLessThan(2);
});

it.each([
  ["Mở nhạc YouTube cho anh", "https://www.youtube.com/results?search_query=nhạc hay nhất"],
  ["bật bài Nối vòng tay lớn", "https://www.youtube.com/results?search_query=bài nối vòng tay lớn"],
  ["mở phim Mai trên YouTube", "https://www.youtube.com/results?search_query=phim mai"],
  ["Mở nhạc Trịnh trên Spotify đi", "https://open.spotify.com/search/nhạc trịnh"],
  ["play some music", "https://www.youtube.com/results?search_query=top hits"],
])("looks for %j without a model", (request, address) => {
  const [step] = mediaRequest(request)?.steps ?? [];
  expect(step?.kind === "url" && decodeURIComponent(step.url)).toBe(address);
});

it.each(["mở bài tiếp theo", "phát nhạc", "mở video này", "mở YouTube", "xem đơn mới"])(
  "takes %j as something else than a search for music",
  (request) => {
    expect(mediaRequest(request)).toBeUndefined();
  },
);
