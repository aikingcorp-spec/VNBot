//! Build-time renderer for the handbook interface. Std only, so plain rustc builds it.
//! Usage: help-ui <content.html> <assets dir> <out dir>
//! Writes <out>/inline.html (self-contained), <out>/index.html and <out>/{img,font}/.

use std::{collections::HashMap, env, fs, path::Path};

mod shell;
use shell::SHELL;
const BASE_CSS: &str = include_str!("base.css");
const COVER_CSS: &str = include_str!("cover.css");
const UI_JS: &str = include_str!("ui.mjs");
const B64: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

fn find(s: &str, needle: &str, from: usize) -> usize {
    from + s[from..].find(needle).unwrap_or_else(|| panic!("marker not found: {needle}"))
}

fn swap(s: &mut String, start: &str, end: &str, keep_end: bool, with: &str) {
    let a = find(s, start, 0);
    let b = find(s, end, a) + if keep_end { 0 } else { end.len() };
    s.replace_range(a..b, with);
}

fn insert_after(s: &mut String, marker: &str, from: usize, text: &str) {
    let at = find(s, marker, from) + marker.len();
    s.insert_str(at, text);
}

fn encode(data: &[u8]) -> String {
    let mut out = String::with_capacity(data.len() / 3 * 4 + 4);
    for chunk in data.chunks(3) {
        let n = chunk.iter().enumerate().fold(0u32, |n, (i, b)| n | (*b as u32) << (16 - 8 * i));
        for i in 0..4 {
            out.push(if i <= chunk.len() { B64[(n >> (18 - 6 * i)) as usize & 63] as char } else { '=' });
        }
    }
    out
}

fn decode(text: &str) -> Vec<u8> {
    let (mut n, mut bits, mut out) = (0u32, 0, Vec::with_capacity(text.len() / 4 * 3));
    for c in text.bytes().filter(|c| *c != b'=') {
        let v = B64.iter().position(|b| *b == c).expect("invalid base64") as u32;
        n = (n << 6 | v) & 0xFF_FFFF;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push((n >> bits) as u8);
        }
    }
    out
}

fn webp_size(d: &[u8]) -> (u32, u32) {
    let le = |a: usize, n: usize| (0..n).fold(0u32, |v, i| v | (d[a + i] as u32) << (8 * i));
    match &d[12..16] {
        b"VP8X" => (le(24, 3) + 1, le(27, 3) + 1),
        b"VP8L" => ((le(21, 4) & 0x3FFF) + 1, (le(21, 4) >> 14 & 0x3FFF) + 1),
        b"VP8 " => (le(26, 2) & 0x3FFF, le(28, 2) & 0x3FFF),
        other => panic!("unknown webp chunk {other:?}"),
    }
}

/// Moves every data: URI into its own file; returns the page and each image's size by URL.
fn externalize(page: &str, out: &Path) -> (String, HashMap<String, (u32, u32)>) {
    let kinds = [("data:image/webp;base64,", "img", "webp"), ("data:font/woff2;base64,", "font", "woff2")];
    let (mut result, mut sizes, mut rest) = (String::new(), HashMap::new(), page);
    loop {
        let next = kinds.iter().filter_map(|k| rest.find(k.0).map(|at| (at, k))).min_by_key(|(at, _)| *at);
        let Some((at, (prefix, dir, ext))) = next else { break };
        let body = &rest[at + prefix.len()..];
        let len = body.find(|c: char| !(c.is_ascii_alphanumeric() || "+/=".contains(c))).unwrap_or(body.len());
        let bytes = decode(&body[..len]);
        // FNV-1a: a stable name per content, so the files can be cached for a year.
        let hash = bytes.iter().fold(0xcbf29ce484222325u64, |h, b| (h ^ *b as u64).wrapping_mul(0x100000001b3));
        let url = format!("/help/{dir}/{hash:016x}.{ext}");
        fs::create_dir_all(out.join(dir)).unwrap();
        fs::write(out.join(dir).join(format!("{hash:016x}.{ext}")), &bytes).unwrap();
        if *ext == "webp" {
            sizes.insert(url.clone(), webp_size(&bytes));
        }
        result.push_str(&rest[..at]);
        result.push_str(&url);
        rest = &body[len..];
    }
    result.push_str(rest);
    (result, sizes)
}

fn attr<'a>(tag: &'a str, name: &str) -> Option<&'a str> {
    let at = tag.find(&format!(" {name}=\""))? + name.len() + 3;
    tag[at..].split('"').next()
}

/// Chapter pictures load on demand and reserve their space, so anchor links land correctly.
fn lazy_images(page: &str, sizes: &HashMap<String, (u32, u32)>) -> String {
    let start = find(page, "<main>", 0);
    let end = find(page, "</main>", start);
    let (mut out, mut rest) = (page[..start].to_string(), &page[start..end]);
    while let Some(at) = rest.find("<img ") {
        let mut quoted = false;
        let close = rest[at..]
            .char_indices()
            .find(|(_, c)| {
                quoted ^= *c == '"';
                *c == '>' && !quoted
            })
            .map(|(i, _)| at + i)
            .expect("unclosed img");
        let tag = &rest[at..close];
        out.push_str(&rest[..close]);
        // `data-ui` marks the renderer's own pictures, which the stylesheet sizes.
        if attr(tag, "data-ui").is_none() {
            if attr(tag, "loading").is_none() {
                out.push_str(" loading=\"lazy\" decoding=\"async\"");
            }
            let declared = || Some((attr(tag, "width")?.parse().ok()?, attr(tag, "height")?.parse().ok()?));
            if let Some((w, h)) = attr(tag, "src").and_then(|src| sizes.get(src).copied()).or_else(declared) {
                if attr(tag, "width").is_none() && attr(tag, "height").is_none() {
                    out.push_str(&format!(" width=\"{w}\" height=\"{h}\""));
                }
                // The stylesheet says width:auto, so an unloaded picture would otherwise take no space.
                if attr(tag, "style").is_none() {
                    out.push_str(&format!(" style=\"width:{w}px;aspect-ratio:{w}/{h}\""));
                }
            }
        }
        rest = &rest[close..];
    }
    out.push_str(rest);
    out.push_str(&page[end..]);
    out
}

