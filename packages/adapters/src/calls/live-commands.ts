import type { LivePlatform, LiveStep } from "../computers/screens/live-drive.js";

/** Sites people name without saying an address. Fixed: an address is never made up from a name. */
const SITES: Record<string, string> = {
  facebook: "https://www.facebook.com",
  fb: "https://www.facebook.com",
  messenger: "https://www.messenger.com",
  "zalo web": "https://chat.zalo.me",
  youtube: "https://www.youtube.com",
  google: "https://www.google.com",
  gmail: "https://mail.google.com",
  "google drive": "https://drive.google.com",
  drive: "https://drive.google.com",
  "google docs": "https://docs.google.com",
  "google sheets": "https://sheets.google.com",
  "google maps": "https://www.google.com/maps",
  "google dịch": "https://translate.google.com",
  "google calendar": "https://calendar.google.com",
  "lịch google": "https://calendar.google.com",
  shopee: "https://shopee.vn",
  lazada: "https://www.lazada.vn",
  tiki: "https://tiki.vn",
  "tiktok shop": "https://seller-vn.tiktok.com",
  tiktok: "https://www.tiktok.com",
  instagram: "https://www.instagram.com",
  chatgpt: "https://chatgpt.com",
  github: "https://github.com",
  linkedin: "https://www.linkedin.com",
  vnexpress: "https://vnexpress.net",
};
const SEARCH: Record<string, string> = {
  google: "https://www.google.com/search?q=",
  youtube: "https://www.youtube.com/results?search_query=",
  shopee: "https://shopee.vn/search?keyword=",
  lazada: "https://www.lazada.vn/catalog/?q=",
  tiki: "https://tiki.vn/search?q=",
  tiktok: "https://www.tiktok.com/search?q=",
  facebook: "https://www.facebook.com/search/top?q=",
  "google maps": "https://www.google.com/maps/search/",
};
/** What people call an app, when its Start menu name is another one. */
const APPS: Record<string, string> = {
  chrome: "Google Chrome",
  "google chrome": "Google Chrome",
  "cốc cốc": "Cốc Cốc",
  "cốc cốc browser": "Cốc Cốc",
  edge: "Microsoft Edge",
  word: "Word",
  excel: "Excel",
  powerpoint: "PowerPoint",
  "máy tính": "Calculator",
  "máy tính bỏ túi": "Calculator",
  "ghi chú": "Notepad",
  notepad: "Notepad",
  "cài đặt": "Settings",
};
const PLACES: Record<string, string> = {
  "thư mục": "win+e",
  "quản lý tệp": "win+e",
  "file explorer": "win+e",
  "màn hình nền": "win+d",
  "màn hình chính": "win+d",
  desktop: "win+d",
};

const NUMBERS: Record<string, number> = {
  một: 1,
  hai: 2,
  ba: 3,
  bốn: 4,
  năm: 5,
  sáu: 6,
  bảy: 7,
  tám: 8,
};

const START = /^(?:(?:em|bạn|bot|ơi|à|này|hãy|giúp|giùm|cho|anh|chị|mình|tôi|please|can you) )+/u;
const END = /(?: (?:giúp|giùm|hộ|cho|anh|chị|mình|tôi|em|với|nhé|nha|nhá|đi|ạ|please))+$/u;
const FOR_ME = / (?:giúp|giùm|hộ|cho) (?:anh|chị|em|mình|tôi)(?= |$)/gu;

/** The words of a request, in lower case and without punctuation or politeness. */
function plainWords(request: string): string {
  return request
    .toLowerCase()
    .replace(/[,.!?]+(?=\s|$)/g, "")
    .trim()
    .replace(START, "")
    .replace(FOR_ME, "")
    .replace(END, "")
    .replace(/^(mở .+) (?:lên|ra)$/u, "$1");
}

const press = (keys: string): LiveStep => ({ kind: "press", keys });
const url = (value: string): LiveStep => ({ kind: "url", url: value });
const scroll = (notches: number): LiveStep => ({ kind: "scroll", notches });

