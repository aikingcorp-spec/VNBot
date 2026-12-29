pub const SHELL: &str = r##"<header class="top"><div class="in">
  <a class="brand" href="#"><img src="{{ICON}}" alt="" width="38" height="38"><span>VNBot<small>Sổ tay · 0.7.0</small></span></a>
  <nav class="nav" aria-label="Đi nhanh"><a href="#cai-dat">Cài đặt</a><a href="#tinh-nang">Tính năng</a><a href="#co-gi-moi">Có gì mới</a><a href="/help/khi-gap-loi/">Khi gặp lỗi</a><a href="/game/">Chơi game</a></nav>
  <button class="menu-btn" id="menu" type="button" aria-label="Mở mục lục">Mục lục</button>
  <div class="search" role="search"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"></circle><path d="M21 21l-4.3-4.3"></path></svg><input id="q" type="search" placeholder="Tìm trong sổ tay…" aria-label="Tìm trong sổ tay" autocomplete="off" enterkeyhint="search"><span class="count" id="qcount" aria-live="polite"></span><div class="sugg" id="sugg"><b>Gợi ý</b><button type="button">Chỉ và hỏi</button><button type="button">Cuộc họp</button><button type="button">Plugin</button><button type="button">Antigravity</button><button type="button">Composio</button><button type="button">Kỹ năng</button></div></div>
</div><div class="progress" id="bar"></div></header>

<section class="cover" aria-labelledby="coverTitle">
  <div class="intro">
    <p class="kicker">Sổ tay VNBot 0.7.0</p>
    <h1 id="coverTitle">Bắt đầu với VNBot</h1>
    <p class="lead">Làm theo từng bước có ảnh để cài VNBot, nối AI và giao việc đầu tiên cho bot trong khoảng 20 phút.</p>
    <a class="read" href="#bat-dau-nhanh">Đọc hướng dẫn</a>
  </div>
  <figure class="art">
    <img class="scene" src="{{TEA960}}" srcset="{{TEA640}} 640w, {{TEA960}} 960w" sizes="(max-width:760px) calc(100vw - 32px), 700px" width="960" height="720" alt="Cảnh trong game Sếp về sớm: sân Tiệm Trà Sen với hàng đèn lồng, bàn làm việc và hồ sen" fetchpriority="high">
    <figcaption class="plaque">
      <div><p class="plaque-title">Sếp về sớm</p><p class="plaque-sub">Game tập giao việc cho đội bot</p></div>
      <a class="try" href="https://vnbot.run/game/">Chơi thử</a>
    </figcaption>
    <div class="non-guide" id="nonGuide">
      <button class="non-hero" id="nonHero" type="button" aria-expanded="false" aria-controls="nonPop" aria-haspopup="dialog">
        <img class="non-img" src="{{MASCOT}}" alt="" width="380" height="294">
        <span class="non-tag" data-vi="Tìm hiểu qua game" data-en="Explore by playing">Tìm hiểu qua game</span>
      </button>
      <div class="non-pop" id="nonPop" role="dialog" aria-labelledby="nonPopTitle" aria-describedby="nonPopText" hidden>
        <p class="non-pop-title" id="nonPopTitle" data-vi="Sếp về sớm" data-en="Leave on Time">Sếp về sớm</p>
        <button class="non-close" id="nonClose" type="button" aria-label="Đóng" data-vi-label="Đóng" data-en-label="Close"><svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true"><path d="M4 4l10 10M14 4L4 14" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg></button>
        <p class="non-pop-text" id="nonPopText" data-vi="Chọn Nhập vai để tập giao việc cho bot. Có 7–9 phút? Thử Chơi nhanh: Ca trực." data-en="Choose Role play to practise giving bots work. Got 7–9 minutes? Try Quick play: Arcade.">Chọn Nhập vai để tập giao việc cho bot. Có 7–9 phút? Thử Chơi nhanh: Ca trực.</p>
        <a class="non-play" href="https://vnbot.run/game/" data-vi="Vào chơi" data-en="Play now">Vào chơi</a>
      </div>
    </div>
  </figure>
  <div class="quick">
    <p><span>Cài trên</span><a href="#cai-windows">Windows</a><a href="#cai-mac">macOS</a><a href="#cai-linux">Linux</a></p>
    <p><span>Xem nhanh</span><a href="#tinh-nang">Mọi tính năng</a><a href="#chi-va-hoi">Chỉ và hỏi</a><a href="#plugin-ky-nang">Plugin và kỹ năng</a><a href="#cuoc-hop">Cuộc họp</a><a href="#su-co">Gặp lỗi</a><a href="/help/ky-thuat/">Sổ tay kỹ thuật</a></p>
  </div>
</section>

"##;