fn main() {
    let args: Vec<String> = env::args().collect();
    let [_, content, assets, out] = args.as_slice() else { panic!("usage: help-ui <content> <assets> <out>") };
    let mut page = fs::read_to_string(content).expect("content");
    let asset = |name: &str| format!("data:image/webp;base64,{}", encode(&fs::read(Path::new(assets).join(name)).expect(name)));
    let mascot = asset("non-380.webp");

    let brand = find(&page, "<a class=\"brand\"", 0);
    let icon_at = find(&page, "src=\"", brand) + 5;
    let icon = page[icon_at..find(&page, "\"", icon_at)].to_string();

    let fonts: String = page
        .match_indices("@font-face{")
        .map(|(a, _)| &page[a..find(&page, "}", a) + 1])
        .collect::<Vec<_>>()
        .join("\n");
    let style = format!("<style>{fonts}\n{BASE_CSS}{COVER_CSS}</style>");
    swap(&mut page, "<style>", "</style>", false, &style);

    let shell = SHELL
        .replace("{{ICON}}", &icon)
        .replace("{{TEA960}}", &asset("tea-960.webp"))
        .replace("{{TEA640}}", &asset("tea-640.webp"))
        .replace("{{MASCOT}}", &mascot);
    swap(&mut page, "<header class=\"top\">", "<div class=\"wrap\">", true, &shell);

    insert_after(&mut page, "<main>", 0, "\n<div class=\"levels\" role=\"group\" aria-label=\"Lọc theo cấp độ\"><span>Lọc chương</span><button class=\"lvbtn\" data-lv=\"all\" aria-pressed=\"true\" type=\"button\">Tất cả</button><button class=\"lvbtn\" data-lv=\"basic\" aria-pressed=\"false\" type=\"button\">Cơ bản</button><button class=\"lvbtn\" data-lv=\"mid\" aria-pressed=\"false\" type=\"button\">Dùng hằng ngày</button><button class=\"lvbtn\" data-lv=\"adv\" aria-pressed=\"false\" type=\"button\">Nâng cao</button></div>");
    insert_after(&mut page, "aria-label=\"Mục lục\">", 0, "\n<div class=\"toc-quick\"><a href=\"#cai-dat\">Cài đặt</a><a href=\"#tinh-nang\">Tính năng</a><a href=\"#co-gi-moi\">Có gì mới</a><a href=\"/help/khi-gap-loi/\">Khi gặp lỗi</a><a href=\"/help/ky-thuat/\">Sổ tay kỹ thuật</a><a href=\"/game/\">Chơi game</a></div>");

    let features = find(&page, "id=\"tinh-nang\"", 0);
    let entry = format!("\n<div class=\"game-entry\"><img src=\"{mascot}\" alt=\"\" width=\"380\" height=\"294\" loading=\"lazy\" data-ui=\"game\"><p><b>Sếp về sớm</b>Tập giao việc cho đội bot ngay trong game, trước khi làm việc thật.</p><a href=\"https://vnbot.run/game/\">Chơi thử</a></div>");
    insert_after(&mut page, "</div></div>", features, &entry);

    let totop = format!("<button class=\"totop\" id=\"totop\" type=\"button\" aria-label=\"Lên đầu trang\"><svg viewBox=\"0 0 56 56\" aria-hidden=\"true\"><circle id=\"ring\" cx=\"28\" cy=\"28\" r=\"26\"></circle></svg><img src=\"{}\" alt=\"\" width=\"40\" height=\"40\" loading=\"lazy\"></button>", asset("non-top.webp"));
    swap(&mut page, "<button class=\"totop\"", "</button>", false, &totop);

    let at = page.rfind("</body>").expect("body");
    page.insert_str(at, &format!("<script>{UI_JS}</script>\n"));

    let out = Path::new(out);
    fs::create_dir_all(out).unwrap();
    fs::write(out.join("inline.html"), &page).unwrap();
    let (web, sizes) = externalize(&page, out);
    let mut web = lazy_images(&web, &sizes);
    let preload: String = fonts
        .split("@font-face")
        .filter(|f| f.contains("font-weight:400") || f.contains("font-weight:700"))
        .map(|f| {
            let (small, _) = externalize(f, out);
            let a = find(&small, "url(", 0) + 4;
            format!("<link rel=\"preload\" as=\"font\" type=\"font/woff2\" crossorigin href=\"{}\">\n", &small[a..find(&small, ")", a)])
        })
        .collect();
    let head = find(&web, "<style>", 0);
    web.insert_str(head, &preload);
    fs::write(out.join("index.html"), web).unwrap();
}