const MAC_KEYS: Record<string, string> = {
  "ctrl+tab": "ctrl+tab",
  "ctrl+shift+tab": "ctrl+shift+tab",
  "ctrl+end": "cmd+down",
  "ctrl+home": "cmd+up",
  "alt+left": "cmd+left",
  "alt+right": "cmd+right",
  "alt+f4": "cmd+shift+w",
  "alt+tab": "cmd+tab",
  "win+up": "ctrl+cmd+f",
  "win+down": "cmd+m",
  "win+d": "fn+f11",
  win: "cmd+space",
  f5: "cmd+r",
  f11: "ctrl+cmd+f",
};

const MAC_APPS: Record<string, string> = {
  Word: "Microsoft Word",
  Excel: "Microsoft Excel",
  PowerPoint: "Microsoft PowerPoint",
  Notepad: "Notes",
  Settings: "System Settings",
};

/** Translate fixed Windows shortcuts, preserving actual Mac Control chords from the model. */
export function macStep(step: LiveStep): LiveStep {
  if (step.kind === "open" && Object.hasOwn(MAC_APPS, step.app))
    return { kind: "open", app: MAC_APPS[step.app]! };
  if (step.kind !== "press") return step;
  if (step.keys === "win+e") return { kind: "open", app: "Finder" };
  const shortcut = MAC_KEYS[step.keys];
  if (shortcut) return press(shortcut);
  if (/^ctrl\+(?:shift\+)?[actsvwxzrl=-]$/.test(step.keys))
    return press(step.keys.replace(/^ctrl/, "cmd"));
  return press(step.keys.replace(/^win\+/, "cmd+"));
}

