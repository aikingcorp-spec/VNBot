export default `<!DOCTYPE html><html lang="vi"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Sổ tay VNBot 0.6.1</title>
<meta name="description" content="Hướng dẫn VNBot 0.6.1 bằng tiếng Việt. Cài đặt, kết nối, làm việc với bot và xử lý lỗi thường gặp.">
<link rel="icon" href="media:d16769df14057ed4.webp">
<style>@font-face{font-family:"Be Vietnam Pro";font-weight:400;font-display:swap;src:url(media:fbc98bc1c363a912.woff2) format("woff2")}
@font-face{font-family:"Be Vietnam Pro";font-weight:600;font-display:swap;src:url(media:6c67e6340e7090f5.woff2) format("woff2")}
@font-face{font-family:"Be Vietnam Pro";font-weight:700;font-display:swap;src:url(media:1410381b2583cdb5.woff2) format("woff2")}
:root{--bg:#F7F6F2;--card:#fff;--ink:#17171C;--muted:#5C5A55;--line:#ECEAE3;--green:#13A85E;--green-ink:#0F7A44;--tint:#E7F6EE;--code:#F1F0EB;--amber:#B26A00;--amber-tint:#FFF4E0;--red:#B42318;--red-tint:#FDECEA;--violet:#5B3FD6;--violet-tint:#EFEBFF;--shadow:0 1px 2px rgba(23,23,28,.06),0 8px 24px rgba(23,23,28,.06);--side:290px}
*{box-sizing:border-box}
html{scroll-behavior:smooth;scroll-padding-top:84px}
body{margin:0;background:var(--bg);color:var(--ink);font:400 16px/1.65 "Be Vietnam Pro",system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;-webkit-font-smoothing:antialiased}
a{color:var(--green-ink);text-underline-offset:2px}
code{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:.88em;background:var(--code);padding:.1em .38em;border-radius:6px}
:not(pre)>code{overflow-wrap:anywhere}
kbd{font-family:inherit;font-size:.82em;font-weight:600;background:#fff;border:1px solid var(--line);border-bottom-width:2px;border-radius:6px;padding:.05em .45em;white-space:nowrap}
/* top bar */
.top{position:sticky;top:0;z-index:30;background:rgba(247,246,242,.92);backdrop-filter:saturate(1.4) blur(10px);border-bottom:1px solid var(--line)}
.top .in{display:flex;align-items:center;gap:16px;max-width:1360px;margin:0 auto;padding:10px 20px}
.brand{display:flex;align-items:center;gap:10px;text-decoration:none;color:var(--ink);font-weight:700;font-size:18px;white-space:nowrap}
.brand img{width:38px;height:38px;border-radius:10px}
.brand small{display:block;font-size:12px;font-weight:400;color:var(--muted);line-height:1.1}
.search{flex:1 1 auto;max-width:520px;min-width:min(280px,100%);margin-left:auto;position:relative}
.search input{font:inherit;color:var(--ink);border:1.5px solid #C9C3B8;border-radius:12px;background:#fff;outline:none}
input#q{width:100%;padding:10px 40px 10px 48px;font-size:16px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;box-sizing:border-box}
input#q::placeholder{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#57534C}
.search.has-count input#q{padding-right:104px}
.search input:focus{border-color:var(--green);box-shadow:0 0 0 3px var(--tint)}
.search svg{position:absolute;left:16px;top:50%;transform:translateY(-50%);width:20px;height:20px;color:var(--ink)}
.search .count{position:absolute;right:40px;top:50%;transform:translateY(-50%);font-size:12px;color:var(--muted)}
.sugg{display:none;position:absolute;top:calc(100% + 8px);left:0;right:0;z-index:31;align-items:center;flex-wrap:wrap;gap:10px;background:#fff;border:1px solid var(--line);border-radius:14px;box-shadow:var(--shadow);padding:12px 14px}
.search.open .sugg{display:flex}
.sugg b{font-size:14px;margin-right:4px}
.sugg button{font:inherit;font-size:14px;font-weight:600;color:var(--green-ink);background:var(--tint);border:0;border-radius:999px;padding:6px 16px;cursor:pointer}
.sugg button:hover,.sugg button:focus-visible{background:#D3EFDD;outline:none}
mark.hl.cur{background:#FFC53D;box-shadow:0 0 0 2px #E8A200}
.menu-btn{display:none;font:inherit;font-weight:600;font-size:14px;border:1px solid var(--line);background:#fff;border-radius:999px;padding:8px 14px;cursor:pointer}
.progress{height:3px;background:var(--green);width:0;transition:width .1s linear}
/* hero */
.hero{max-width:1360px;margin:0 auto;padding:40px 20px 8px}
.hero-card{background:var(--card);border:1px solid var(--line);border-radius:24px;box-shadow:var(--shadow);padding:36px;display:grid;grid-template-columns:1.1fr .9fr;gap:32px;align-items:center}
.eyebrow{display:inline-flex;align-items:center;gap:8px;font-size:13px;font-weight:600;color:var(--green-ink);background:var(--tint);border-radius:999px;padding:5px 12px}
.eyebrow i{width:8px;height:8px;border-radius:50%;background:var(--green)}
.hero h1{font-size:clamp(30px,4vw,44px);line-height:1.15;margin:14px 0 12px;letter-spacing:-.01em}
.hero h1 em{font-style:normal;color:var(--green-ink)}
.hero p.lead{font-size:18px;color:var(--muted);margin:0 0 18px}
.levels{display:flex;flex-wrap:wrap;gap:8px;margin:6px 0 0}
.lvbtn{font:inherit;font-size:13px;font-weight:600;border:1px solid var(--line);background:#fff;border-radius:999px;padding:6px 12px;cursor:pointer;color:var(--ink)}
.lvbtn[aria-pressed="true"]{background:var(--ink);color:#fff;border-color:var(--ink)}
.cta{display:flex;gap:10px;flex-wrap:wrap;margin-top:18px}
.btn{display:inline-flex;align-items:center;gap:8px;font-weight:600;font-size:15px;text-decoration:none;border-radius:12px;padding:11px 18px}
.btn.pri{background:#0F7A44;color:#fff}.btn.pri:hover{background:#0B6A3A}
.btn.sec{background:#fff;color:var(--ink);border:1px solid var(--line)}
.journey svg{width:100%;height:auto}
/* layout */
.wrap{max-width:1360px;margin:0 auto;padding:24px 20px 80px;display:grid;grid-template-columns:var(--side) 1fr;gap:32px}
.toc{position:sticky;top:76px;align-self:start;max-height:calc(100vh - 92px);overflow:auto;padding:4px 6px 20px 0;font-size:14px}
.toc h4{font-size:12px;text-transform:uppercase;letter-spacing:.06em;color:var(--muted);margin:18px 8px 6px}
.toc a{display:flex;align-items:flex-start;gap:8px;padding:6px 8px;border-radius:10px;color:var(--ink);text-decoration:none;line-height:1.35}
.toc a b{flex:none;min-width:24px;height:22px;border-radius:7px;background:var(--line);font-size:12px;display:grid;place-items:center}
.toc a span.t{flex:1}
.toc a .dot{flex:none;width:8px;height:8px;border-radius:50%;margin-top:7px}
.toc a:hover{background:#fff}
.toc a.active{background:#fff;box-shadow:var(--shadow)}
.toc a.active b{background:var(--green);color:#fff}
.toc a.hide{display:none}
.dot.basic{background:var(--green)}.dot.mid{background:#E6A23C}.dot.adv{background:var(--violet)}.dot.all{background:#A3A19A}
main{min-width:0}
section.ch{background:var(--card);border:1px solid var(--line);border-radius:20px;padding:30px 34px;margin:0 0 22px;box-shadow:var(--shadow)}
section.ch.hide{display:none}
.chhead{display:flex;align-items:flex-start;gap:14px;margin-bottom:6px}
.chnum{flex:none;width:44px;height:44px;border-radius:14px;background:var(--tint);color:var(--green-ink);font-weight:700;font-size:18px;display:grid;place-items:center}
.chhead h2{font-size:26px;line-height:1.25;margin:2px 0 6px}
.lv{display:inline-block;font-size:12px;font-weight:600;border-radius:999px;padding:2px 10px;vertical-align:middle;white-space:nowrap}
.lv-basic{background:var(--tint);color:var(--green-ink)}
.lv-mid{background:var(--amber-tint);color:var(--amber)}
.lv-adv{background:var(--violet-tint);color:var(--violet)}
.lv-all{background:var(--line);color:var(--muted)}
.nb{display:inline-block;font-size:11.5px;font-weight:700;background:var(--violet-tint);color:var(--violet);border-radius:999px;padding:1px 9px;vertical-align:middle;white-space:nowrap}
h3{font-size:19px;margin:28px 0 8px}
h4{font-size:16px;margin:0 0 6px}
p.lead{font-size:17px;color:var(--muted)}
.muted{color:var(--muted);font-size:14.5px}
.ui{font-weight:600;background:var(--code);border-radius:6px;padding:.05em .4em;white-space:nowrap}
ul,ol{padding-left:22px}
li{margin:4px 0}
/* tables */
.tbl{width:100%;border-collapse:separate;border-spacing:0;margin:12px 0;font-size:15px;border:1px solid var(--line);border-radius:14px;overflow:hidden}
.tbl th{background:var(--tint);text-align:left;font-weight:600;padding:10px 12px;color:var(--green-ink)}
.tbl td{padding:10px 12px;border-top:1px solid var(--line);vertical-align:top}
.tblwrap{overflow-x:auto}
/* steps */
ol.steps{list-style:none;padding:0;counter-reset:s;margin:14px 0}
ol.steps>li{counter-increment:s;position:relative;padding:14px 16px 12px 62px;border:1px solid var(--line);border-radius:14px;margin:10px 0;background:#FCFBF8}
ol.steps>li::before{content:counter(s);position:absolute;left:16px;top:13px;width:32px;height:32px;border-radius:10px;background:var(--green);color:#fff;font-weight:700;display:grid;place-items:center}
ol.steps>li>b{font-size:16px}
ol.steps>li p{margin:4px 0 0}
/* callouts */
.callout{border-radius:14px;padding:14px 16px;margin:16px 0;border:1px solid;font-size:15.5px}
.callout ul{margin:8px 0 0}
.callout.tip{background:var(--tint);border-color:#BFE6CF}
.callout.tip::before{content:"Mẹo  ";font-weight:700;color:var(--green-ink)}
.callout.warn{background:var(--red-tint);border-color:#F5C2BC}
.callout.warn::before{content:"Lưu ý  ";font-weight:700;color:var(--red)}
.callout.note{background:#F3F2EE;border-color:var(--line)}
.callout.note::before{content:"Ghi chú  ";font-weight:700;color:var(--muted)}
.callout.new{background:var(--violet-tint);border-color:#D9D0FF}
/* code */
pre{position:relative;background:#17171C;color:#F3F2ED;border-radius:14px;padding:16px 18px;overflow:auto;font-size:14px;line-height:1.55;margin:12px 0}
pre code{background:none;padding:0;color:inherit;font-size:inherit;white-space:pre-wrap;word-break:break-word;font-family:"Be Vietnam Pro",system-ui,sans-serif}
pre{padding-right:90px}
.copy{position:absolute;top:8px;right:8px;font:inherit;font-size:12px;font-weight:600;background:#2A2A30;color:#F3F2ED;border:1px solid #3a3a42;border-radius:8px;padding:4px 10px;cursor:pointer}
.copy:hover{background:#3a3a42}
/* cards */
.cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:12px;margin:12px 0}
.card{border:1px solid var(--line);border-radius:14px;padding:14px 16px;background:#FCFBF8}
.card b{color:var(--green-ink)}
.card p{margin:6px 0 0;font-size:15px}
.two{display:grid;grid-template-columns:1fr 1fr;gap:14px}
.box{border:1px solid var(--line);border-radius:14px;padding:14px 16px;background:#FCFBF8}
/* checklist */
ul.check{list-style:none;padding:0;margin:12px 0}
ul.check li{margin:6px 0}
ul.check label{display:flex;gap:10px;align-items:flex-start;cursor:pointer;padding:8px 12px;border:1px solid var(--line);border-radius:12px;background:#fff}
ul.check input{width:18px;height:18px;margin-top:3px;accent-color:var(--green);flex:none}
ul.check label.done{background:var(--tint);border-color:#BFE6CF}
/* days */
.days{display:grid;grid-template-columns:repeat(auto-fill,minmax(270px,1fr));gap:14px}
.day{border:1px solid var(--line);border-radius:16px;padding:14px;background:#FCFBF8}
.dn{display:inline-block;font-size:12px;font-weight:700;color:#fff;background:var(--green);border-radius:999px;padding:2px 10px}
.day h4{margin:8px 0 4px}
.day ul.check label{padding:6px 10px;font-size:14.5px}
/* glossary */
dl.gloss{display:grid;grid-template-columns:200px 1fr;gap:0;border:1px solid var(--line);border-radius:14px;overflow:hidden}
dl.gloss dt{font-weight:700;padding:12px 14px;background:var(--tint);color:var(--green-ink);border-top:1px solid #fff}
dl.gloss dd{margin:0;padding:12px 14px;border-top:1px solid var(--line)}
/* recipes */
.recipe{border:1px solid var(--line);border-radius:16px;padding:16px 18px;margin:14px 0;background:#FCFBF8}
.rh{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.rh h4{margin:0;font-size:17px}
.biz{font-size:12px;font-weight:700;background:var(--ink);color:#fff;border-radius:999px;padding:2px 10px}
/* faq */
details.faq{border:1px solid var(--line);border-radius:14px;margin:10px 0;background:#fff}
details.faq summary{cursor:pointer;font-weight:600;padding:12px 16px;list-style:none;position:relative;padding-right:40px}
details.faq summary::-webkit-details-marker{display:none}
details.faq summary::after{content:"+";position:absolute;right:16px;top:9px;font-size:20px;color:var(--green-ink)}
details.faq[open] summary::after{content:"−"}
details.faq>*:not(summary){margin-left:16px;margin-right:16px}
details.faq[open]{padding-bottom:6px}
figure.diagram{margin:18px 0;padding:14px;border:1px solid var(--line);border-radius:16px;background:#FCFBF8}
figure.diagram svg{width:100%;height:auto;display:block;font-family:"Be Vietnam Pro",system-ui,sans-serif}
figcaption{font-size:13.5px;color:var(--muted);margin-top:8px;text-align:center}
.empty{display:none;text-align:center;color:var(--muted);padding:40px}
footer{border-top:1px solid var(--line);color:var(--muted);font-size:14px;text-align:center;padding:24px 20px 40px}
.totop{position:fixed;right:18px;bottom:18px;width:44px;height:44px;border-radius:50%;background:var(--ink);color:#fff;border:0;font-size:18px;cursor:pointer;box-shadow:var(--shadow);opacity:0;pointer-events:none;transition:opacity .2s}
.totop.show{opacity:1;pointer-events:auto}
mark{background:#FFE58A;border-radius:3px;padding:0 1px}
@media (max-width:1000px){
  .wrap{grid-template-columns:1fr}
  .toc{position:fixed;inset:60px 0 0 0;max-height:none;background:var(--bg);z-index:25;padding:10px 20px 40px;display:none}
  body.toc-open .toc{display:block}
  .menu-btn{display:inline-block}
  .hero-card{grid-template-columns:1fr;padding:24px}
}
@media (max-width:640px){
  .top .in{flex-wrap:wrap;gap:10px}
  .search{order:3;max-width:none;flex-basis:100%}
  input#q{padding-right:36px}
  .search.has-count input#q{padding-right:104px}
  .brand small{display:none}
  section.ch{padding:20px 16px;border-radius:16px}
  .chhead h2{font-size:21px}
  .two{grid-template-columns:1fr}
  dl.gloss{grid-template-columns:1fr}
  dl.gloss dd{border-top:0}
  ol.steps>li{padding-left:56px}
  .tbl{font-size:14px}
  .tbl th,.tbl td{padding:8px 9px;overflow-wrap:anywhere}
  section.ch a{overflow-wrap:anywhere}
  html{scroll-padding-top:136px}
}
@media print{.top,.toc,.totop,.copy,.levels{display:none!important}.wrap{display:block}section.ch{box-shadow:none;break-inside:avoid-page}}

/* screenshots */
figure.shot{margin:16px 0;border:1px solid var(--line);border-radius:16px;background:#FCFBF8;padding:10px}
figure.shot img{display:block;width:auto;max-width:100%;height:auto;border-radius:10px;background:transparent}
figure.shot.modal img{border-radius:16px}
.toc-note{margin:16px 8px 0;padding:12px 0 0;border-top:1px solid var(--line);font-size:12px;line-height:1.55;color:var(--muted)}
figure.shot.narrow{max-width:420px}
figure.shot.mid{max-width:680px}
figure.shot figcaption{text-align:left;margin:8px 4px 2px}
.shots{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(240px,100%),1fr));gap:12px;align-items:start}
.shots figure.shot{margin:0}
.real{display:inline-block;font-size:11.5px;font-weight:700;color:var(--green-ink);background:var(--tint);border-radius:999px;padding:0 8px;margin-right:6px}
.illus{display:inline-block;font-size:11.5px;font-weight:700;color:var(--amber);background:var(--amber-tint);border-radius:999px;padding:0 8px;margin-right:6px}
/* OS chips */
.os{display:flex;flex-wrap:wrap;gap:8px;margin:14px 0 4px}
.os a{display:inline-flex;align-items:center;gap:8px;font-weight:600;font-size:15px;text-decoration:none;color:var(--ink);background:#fff;border:1px solid var(--line);border-radius:12px;padding:9px 14px}
.os a:hover{border-color:var(--green)}
.os a small{font-weight:400;color:var(--muted);font-size:13px}
h3.osh{display:flex;align-items:center;gap:10px;font-size:21px;margin-top:34px;padding-top:18px;border-top:1px dashed var(--line)}
h4.sub{font-size:16.5px;margin:22px 0 6px}
/* step that holds a picture */
ol.steps>li figure.shot{margin:10px 0 2px}
/* Windows SmartScreen illustration */
.ss{max-width:440px;background:#2B5797;color:#fff;border-radius:10px;padding:22px 24px 18px;font-family:"Segoe UI",system-ui,sans-serif;margin:10px 0 2px}
.ss h5{font-size:22px;font-weight:400;margin:0 0 10px}
.ss p{font-size:13.5px;margin:0 0 10px;opacity:.95}
.ss .more{text-decoration:underline;outline:3px solid #FF3B30;outline-offset:3px;border-radius:2px}
.ss .row{display:flex;justify-content:flex-end;gap:8px;margin-top:16px}
.ss .row span{border:2px solid #fff;padding:4px 16px;font-size:13.5px}
.ss .row span.run{outline:3px solid #FF3B30;outline-offset:3px}
/* browser cards */
.br{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(210px,100%),1fr));gap:12px;margin:12px 0}
.br .card b{display:block;font-size:16px}
.br .card.best{border-color:#BFE6CF;background:var(--tint)}
.tag{display:inline-block;font-size:12px;font-weight:700;border-radius:999px;padding:1px 9px;margin-top:6px}
.tag.ok{background:#fff;color:var(--green-ink);border:1px solid #BFE6CF}
.tag.no{background:var(--red-tint);color:var(--red)}
.kv{display:grid;grid-template-columns:auto 1fr;gap:4px 14px;font-size:15px;margin:8px 0}
.kv dt{font-weight:600}
.kv dd{margin:0;color:var(--muted)}
@media (max-width:640px){.ui{white-space:normal}.os a{flex:1 1 100%}}
</style>
</head>
<body>
<header class="top"><div class="in">
  <a class="brand" href="#"><img src="media:d16769df14057ed4.webp" alt="Biểu tượng VNBot"><span>VNBot<small>Sổ tay sử dụng · 0.6.1</small></span></a>
  <button class="menu-btn" id="menu" type="button" aria-label="Mở mục lục">Mục lục</button>
  <div class="search" role="search"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"></circle><path d="M21 21l-4.3-4.3"></path></svg><input id="q" type="search" placeholder="Tìm trong sổ tay…" aria-label="Tìm trong sổ tay" autocomplete="off" enterkeyhint="search"><span class="count" id="qcount" aria-live="polite"></span><div class="sugg" id="sugg"><b>Gợi ý</b><button type="button">Composio</button><button type="button">Facebook</button><button type="button">Kỹ năng</button></div></div>
</div><div class="progress" id="bar"></div></header>
<div style="max-width:72rem;margin:1rem auto;padding:0 1rem"><a href="/help/khi-gap-loi/">Khi gặp lỗi</a> · <a href="/help/ky-thuat/">Sổ tay kỹ thuật</a></div>

<section class="hero"><div class="hero-card">
  <div>
    <span class="eyebrow">Sổ tay VNBot 0.6.1</span>
    <h1>Cài VNBot, giao việc và <em>dạy bot làm đúng ý</em></h1>
    <p class="lead">Từng bước có ảnh thật: tải bằng Google Chrome, cài trên Windows, Mac, Linux, nối ChatGPT, lấy khóa Composio, nối Gmail, Drive, Facebook, X, Grok. Rồi đặt vai trò cho bot, dạy kỹ năng và cho bot tự chạy theo lịch. Không cần biết lập trình.</p>
    <div class="os">
      <a href="#cai-windows">Windows <small>10, 11 · 64-bit</small></a>
      <a href="#cai-mac">macOS <small>Intel và chip Apple</small></a>
      <a href="#cai-linux">Linux <small>Ubuntu, Debian</small></a>
    </div>
    <div class="cta"><a class="btn pri" href="#bat-dau-nhanh">Bắt đầu nhanh</a><a class="btn sec" href="#tinh-nang">Xem mọi tính năng</a><a class="btn sec" href="#su-co">Gặp lỗi?</a></div>
    <p class="muted" style="margin:18px 0 6px">Lọc theo cấp độ:</p>
    <div class="levels">
      <button class="lvbtn" data-lv="all" aria-pressed="true" type="button">Tất cả</button>
      <button class="lvbtn" data-lv="basic" aria-pressed="false" type="button">Cơ bản</button>
      <button class="lvbtn" data-lv="mid" aria-pressed="false" type="button">Dùng hằng ngày</button>
      <button class="lvbtn" data-lv="adv" aria-pressed="false" type="button">Nâng cao</button>
    </div>
  </div>
  <figure class="shot" style="margin:0"><img src="media:67a634fd218d542b.webp" alt="Trang vnbot.run mở trong Google Chrome, nút Tải cho Windows, Cộng đồng VNBot và dòng Nền tảng khác có Linux, Mac Universal" width="1200" height="739"><figcaption>Trang vnbot.run mở bằng Google Chrome. Nút xanh tải bản Windows, dòng "Nền tảng khác" có Linux và Mac.</figcaption></figure>
</div></section>

<div class="wrap">
<aside class="toc" id="toc" aria-label="Mục lục">
<h4>Phần 1 · Cài và bắt đầu</h4>
<a href="#bat-dau-nhanh"><b>0</b><span class="t">Bắt đầu nhanh</span><i class="dot basic" title="Cơ bản"></i></a>
<a href="#hieu"><b>1</b><span class="t">VNBot là gì, khác ChatGPT ở đâu</span><i class="dot basic" title="Cơ bản"></i></a>
<a href="#chuan-bi"><b>2</b><span class="t">Chuẩn bị: Chrome, máy, tài khoản</span><i class="dot basic" title="Cơ bản"></i></a>
<a href="#cai-dat"><b>3</b><span class="t">Cài trên Windows, Mac, Linux</span><i class="dot basic" title="Cơ bản"></i></a>
<a href="#dang-nhap"><b>4</b><span class="t">Đăng nhập lần đầu</span><i class="dot basic" title="Cơ bản"></i></a>
<a href="#mo-hinh"><b>5</b><span class="t">Nối mô hình AI</span><i class="dot basic" title="Cơ bản"></i></a>
<a href="#vai-tro"><b>6</b><span class="t">Bot đầu tiên và đặt vai trò</span><i class="dot basic" title="Cơ bản"></i></a>
<a href="#phe-duyet"><b>7</b><span class="t">Phê duyệt và an toàn</span><i class="dot basic" title="Cơ bản"></i></a>
<h4>Phần 2 · Kết nối ứng dụng</h4>
<a href="#composio"><b>8</b><span class="t">Lấy khóa Composio (bắt buộc)</span><i class="dot mid" title="Dùng hằng ngày"></i></a>
<a href="#ung-dung"><b>9</b><span class="t">Gmail, Drive, Facebook, X, Grok, Zalo</span><i class="dot mid" title="Dùng hằng ngày"></i></a>
<h4>Phần 3 · Dùng hằng ngày</h4>
<a href="#may-tinh"><b>10</b><span class="t">Máy tính và trình duyệt của bot</span><i class="dot mid" title="Dùng hằng ngày"></i></a>
<a href="#quy-trinh"><b>11</b><span class="t">Việc tự chạy theo lịch</span><i class="dot mid" title="Dùng hằng ngày"></i></a>
<a href="#ky-nang"><b>12</b><span class="t">Trí nhớ và dạy kỹ năng</span><i class="dot mid" title="Dùng hằng ngày"></i></a>
<a href="#nhom-bot"><b>13</b><span class="t">Nhiều bot làm chung</span><i class="dot mid" title="Dùng hằng ngày"></i></a>
<a href="#giong-noi"><b>14</b><span class="t">Giọng nói và Telegram</span><i class="dot mid" title="Dùng hằng ngày"></i></a>
<a href="#tinh-nang"><b>15</b><span class="t">Toàn bộ tính năng VNBot</span><i class="dot mid" title="Dùng hằng ngày"></i></a>
<a href="#hieu-qua"><b>16</b><span class="t">Dùng bot hiệu quả trong công việc</span><i class="dot mid" title="Dùng hằng ngày"></i></a>
<h4>Phần 4 · Nâng cao</h4>
<a href="#khong-gian"><b>17</b><span class="t">Không gian, lời mời, kết nối từ xa</span><i class="dot adv" title="Nâng cao"></i></a>
<a href="#cap-nhat"><b>18</b><span class="t">Cập nhật, sao lưu, gỡ cài đặt</span><i class="dot adv" title="Nâng cao"></i></a>
<h4>Phần 5 · Khi cần</h4>
<a href="#su-co"><b>19</b><span class="t">Xử lý sự cố</span><i class="dot all" title="Mọi cấp độ"></i></a>
<a href="#hoi-dap"><b>20</b><span class="t">Câu hỏi thường gặp</span><i class="dot all" title="Mọi cấp độ"></i></a>
<a href="#phim-tat"><b>21</b><span class="t">Phím tắt và từ điển nhanh</span><i class="dot all" title="Mọi cấp độ"></i></a>
<p class="toc-note">Ảnh minh họa chụp từ giao diện thực tế; thông tin cá nhân đã được ẩn.</p>
</aside>
<main>

<!-- 0 -->
`;
