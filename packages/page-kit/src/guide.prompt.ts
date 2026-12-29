import { PAGE_ICON_GROUPS } from "./icon-names.js";

const ICON_LIST = Object.entries(PAGE_ICON_GROUPS)
  .map(([topic, names]) => `${topic}: ${names.join(", ")}`)
  .join("; ");

/** Returned by save_page {"help": true}, so ordinary turns do not pay for it. */
export const PAGE_KIT_GUIDE = `# Pages

A page is JSX source whose default export is a React component. It renders inside an isolated viewer in the reader's light or dark theme and prints cleanly.

## Runtime & Safety Rules
- Already in scope: React, Fragment, useState, useMemo, useEffect, useRef, useCallback, useReducer, all kit components and helpers. Imports are optional; only \`"react"\` and \`"rakazo/page"\` are allowed. No require, network requests or CSS files.
- Exactly one \`export default\`. Helper components and data objects in the same file are fine.
- Do not name your own component after a kit component (Page, Status, Table, Rows...); use names like OrderStatus or SalesPage.
- Keep data in one object at the top. Write plain characters, never HTML escapes (\`<800ms\`, not \`&lt;800ms\`).
- Plain HTML and SVG elements with \`style={{...}}\` are allowed for custom layouts, banners and charts. \`script\`, \`style\`, \`iframe\`, \`object\`, \`embed\` and \`foreignObject\` are blocked. Event handlers must be functions.
- Never put secrets in a page. Pictures go through kit components as \`"image:<name>"\` (from \`save_page images\`) or \`data:\` URIs.
- Save with \`save_page {title, source}\`. Update with \`pageId\` + \`edits [{find, replace}]\` (or full \`source\`). Refresh only \`page-sources\` snapshots with \`pageId\` + \`data\`. Pass only \`pageId\` to read.

## Design Freedom
Build lively, clear dashboards that feel made for the user's shop — not plain text walls:
- **Colour & gradients are welcome:** use your own colours, soft gradients, tinted hero cards, accent borders and coloured badges. Check \`useTheme().kind\` (\`"light"\` | \`"dark"\`) so both themes stay crisp with strong text contrast (avoid dark text on dark surfaces or bright white blocks in dark mode).
- **Multi-column layouts:** use \`width="wide"\` (or \`"full"\`) with \`Grid columns={2..4}\` and \`Section span={2}\` for asymmetric dashboards. Keep mobile clean: at 390 px, grids and spans stack automatically; avoid rigid \`width\` pixels wider than the viewport and put wide tables inside \`Table\`.
- **Visual hierarchy:** lead with a hero summary or \`Metrics variant="card"\` (big numbers, \`delta\`, \`trend\` sparkline, \`color\`), followed by charts (\`Columns\`, \`LineChart\`, \`Pie\`, \`Bars\`), \`Progress\` bars and a searchable/sortable \`Table\` with \`stickyHeader\`.
- **Vietnamese first:** write natural, concise Vietnamese without jargon. Format money consistently (\`28.450.000₫\`, \`12,4 triệu\`) and pass \`lang="vi"\` on \`Page\` so built-in buttons, empty states and sorting match Vietnamese numbers.
- **No dead UI:** show \`EmptyState\` when a filter matches nothing, and handle missing values safely. Never use empty placeholder sections.
- **Charts & icons:** give every chart a heading and unit. \`LineChart\` starts at 0 unless \`floor\` is set. Unknown icon names fall back to a neutral icon and warn with close matches.

## Components
Text props and list items accept **bold**, *italic* or _italic_, \`code\` and bare https:// or www. links. Tones: \`"success" | "warning" | "danger" | "accent" | "info" | "neutral"\`. Colour props accept hex, rgb, hsl, oklch or CSS variables.

### Structure & Layout
- Page {title, summary?, width?: "column" | "wide" | "full", lang?, palette?: [colour], sources?: [url]}: root wrapper. \`PageHero\` first renders above the title.
- PageHero {eyebrow?, eyebrowMark?}: art/banner above the title. PageMeta: byline/date. Footnote: trailing note.
- Section {heading?, subtitle?, icon?, id?, caption?, actions?, span?: 1..4, collapsible?, defaultOpen?}: block or card (inside \`Grid\`). \`span\` spans columns on desktop and stacks on phones. \`actions\` sits on the heading line.
- Grid {columns: 1..4}: responsive grid that stacks on phones.
- TableOfContents {items: [{label, id, depth?}], title?}: anchor links for long pages.
- Divider: hairline separator. Floating {edge?: "bottom" | "top", align?: "start" | "center" | "end", bar?}: sticky controls. BackToTop {label?}.

### Text & Lists
- Text: paragraph. Callout {lead?, tone?, icon?}: tinted note. Quote {cite?}.
- BulletList {items, marker?: "pro" | "con"}, NumberedList {items}, ProsCons {pros, cons, prosHeading?, consHeading?}.
- LinkCards {links: [{title, href, site?, date?, icon?}], numbered?}.
- Legend {names: [string], comparison?: [index], dots?}.

### Icons
- Icon {name, label?, size?}: outline icon; unknown names fall back to a neutral circle. \`icon\` also works on \`Section\`, \`Metrics\`, \`Steps\`, \`Rows\`, \`Properties\`, \`Callout\`, \`LinkCards\` and \`EmptyState\`.
Names: ${ICON_LIST}.

### Math
- Equation {label?}, Frac {num, den}, Pow {base, exp}, Sqrt, Sum {from?, to?, sign?}, Paren {open?, close?}.

### Dashboard Data
- Metrics {metrics: [{value, label, detail?, tone?, color?, delta?, better?: "up" | "down", trend?: number[], icon?}], variant?: "plain" | "card"}: up to 4 per row. \`variant="card"\` draws bold stat tiles with optional \`color\` accent.
- Sparkline {values: number[], tone?, color?, area?, height?, width?, label?}: standalone mini trend chart.
- Progress {value, max?: 100, label?, detail?, tone?, color?, size?: "sm" | "md", showValue?}: horizontal progress bar.
- EmptyState {title?, detail?, icon?, action?}: calm empty view for filtered lists or missing data.
- Status {tone?, color?, dot?: boolean}: tinted pill or coloured badge (\`dot={false}\` for clean tag style).
- Properties {items: [{label, value, icon?}]}.
- Rows {rows: [{title, lead?, detail?, meta?, status?: {label, tone}, icon?}]}.
- Steps {steps: [{title, detail?, icon?}]}. Checklist {items: [{text, done, meta?, id?}], saveAs?}.
- Table {columns: string[], rows: cell[][], align?, emphasis?, sortable?, stickyHeader?, onOpen?: (rowIndex) => void, openColumn?}: cell is string, number, \`{text, tone?, sort?, search?}\` or \`Status\`. VND (\`450.000₫\`) aligns and sorts numerically under \`lang="vi"\`. >15 rows auto-filter; \`stickyHeader\` keeps the header pinned even on shorter tables.

### Charts
- Plot {spec, data?}: reuse a \`render_plot\` JSON spec.
- LineChart {points: [{label, value}], floor?, ceiling?, unit?, format?, labels?, lines?: [{label, values}], secondary?: {label, values}, annotations?: [{at, label}], legend?}.
- Bars {bars: [{label, value, display?}], emphasis?: index | "none"}: horizontal bars.
- Columns {points: [{label, value, display?}], emphasis?}: vertical columns (values >= 0).
- ColumnSeries {labels, series: [{name, values, comparison?}], stacked?, unit?, format?, ceiling?, reference?: {value, label}, legend?}.
- StackedBars {series, bars: [{label, values, display?}]}.
- Pie {parts: [{label, value, display?}], total?: true | text, label?}: donut chart with shares.
- Scatter {points: [{x, y, size?, label?, series?}], x?, y?, size?, trend?, legend?}.
- Heatmap {rows, columns, values, max?}. CalendarHeatmap {days: [{date, value}], from?, to?, max?, note?}.
- Venn {sets: [{label, count?, items?}], overlap?}. Matrix2x2 {axes, quadrants, points}.
- SourceStamp {source}: freshness/refresh control for \`useSource\`.
- Diagram {nodes: [{id, label, detail?, kind?, series?}], edges: [{from, to, label?, dashed?}], direction?: "vertical" | "horizontal"}.

### Controls
- Segmented {options: (string | {value, label, count?})[], value, onChange}.
- Button {label, onClick, variant?: "quiet" | "primary", disabled?}.
- Select {label?, options: [{value, label}], value, onChange, placeholder?, disabled?}.
- Input {label?, value, onChange, placeholder?, type?, min?, onSubmit?}.
- TextArea {label?, value, onChange, placeholder?}. Toggle {label, value, onChange, disabled?}. Checkbox {label, value}.
- Dialog {open, title, onClose}.
- LinkButton {label, href, variant?}, TextLink {href, children}.
- CopyButton {label, text?, copiedLabel?} (or \`copyText(text)\` helper).
- RunRoutineButton {label, routineId}. ReplyButton {label, reply?}.

### Media, Calendar & Cards
- Image {src, alt, caption?, fit?, width?, height?, ratio?}. Gallery {photos: [{src, alt}], height?}. PhotoStrip {items, tileWidth?, imageHeight?}. Video {src, alt, poster?, caption?, autoplay?, loop?, controls?, ratio?}. Audio {src, alt, caption?, loop?}.
- MonthView {month, events, today?}. WeekView {week, start?, end?, events, today?, now?}. DayView {start?, end?, events, mark?}.
- ProductCard {title, href?, image?, price?, note?, badge?, store?, rating?, reviews?, compact?}, CardGrid {label?}, CardCarousel {label?}, ProductRows {items}, RatingSummary {rating, reviews?}, WatchCard {title, detail?, label?, reply}.
- Avatar {name, size?, neutral?}, AvatarStack {people, max?, label?}.

### Helpers
- useTheme(): \`{kind, bg, text, fill, border, font, weight, radius, motion, dataviz}\` — always reacts to light/dark mode.
- computeDAGLayout(nodes, edges, {direction?}): layout helper for custom diagrams.
- usePageState(key, initial): persists choices/notes per reader (up to 64 KB).
- askBot(text): asks the page's bot (rejects where there is no chat — catch it).
- notify(title, body?): notification in installed app mode.
- copyText(text): copies to clipboard safely inside the viewer.
- WidgetPreview {source}: previews a Home Screen widget declared in \`page-sources\`.
- useSource(id, {refreshSeconds?}): reads a \`/* page-sources { ... } */\` snapshot or live read-only tool source; returns \`{value, asOf, fresh, updating, error?, status, refresh()}\`.

## Examples

### Example: Shop sales today
\`\`\`jsx
const SALES = {
  today: { rev: "28.450.000₫", short: "28,45tr", actual: 28450000, goal: 35000000, orders: "86", aov: "330.800₫", news: "19", trend: [1.8, 2.6, 3.1, 2.9, 4.2, 5.1, 4.4], hours: [{ label: "8h", value: 1800, display: "1,8tr" }, { label: "10h", value: 3600, display: "3,6tr" }, { label: "12h", value: 5400, display: "5,4tr" }, { label: "14h", value: 3100, display: "3,1tr" }, { label: "16h", value: 4900, display: "4,9tr" }, { label: "18h", value: 6200, display: "6,2tr" }, { label: "20h", value: 3450, display: "3,45tr" }] },
  week: { rev: "164.200.000₫", short: "164,2tr", actual: 164200000, goal: 180000000, orders: "492", aov: "333.700₫", news: "94", trend: [19, 21, 18, 25, 24, 29, 28], hours: [{ label: "T2", value: 19000, display: "19tr" }, { label: "T3", value: 21000, display: "21tr" }, { label: "T4", value: 18000, display: "18tr" }, { label: "T5", value: 25000, display: "25tr" }, { label: "T6", value: 24000, display: "24tr" }, { label: "T7", value: 29000, display: "29tr" }, { label: "CN", value: 28200, display: "28,2tr" }] },
};
const PAYMENTS = [{ label: "Chuyển khoản", value: 48, display: "13,6tr" }, { label: "Tiền mặt", value: 28, display: "8tr" }, { label: "Ví", value: 16, display: "4,6tr" }, { label: "COD", value: 8, display: "2,25tr" }];
const TOP = [{ label: "Cà phê muối", value: 6800, display: "6,8tr" }, { label: "Trà đào cam sả", value: 5200, display: "5,2tr" }, { label: "Tiramisu", value: 3900, display: "3,9tr" }, { label: "Matcha latte", value: 3150, display: "3,15tr" }, { label: "Bạc xỉu", value: 2600, display: "2,6tr" }];
const RECENT = [["#DH1086", "Minh Anh", "245.000₫", "Đã giao"], ["#DH1085", "Quốc Bảo", "520.000₫", "Đang giao"], ["#DH1084", "Thu Hà", "165.000₫", "Đang làm"], ["#DH1083", "Gia Huy", "410.000₫", "Chờ duyệt"]];
const TONE = { "Đã giao": "success", "Đang giao": "info", "Đang làm": "warning", "Chờ duyệt": "neutral" };

function SalesTodayPage() {
  const dark = useTheme().kind === "dark";
  const [period, setPeriod] = useState("today");
  const d = SALES[period];
  const pct = Math.round((d.actual / d.goal) * 100);
  const heroBg = dark ? "linear-gradient(135deg,#134e4a,#1e3a5f)" : "linear-gradient(135deg,#0f766e,#0284c7)";
  return (
    <Page title="Doanh thu cửa hàng" width="wide" lang="vi" palette={["#0d9488", "#0284c7", "#f59e0b", "#8b5cf6"]}>
      <div style={{ background: heroBg, color: "#fff", borderRadius: 18, padding: "20px 22px", display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 14 }}>
        <div style={{ minWidth: 180 }}>
          <div style={{ fontSize: 13, opacity: 0.9 }}>{period === "today" ? "Tổng doanh thu hôm nay" : "Tổng doanh thu 7 ngày"}</div>
          <div style={{ fontSize: 32, fontWeight: 700, letterSpacing: "-0.02em", fontVariantNumeric: "tabular-nums" }}>{d.rev}</div>
          <div style={{ fontSize: 13, opacity: 0.9 }}>Đạt {pct}% mục tiêu · {d.orders} đơn</div>
        </div>
        <div style={{ display: "flex", gap: 8 }}>
          {[["today", "Hôm nay"], ["week", "7 ngày"]].map(([id, label]) => (
            <button key={id} type="button" onClick={() => setPeriod(id)} style={{ padding: "8px 14px", borderRadius: 10, border: "1px solid rgba(255,255,255,.35)", background: period === id ? "#fff" : "rgba(255,255,255,.14)", color: period === id ? "#0f766e" : "#fff", fontWeight: 600, fontSize: 13, cursor: "pointer" }}>{label}</button>
          ))}
        </div>
      </div>
      <Metrics variant="card" metrics={[
        { value: d.short, label: "Doanh thu", delta: "+18%", icon: "banknote", color: dark ? "#2dd4bf" : "#0f766e", trend: d.trend },
        { value: d.orders, label: "Đơn hàng", delta: "+11%", icon: "shopping-bag", color: dark ? "#60a5fa" : "#2563eb", trend: [10, 14, 12, 18, 17, 22] },
        { value: d.aov, label: "TB/đơn", delta: "+6%", icon: "receipt", color: dark ? "#fbbf24" : "#b45309", trend: [290, 305, 312, 320, 328] },
        { value: d.news, label: "Khách mới", delta: "+24%", icon: "user-plus", color: dark ? "#c084fc" : "#7c3aed", trend: [2, 3, 2, 4, 5, 6] },
      ]} />
      <Grid columns={3}>
        <Section span={2} icon="chart-column" heading={period === "today" ? "Doanh thu theo giờ" : "Doanh thu theo ngày"} subtitle="Đơn vị: nghìn đồng (VNĐ)">
          <Columns points={d.hours} />
        </Section>
        <Section icon="target" heading="Mục tiêu & Thanh toán">
          <Progress value={d.actual} max={d.goal} label="Mục tiêu doanh thu" showValue color={dark ? "#2dd4bf" : "#0d9488"} />
          <Progress value={84} max={100} label="Giao đúng hẹn" showValue tone="success" size="sm" />
          <Divider />
          <Pie parts={PAYMENTS} total={d.short} label="Tổng" />
        </Section>
      </Grid>
      <Grid columns={2}>
        <Section icon="coffee" heading="Món bán chạy"><Bars bars={TOP} /></Section>
        <Section icon="clock" heading="Đơn mới nhất">
          <Table columns={["Mã", "Khách", "Thành tiền", "Trạng thái"]} stickyHeader sortable rows={RECENT.map(([id, name, total, st]) => [id, name, total, <Status tone={TONE[st]}>{st}</Status>])} />
        </Section>
      </Grid>
    </Page>
  );
}
export default SalesTodayPage;
\`\`\`

### Example: Order board
\`\`\`jsx
const ORDERS = [
  { id: "DH201", customer: "Trần Thị Lan", items: "2 Cà phê sữa, 1 Bánh mì", total: "125.000₫", status: "new", pct: 20, time: "5p trước", note: "Ít đá" },
  { id: "DH202", customer: "Ngô Đức Anh", items: "4 Trà sữa ô long", total: "196.000₫", status: "prep", pct: 50, time: "12p trước", note: "Tầng 4" },
  { id: "DH203", customer: "Phạm Mỹ Linh", items: "1 Combo sáng, 2 Croissant", total: "215.000₫", status: "ship", pct: 80, time: "18p trước", note: "Gọi trước" },
  { id: "DH204", customer: "Đỗ Hoàng Nam", items: "3 Matcha latte", total: "165.000₫", status: "done", pct: 100, time: "32p trước", note: "Đã CK" },
  { id: "DH205", customer: "Bùi Thanh Thảo", items: "2 Trà đào, 1 Tiramisu", total: "155.000₫", status: "new", pct: 20, time: "2p trước", note: "Tại quầy" },
  { id: "DH206", customer: "Hoàng Minh Tuấn", items: "1 Bạc xỉu lớn", total: "49.000₫", status: "ship", pct: 85, time: "21p trước", note: "" },
];
const ST = {
  new: { label: "Chờ xác nhận", light: "#4f46e5", dark: "#818cf8" },
  prep: { label: "Đang làm", light: "#b45309", dark: "#fbbf24" },
  ship: { label: "Đang giao", light: "#0369a1", dark: "#38bdf8" },
  done: { label: "Hoàn tất", light: "#047857", dark: "#34d399" },
  cancel: { label: "Đã hủy", light: "#b91c1c", dark: "#f87171" },
};

function OrderBoardPage() {
  const dark = useTheme().kind === "dark";
  const [filter, setFilter] = useState("all");
  const [q, setQ] = useState("");
  const col = (k) => (dark ? ST[k].dark : ST[k].light);
  const cnt = (k) => ORDERS.filter((o) => o.status === k).length;
  const shown = ORDERS.filter((o) => (filter === "all" || o.status === filter) && (!q.trim() || (o.id + o.customer + o.items).toLowerCase().includes(q.trim().toLowerCase())));
  return (
    <Page title="Bảng đơn hàng" summary="Xử lý đơn ca chiều" width="wide" lang="vi">
      <Metrics variant="card" metrics={[
        { value: String(cnt("new")), label: "Chờ xác nhận", icon: "bell", color: col("new") },
        { value: String(cnt("prep")), label: "Đang làm", icon: "clock", color: col("prep") },
        { value: String(cnt("ship")), label: "Đang giao", icon: "truck", color: col("ship") },
        { value: String(cnt("done")), label: "Hoàn tất", icon: "circle-check", color: col("done") },
      ]} />
      <Section heading="Danh sách đơn" actions={<Input placeholder="Tìm mã đơn, khách..." value={q} onChange={setQ} type="search" />}>
        <Segmented value={filter} onChange={setFilter} options={[{ value: "all", label: "Tất cả", count: ORDERS.length }, ...Object.entries(ST).map(([k, v]) => ({ value: k, label: v.label, count: cnt(k) }))]} />
        {shown.length === 0 ? (
          <EmptyState icon="package" title="Chưa có đơn hàng phù hợp" detail="Thử đổi bộ lọc hoặc xóa từ khóa tìm kiếm." action={<Button label="Xem tất cả đơn" onClick={() => { setFilter("all"); setQ(""); }} />} />
        ) : (
          <Grid columns={3}>
            {shown.map((o) => {
              const c = col(o.status);
              return (
                <div key={o.id} style={{ border: "1px solid var(--rk-line)", boxShadow: "inset 0 3px 0 " + c, overflow: "hidden", borderRadius: 14, padding: 14, display: "flex", flexDirection: "column", gap: 8, background: dark ? "rgba(255,255,255,.03)" : "#fff" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                    <strong>#{o.id}</strong>
                    <Status color={c} dot={false}>{ST[o.status].label}</Status>
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <Avatar name={o.customer} size={28} />
                    <div><div style={{ fontWeight: 600, fontSize: 14 }}>{o.customer}</div><div style={{ fontSize: 12, color: "var(--rk-secondary)" }}>{o.time}</div></div>
                  </div>
                  <div style={{ fontSize: 13, color: "var(--rk-secondary)" }}>{o.items}</div>
                  {o.note ? <div style={{ fontSize: 12, color: c }}>Ghi chú: {o.note}</div> : null}
                  <div style={{ marginTop: "auto", display: "flex", flexDirection: "column", gap: 8, paddingTop: 2 }}>
                    <Progress value={o.pct} size="sm" color={c} />
                    <div style={{ display: "flex", justifyContent: "space-between", fontWeight: 600, fontSize: 15 }}><span>Tổng cộng</span><span style={{ fontVariantNumeric: "tabular-nums" }}>{o.total}</span></div>
                  </div>
                </div>
              );
            })}
          </Grid>
        )}
      </Section>
    </Page>
  );
}
export default OrderBoardPage;
\`\`\`

### Example: Customer list
\`\`\`jsx
const CUSTOMERS = [
  { name: "Nguyễn Thị Hồng", phone: "0903 112 458", tier: "VIP", orders: 28, spent: "6.420.000₫", pts: 92, trend: [320, 410, 560, 490, 680, 740], area: "Quận 1" },
  { name: "Trần Văn Minh", phone: "0912 448 902", tier: "VIP", orders: 21, spent: "4.890.000₫", pts: 78, trend: [250, 300, 290, 420, 450, 510], area: "Quận 3" },
  { name: "Lê Bảo Trâm", phone: "0987 654 321", tier: "Thường", orders: 11, spent: "2.150.000₫", pts: 48, trend: [180, 210, 190, 230, 200, 260], area: "Bình Thạnh" },
  { name: "Phạm Anh Khoa", phone: "0934 781 209", tier: "Thường", orders: 8, spent: "1.480.000₫", pts: 36, trend: [140, 190, 160, 210, 180, 220], area: "Phú Nhuận" },
  { name: "Vũ Khánh Chi", phone: "0978 335 114", tier: "Mới", orders: 2, spent: "340.000₫", pts: 14, trend: [120, 220], area: "Quận 7" },
  { name: "Đặng Quốc Toàn", phone: "0909 776 543", tier: "Mới", orders: 1, spent: "185.000₫", pts: 8, trend: [185, 185], area: "Thủ Đức" },
];
const TIER = { VIP: ["#7c3aed", "#c084fc"], "Thường": ["#0369a1", "#38bdf8"], "Mới": ["#047857", "#34d399"] };

function CustomerListPage() {
  const dark = useTheme().kind === "dark";
  const [tier, setTier] = useState("all");
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(null);
  const tc = (t) => TIER[t][dark ? 1 : 0];
  const shown = CUSTOMERS.filter((c) => (tier === "all" || c.tier === tier) && (!q.trim() || (c.name + c.phone + c.area).toLowerCase().includes(q.trim().toLowerCase())));
  return (
    <Page title="Danh sách khách hàng" summary="Hạng thành viên và xu hướng chi tiêu" width="wide" lang="vi" palette={["#7c3aed", "#0284c7", "#059669"]}>
      <Metrics variant="card" metrics={[
        { value: "6", label: "Tổng khách", icon: "users", color: dark ? "#60a5fa" : "#2563eb" },
        { value: "2", label: "Khách VIP", detail: "73% doanh thu", icon: "star", color: tc("VIP") },
        { value: "71", label: "Lượt mua", delta: "+14%", icon: "shopping-cart", color: tc("Mới") },
        { value: "15,47tr", label: "Tổng chi", icon: "wallet", color: dark ? "#fbbf24" : "#b45309" },
      ]} />
      <Grid columns={3}>
        <Section span={2} icon="users" heading="Khách hàng" subtitle="Bấm từng dòng để xem chi tiết" actions={<Input type="search" placeholder="Tìm tên, SĐT..." value={q} onChange={setQ} />}>
          <Segmented value={tier} onChange={setTier} options={[{ value: "all", label: "Tất cả", count: CUSTOMERS.length }, ...Object.keys(TIER).map((t) => ({ value: t, label: t, count: CUSTOMERS.filter((c) => c.tier === t).length }))]} />
          {shown.length === 0 ? (
            <EmptyState icon="search" title="Không tìm thấy khách hàng" detail="Thử đổi từ khóa hoặc hạng thành viên." />
          ) : (
            <Table columns={["Khách hàng", "Hạng", "Đơn", "Chi tiêu", "Xu hướng"]} sortable stickyHeader onOpen={(i) => setSel(shown[i])} rows={shown.map((c) => [
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}><Avatar name={c.name} size={26} /><div><div style={{ fontWeight: 500 }}>{c.name}</div><div style={{ fontSize: 12, color: "var(--rk-secondary)" }}>{c.area}</div></div></div>,
              <Status color={tc(c.tier)} dot={false}>{c.tier}</Status>,
              c.orders,
              c.spent,
              <Sparkline values={c.trend} color={tc(c.tier)} area width={72} height={22} />,
            ])} />
          )}
        </Section>
        <Section icon="chart-pie" heading="Cơ cấu hạng">
          <Pie total={CUSTOMERS.length} label="Khách" parts={Object.keys(TIER).map((t) => ({ label: t, value: CUSTOMERS.filter((c) => c.tier === t).length }))} />
          <Divider />
          <Bars bars={CUSTOMERS.slice(0, 3).map((c) => ({ label: c.name.split(" ").slice(-2).join(" "), value: c.orders, display: c.spent }))} />
        </Section>
      </Grid>
      <Dialog open={sel !== null} title={sel ? sel.name : ""} onClose={() => setSel(null)}>
        {sel ? (
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <Properties items={[{ label: "SĐT", value: sel.phone, icon: "phone" }, { label: "Khu vực", value: sel.area, icon: "map-pin" }, { label: "Hạng", value: <Status color={tc(sel.tier)}>{sel.tier}</Status>, icon: "star" }, { label: "Chi tiêu", value: sel.spent, icon: "wallet" }]} />
            <Progress value={sel.pts} label="Điểm tích lũy" showValue color={tc(sel.tier)} />
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <CopyButton label="Sao chép SĐT" text={sel.phone} copiedLabel="Đã sao chép" />
              <ReplyButton label="Soạn tin cảm ơn" reply={"Soạn tin cảm ơn khách " + sel.name} />
            </div>
          </div>
        ) : null}
      </Dialog>
    </Page>
  );
}
export default CustomerListPage;
\`\`\`
`;