/** Whole requests that mean one fixed thing in any app. */
const FIXED: [RegExp, LiveStep[]][] = [
  [
    /^(?:mở )?(?:thêm )?(?:một |1 )?(?:tab|thẻ) mới(?: nữa)?$|^(?:open )?(?:a )?new tab$/u,
    [press("ctrl+t")],
  ],
  [/^(?:đóng|tắt) (?:tab|thẻ)(?: này)?$|^close (?:this |the )?tab$/u, [press("ctrl+w")]],
  [
    /^(?:mở lại|khôi phục) (?:tab|thẻ)(?: vừa (?:đóng|tắt))?$|^reopen (?:the )?(?:closed )?tab$/u,
    [press("ctrl+shift+t")],
  ],
  [
    /^(?:qua |sang |chuyển (?:qua |sang )?)?(?:tab|thẻ) (?:tiếp theo|tiếp|kế tiếp|kế|bên phải|sau)$|^(?:go to )?(?:the )?next tab$/u,
    [press("ctrl+tab")],
  ],
  [
    /^(?:qua |sang |về |chuyển (?:qua |sang |về )?)?(?:tab|thẻ) (?:trước|bên trái|trước đó)$|^(?:go to )?(?:the )?previous tab$/u,
    [press("ctrl+shift+tab")],
  ],
  [
    /^(?:tải lại|làm mới|refresh|reload|f5)(?: (?:trang|tab|web))?(?: này)?$|^(?:refresh|reload) (?:the )?page$/u,
    [press("f5")],
  ],
  [
    /^(?:quay lại|quay về|trở lại|lùi lại|back)(?: (?:trang|trang trước|trang cũ))?$|^go back$/u,
    [press("alt+left")],
  ],
  [/^(?:tiến tới|đi tới)(?: trang)?$|^go forward$/u, [press("alt+right")]],
  [
    /^(?:cuộn|kéo|lướt|trượt|scroll)(?: trang)?(?: xuống)?(?: tiếp| thêm| nữa| chút| một chút| tí)*$|^scroll down$/u,
    [scroll(5)],
  ],
  [
    /^(?:cuộn|kéo|lướt|trượt|scroll)(?: trang)? (?:lên|ngược lên)(?: tiếp| thêm| nữa| chút| một chút| tí)*$|^scroll up$/u,
    [scroll(-5)],
  ],
  [
    /^(?:cuộn |kéo |lướt )?(?:xuống|tới|đến) (?:cuối|dưới cùng|cuối cùng)(?: trang)?$|^scroll to (?:the )?bottom$/u,
    [press("ctrl+end")],
  ],
  [
    /^(?:cuộn |kéo |lướt )?(?:lên|về) (?:đầu|trên cùng|đầu tiên)(?: trang)?$|^scroll to (?:the )?top$/u,
    [press("ctrl+home")],
  ],
  [/^phóng to(?: trang| chữ)$|^zoom in$/u, [press("ctrl+=")]],
  [/^thu nhỏ(?: trang| chữ)$|^zoom out$/u, [press("ctrl+-")]],
  [/^phóng to(?: cửa sổ)?$|^maximi[sz]e(?: (?:the |this )?window)?$/u, [press("win+up")]],
  [/^(?:thu nhỏ|ẩn)(?: cửa sổ)?$|^minimi[sz]e(?: (?:the |this )?window)?$/u, [press("win+down")]],
  [
    /^(?:đóng|tắt) (?:cửa sổ|ứng dụng|app)(?: này)?$|^close (?:this |the )?(?:window|app)$/u,
    [press("alt+f4")],
  ],
  [
    /^(?:xuống|xuống dưới)(?: tiếp| thêm| nữa| chút| một chút| tí)*$|^(?:page )?down$/u,
    [scroll(5)],
  ],
  [/^(?:lên|lên trên)(?: tiếp| thêm| nữa| chút| một chút| tí)*$|^(?:page )?up$/u, [scroll(-5)]],
  [/^toàn màn hình$|^full ?screen$/u, [press("f11")]],
  [/^(?:chuyển|đổi) (?:cửa sổ|ứng dụng)$|^switch (?:window|app)s?$/u, [press("alt+tab")]],
  [/^(?:nhấn |bấm |ấn )?(?:phím )?enter$|^press enter$/u, [press("enter")]],
  [/^(?:nhấn |bấm |ấn )?(?:phím )?(?:esc|escape)$|^press esc(?:ape)?$/u, [press("escape")]],
  [/^(?:chọn|bôi đen) (?:tất cả|hết)$|^select all$/u, [press("ctrl+a")]],
  [/^(?:sao chép|copy)$/u, [press("ctrl+c")]],
  [/^(?:dán|paste)$/u, [press("ctrl+v")]],
  [/^(?:hoàn tác|undo)$/u, [press("ctrl+z")]],
  [/^(?:lưu|save)(?: lại| file| tệp| this)?$/u, [press("ctrl+s")]],
  [
    /^(?:tạm dừng|dừng|phát|phát tiếp|mở tiếp) (?:nhạc|video|bài hát)$|^(?:play|pause)(?: (?:the )?(?:music|video))?$/u,
    [press("playpause")],
  ],
  [
    /^(?:tăng|to|vặn to)(?: âm lượng| tiếng| loa)$|^volume up$/u,
    [press("volumeup"), press("volumeup"), press("volumeup")],
  ],
  [
    /^(?:giảm|nhỏ|vặn nhỏ)(?: âm lượng| tiếng| loa)$|^volume down$/u,
    [press("volumedown"), press("volumedown"), press("volumedown")],
  ],
  [/^(?:tắt|bật) (?:tiếng|loa|âm thanh)$|^(?:un)?mute$/u, [press("mute")]],
];

const OPEN =
  /^(?:mở|vào|chạy|bật|khởi động|qua|sang|chuyển sang|chuyển qua|open|launch|go to|switch to)(?: cho)? (.+)$/u;
/** Words around a name that say it is a page: "tab Facebook", "trang Shopee". */
const PAGE_WORD =
  /^(?:(?:một |1 |a |the )?(?:new )?(?:tab|thẻ|trang|trang web|web|website|cửa sổ)(?: mới)?(?: của)? )/u;
const PAGE_TAIL =
  /(?: (?:(?:trên|ở|trong) (?:trang|tab|trình duyệt|cửa sổ|chrome|web)|mới|website|page|tab|này|đó))+$/u;
const GO_OVER = /^(?:qua|sang|chuyển|go to|switch to) /u;
const APP_WORD = /^(?:app|ứng dụng|phần mềm|chương trình) /u;
/** A name with one of these is a longer task, which needs a look at the screen. */
const TASK =
  /(?:^| )(?:và|rồi|xong|sau đó|để|với|từ|tới|đến|trong|trên|ở|của|cái|thư|file|tệp|ảnh|video|tin|nút|mục|and|then|to|with|from|in|on|the)(?: |$)/u;

function open(plain: string): LiveStep[] | undefined {
  const target = plain.match(OPEN)?.[1];
  if (!target) return;
  // Going over to a tab is about one that is open already, which only a look can find.
  if (GO_OVER.test(plain) && PAGE_WORD.test(target)) return;
  const site = target.replace(PAGE_WORD, "").replace(PAGE_TAIL, "").trim();
  if (Object.hasOwn(SITES, site)) return [url(SITES[site]!)];
  if (/^(?:[a-z0-9-]+\.)+[a-z]{2,}$/.test(site)) return [url(`https://${site}`)];
  const name = target.replace(APP_WORD, "").trim();
  if (Object.hasOwn(PLACES, name)) return [press(PLACES[name]!)];
  if (Object.hasOwn(APPS, name)) return [{ kind: "open", app: APPS[name]! }];
  if (PAGE_WORD.test(target) || TASK.test(name) || name.split(" ").length > 4) return;
  return /^[\p{L}\p{N}][\p{L}\p{N} .+-]*$/u.test(name) ? [{ kind: "open", app: name }] : undefined;
}

const SEARCH_FOR =
  /^(?:tìm kiếm|tìm|search|kiếm|tra)(?: for| cho)? (.+?)(?: (?:trên|ở|trong|on|in) (google maps|google|youtube|shopee|lazada|tiki|tiktok|facebook))?$/u;
const SEARCH_ON =
  /^(?:mở |lên |vào )?(google maps|google|youtube|shopee|lazada|tiki|tiktok|facebook)(?: rồi)? (?:tìm kiếm|tìm|search|kiếm)(?: for| cho)? (.+)$/u;

function search(plain: string): LiveStep[] | undefined {
  const on = plain.match(SEARCH_ON);
  const [words, site] = on ? [on[2]!, on[1]!] : (plain.match(SEARCH_FOR)?.slice(1) ?? []);
  // Without a site it can mean the page in front, which only a look can tell.
  return words && site ? [url(`${SEARCH[site]}${encodeURIComponent(words)}`)] : undefined;
}

const PLAY =
  /^(?:mở|bật|phát|nghe|xem|chơi|play|put on)(?: cho| thử| một| 1| vài| some| a)* ((?:nhạc|bài hát|bài|ca khúc|video|clip|phim|playlist|podcast|music|song|movie)(?: .+)?)$/u;
const PLAY_ON =
  /(?:^| )(?:(?:trên|ở|bằng|qua|on) )?(youtube music|youtube|spotify|zing mp3)(?= |$)/u;
const PLAYERS: Record<string, string> = {
  youtube: "https://www.youtube.com/results?search_query=",
  "youtube music": "https://music.youtube.com/search?q=",
  spotify: "https://open.spotify.com/search/",
  "zing mp3": "https://zingmp3.vn/tim-kiem/tat-ca?q=",
};
/** Points at something on the screen, or goes on with another task. */
const NOT_A_TITLE =
  /(?:^| )(?:này|đó|kia|tiếp|khác|trước|kế|đầu tiên|thứ|rồi|xong|sau đó|this|that|next|previous|another|then)(?: |$)/u;

/**
 * Something to listen to or watch: where to look for it, and what is left to do there. The search
 * needs no model, and some models refuse to look for a song by its name.
 */
export function mediaRequest(request: string): { steps: LiveStep[]; next: string } | undefined {
  const plain = plainWords(request);
  // "Phát nhạc" goes on with what was paused.
  if (FIXED.some(([pattern]) => pattern.test(plain))) return;
  const wanted = plain.match(PLAY)?.[1];
  if (!wanted || NOT_A_TITLE.test(wanted)) return;
  const player = wanted.match(PLAY_ON)?.[1] ?? "youtube";
  const words = wanted.replace(PLAY_ON, "").trim();
  if (!words) return;
  const query = words === "nhạc" ? "nhạc hay nhất" : words === "music" ? "top hits" : words;
  return {
    steps: [url(`${PLAYERS[player]}${encodeURIComponent(query)}`)],
    next: "Click the first result on this page that is not an ad, so that it opens and plays. If it is there but paused, start it. Then done.",
  };
}