/** Added to the kit guide where the Space has lists. */
export const PAGE_LISTS_GUIDE = `## Lists: pages people work in
Connect a page to lists for a tracker, CRM, inventory or planner people update directly. Create lists with \`save_collection\` (or reuse via \`list_collections\`), then declare them in the opening comment:
\`/* page-sources {"deals": {"collection": "<collection id>", "allow": ["create", "update", "delete"]}} */\`
- \`allow\` controls what readers can do from the page; omit for read-only. \`fields\` limits visible fields. Max 8 lists.
- \`useCollection("deals")\` returns \`{name, fields, records, status, canCreate, canUpdate, canDelete, text(record, fieldId), title(record), create(values), update(recordId, values), remove(recordId)}\`.
- RecordForm {list, fields?, defaults?, record?, submitLabel?, onSaved?}, RecordTable {list, records?, fields?, format?, defaults?, add?}, RecordBoard {list, groupBy, records?, fields?, format?, add?} handle loading, errors, read-only viewers and Undo.
- Compute totals and charts from \`records\` once \`status === "ready"\`.

### Example
/* page-sources {"expenses": {"collection": "<collection id>", "allow": ["create", "update", "delete"]}} */
const money = (n) => new Intl.NumberFormat("vi-VN", { style: "currency", currency: "VND" }).format(n ?? 0);

export default function Expenses() {
  const expenses = useCollection("expenses");
  const today = new Date().toLocaleDateString("en-CA");
  const month = today.slice(0, 7);
  const thisMonth = expenses.records.filter((r) => r.values.date?.startsWith(month));
  const byDate = [...expenses.records].sort((a, b) => (b.values.date ?? "").localeCompare(a.values.date ?? ""));
  const sum = (records) => records.reduce((total, r) => total + (r.values.amount ?? 0), 0);
  const categories = (expenses.fields.find((f) => f.id === "category")?.options ?? [])
    .map((o) => ({ label: o.label, value: sum(thisMonth.filter((r) => r.values.category === o.id)) }))
    .filter((c) => c.value > 0)
    .map((c) => ({ ...c, display: money(c.value) }));
  return (
    <Page title="Chi tiêu" lang="vi" width="wide">
      {expenses.status === "ready" ? (
        <Metrics variant="card" metrics={[{ value: money(sum(thisMonth)), label: "Tháng này", icon: "wallet" }, { value: String(thisMonth.length), label: "Khoản chi", icon: "receipt" }]} />
      ) : null}
      <Section heading="Thêm khoản chi"><RecordForm list={expenses} defaults={{ date: today }} /></Section>
      {categories.length ? <Section heading="Theo danh mục"><Bars bars={categories} /></Section> : null}
      <Section heading="Tất cả khoản chi"><RecordTable list={expenses} records={byDate} format={{ amount: money }} add={false} /></Section>
    </Page>
  );
}
`;