const CLICK =
  /^(?:bấm|nhấn|ấn|nhấp|click|chọn|tap|press)(?: vào| on)?(?: (?:cái )?(?:nút|tab|mục|thẻ|liên kết|link|chữ|the))? (.+)$/u;
/** A name that only points, such as "cái đó", says nothing without a look. */
const POINTING =
  /(?:^| )(?:này|đó|kia|đây|đầu tiên|cuối cùng|thứ|cái|bên|phía|góc|màu|hình|this|that|first|last|second|it)(?: |$)/u;
/** "Viết thư cảm ơn" asks for a letter and "nhập tên khách" names a field; "gõ" gives the words. */
const TYPE = /^(?:(?:gõ|type)(?: chữ| vào)?|(?:đánh|viết|nhập) chữ) (.+)$/iu;
const SCROLL_MORE =
  /^(?:cuộn|kéo|lướt)(?: trang)? (xuống|lên) (\d|một|hai|ba|bốn|năm|sáu|bảy|tám) (?:lần|trang)$/u;

function single(request: string, platform: LivePlatform): LiveStep[] | undefined {
  const plain = plainWords(request);
  if (!plain) return;
  if (/^(?:màn hình nền|màn hình chính|desktop|show desktop)$/u.test(plain))
    return [press("win+d")];
  if (
    platform === "darwin" &&
    /^(?:đóng|tắt) (?:ứng dụng|app)(?: này)?$|^close (?:this |the )?app$/u.test(plain)
  )
    return [press("cmd+q")];
  for (const [pattern, steps] of FIXED) if (pattern.test(plain)) return steps;
  const more = plain.match(SCROLL_MORE);
  if (more) {
    const times = NUMBERS[more[2]!] ?? Number(more[2]);
    return [scroll((more[1] === "lên" ? -1 : 1) * Math.min(60, times * 7))];
  }
  const found = search(plain);
  if (found) return found;
  const opened = open(plain);
  if (opened) return opened;
  const name = plain.match(CLICK)?.[1];
  if (name && !POINTING.test(name) && !TASK.test(name) && name.split(" ").length <= 6)
    return [{ kind: "clickName", name }];
  // The words to type keep the capitals and marks they were heard with.
  const typed = request.trim().match(TYPE)?.[1];
  if (typed && !TASK.test(typed.toLowerCase())) return [{ kind: "type", text: typed }];
}

/** Joins two requests said in one breath: "mở Chrome rồi vào Facebook". */
const NEXT = /\s*(?:,\s*)?(?:\brồi thì\b|\s(?:rồi|xong|sau đó|and then|then)\s)\s*/iu;

/**
 * The steps of a request that needs no look at the screen and no model, so it happens at once.
 * Anything less than certain is left to the model.
 */
export function instantSteps(
  request: string,
  platform: LivePlatform = "win32",
): LiveStep[] | undefined {
  const parts = request.split(NEXT).filter((part) => part.trim());
  if (!parts.length || parts.length > 3) return;
  const steps: LiveStep[] = [];
  for (const part of parts) {
    const next = single(part, platform);
    if (!next) return;
    steps.push(...(platform === "darwin" ? next.map(macStep) : next));
  }
  return steps.length <= 8 ? steps : undefined;
}

const LINK = /(?:\s+(?:rồi thì|rồi|xong|sau đó|and then|then)|,)\s+(?=\S)/giu;

/** What is complete of a sentence still being spoken: all before its last "rồi" or comma. */
export function spokenParts(words: string): string | undefined {
  const link = [...words.matchAll(LINK)].at(-1);
  return link?.index ? words.slice(0, link.index) : undefined;
}

const KNOWN_NAMES = [...Object.keys(SITES), ...Object.keys(APPS), ...Object.keys(PLACES)];

/** Whether a request can well go on: "mở Google" before "Maps", or the words to type or find. */
export function namesMore(words: string): boolean {
  const plain = plainWords(words);
  if (TYPE.test(words.trim()) || SEARCH_FOR.test(plain) || SEARCH_ON.test(plain)) return true;
  if (PLAY.test(plain)) return true;
  const name = plain.match(OPEN)?.[1]?.replace(PAGE_WORD, "").replace(APP_WORD, "");
  return !!name && KNOWN_NAMES.some((known) => known.startsWith(`${name} `));
}
