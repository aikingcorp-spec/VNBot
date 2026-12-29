export default [
  ["/help/ky-thuat/index.html", `<!doctype html>
<html lang="vi">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="canonical" href="https://vnbot.run/help/ky-thuat/">
<title>Sổ tay kỹ thuật VNBot</title>
<style>
  * { box-sizing: border-box }
  :root {
    --page: #fdfdfd;
    --surface: #f7f7f7;
    --ink: #242424;
    --body: #3d3d3d;
    --muted: #646464;
    --line: #e6e6e6;
    --accent: #2563eb;
    color-scheme: light;
    background: var(--page);
    color: var(--body);
    font: 16px/1.7 system-ui, sans-serif;
  }
  body { margin: 0 }
  a { color: var(--ink); text-underline-offset: .22em; overflow-wrap: anywhere }
  a:focus-visible, summary:focus-visible { outline: 2px solid var(--accent); outline-offset: 3px }
  .skip { position: absolute; top: 8px; left: 12px; padding: .5rem; background: var(--page); z-index: 3 }
  .skip:not(:focus) { clip-path: inset(50%) }
  .help-bar {
    position: sticky;
    top: 0;
    z-index: 2;
    display: flex;
    gap: .85rem;
    align-items: center;
    min-height: 57px;
    padding-inline: max(1rem, calc((100% - 1152px) / 2));
    border-bottom: 1px solid var(--line);
    background: var(--page);
    color: var(--muted);
    font-size: .875rem;
  }
  .help-bar a { font-weight: 600; text-decoration: none }
  .help-bar a:last-child { margin-left: auto }
  .shell {
    display: grid;
    grid-template-columns: 210px minmax(0, 720px);
    align-items: start;
    gap: clamp(2rem, 5vw, 4.5rem);
    width: min(calc(100% - 3rem), 1152px);
    margin: 0 auto;
  }
  .sidebar { position: sticky; top: 57px; max-height: calc(100dvh - 57px); overflow: auto; padding-block: 2.35rem }
  .mobile-nav { display: none }
  nav ul { display: grid; gap: .2rem; margin: 0; padding: 0; list-style: none }
  nav a { display: block; padding: .4rem .65rem; border-radius: .55rem; font-size: .875rem; text-decoration: none }
  nav a:hover, nav a:focus-visible { background: var(--surface) }
  .nav-label { margin: 0 0 .45rem .65rem; color: var(--muted); font-size: .8125rem; font-weight: 600 }
  main { min-width: 0; padding: 2.5rem 0 4rem; scroll-margin-top: 74px }
  h1, h2, h3 { color: var(--ink); line-height: 1.25; text-wrap: balance }
  h1 { margin: 0 0 .7rem; font-size: clamp(2rem, 4vw, 2.4rem); font-weight: 600; letter-spacing: -.03em }
  h2 { margin: 0 0 .8rem; font-size: 1.55rem; font-weight: 600; letter-spacing: -.02em }
  h3 { margin: 1.5rem 0 .55rem; font-size: 1.1rem }
  p { margin: 0 0 1rem }
  main > section:first-of-type { padding-top: .85rem; border-top: 0 }
  section { padding-block: 1.9rem; border-top: 1px solid var(--line); scroll-margin-top: 72px }
  ol, ul { padding-inline-start: 1.45rem }
  li + li { margin-top: .3rem }
  nav li + li { margin-top: 0 }
  figure { margin: 1rem 0 1.4rem }
  figure img { display: block; width: auto; max-width: 100%; height: auto; border: 1px solid var(--line); border-radius: .875rem }
  figcaption { margin-top: .4rem; color: var(--muted); font-size: .875rem }
  .path { padding: .65rem .85rem; border: 1px solid var(--line); border-radius: .65rem; background: var(--surface); overflow-wrap: anywhere }
  .faq-group { border-block: 1px solid var(--line) }
  .faq-group details + details { border-top: 1px solid var(--line) }
  .faq-group summary { padding: .65rem .55rem; color: var(--ink); font-weight: 600; cursor: pointer }
  .faq-group summary::marker { color: var(--muted) }
  .faq-group summary:hover, .faq-group details[open] > summary { background: var(--surface) }
  .faq-group details p { margin: .65rem .55rem }
  .faq-group details p:last-child { margin-bottom: .9rem }
  footer { padding-top: 1rem; border-top: 1px solid var(--line); font-size: .9rem }
  @media (max-width: 820px) {
    .shell { display: block; width: min(calc(100% - 2rem), 720px) }
    .sidebar { display: none }
    .mobile-nav { display: block; margin-top: 1rem; padding: .5rem .7rem; border: 1px solid var(--line); border-radius: .6rem }
    .mobile-nav summary { cursor: pointer; font-size: .875rem; font-weight: 600 }
    .mobile-nav nav { margin-top: .5rem }
    main { padding-top: 1.65rem }
  }
</style>
</head>
<body>
<a class="skip" href="#main">Tới nội dung</a>
<header class="help-bar">
  <a href="https://vnbot.run/help/">VNBot</a>
  <span>Hướng dẫn</span>
  <a href="https://vnbot.run/">vnbot.run</a>
</header>
<div class="shell">
<aside class="sidebar">
  <p class="nav-label">Mục lục</p>
  <nav aria-label="Mục lục">
  <ul>
    <li><a href="#loi">Lỗi thường gặp</a></li>
    <li><a href="#taive">Tải và cài</a></li>
    <li><a href="#maybot">Máy bot</a></li>
    <li><a href="#khobot">Kho bot và chia sẻ</a></li>
    <li><a href="#ketnoi">Mô hình và kết nối</a></li>
    <li><a href="#tuxa">Điều khiển từ xa</a></li>
  </ul>
</nav>
</aside>
<details class="mobile-nav">
  <summary>Mục lục</summary>
  <nav aria-label="Mục lục">
  <ul>
    <li><a href="#loi">Lỗi thường gặp</a></li>
    <li><a href="#taive">Tải và cài</a></li>
    <li><a href="#maybot">Máy bot</a></li>
    <li><a href="#khobot">Kho bot và chia sẻ</a></li>
    <li><a href="#ketnoi">Mô hình và kết nối</a></li>
    <li><a href="#tuxa">Điều khiển từ xa</a></li>
  </ul>
</nav>
</details>
<main id="main">
  <h1>Sổ tay kỹ thuật VNBot</h1>

<section id="loi">
  <h2>Lỗi thường gặp</h2>
  <h3>Cài đặt và máy bot</h3>
  <div class="faq-group">
  <details>
    <summary>Bộ cài không mở được hoặc mã SHA-256 không khớp</summary>
    <p>Kiểm tra hệ điều hành và đối chiếu mã SHA-256 của đúng tệp, đúng phiên bản từ trang tải chính thức. Nếu mã khác, tải lại tệp từ trang tải VNBot. Nếu đây là máy cơ quan, nhờ quản trị viên kiểm tra quyền cài đặt.</p>
  </details>
  <details>
    <summary>Máy bot chưa sẵn sàng</summary>
    <p>Nếu đang dùng <strong>Bảo mật dữ liệu</strong>, kiểm tra Docker đã cài, đã chạy và tài khoản có quyền dùng. Chừa khoảng 3 GB ổ trống. Khi đã xử lý nguyên nhân hiển thị trên màn hình, bấm <strong>Khởi động lại và thử lại</strong> nếu thấy nút.</p>
    <p>Trên Windows hoặc Mac, mở Docker Desktop. Trên Ubuntu hoặc Debian, làm theo hướng dẫn cài Docker ngay trong hộp thoại. Nếu máy do cơ quan quản lý, nhờ quản trị viên cấp quyền đúng chính sách.</p>
  </details>
  <details>
    <summary>Bot không điều khiển được máy</summary>
    <p>Trong ứng dụng cài trên máy, mở <strong>Cài đặt → Máy bot</strong> và kiểm tra quyền dùng máy. Nếu ứng dụng báo chưa tải được thành phần điều khiển, kiểm tra mạng rồi thử lại. Trên Mac, kiểm tra <a href="#maybot">Trợ năng và Ghi màn hình</a>.</p>
    <p>Trên máy Team, nếu VNBot yêu cầu chủ máy bật <strong>Bảo mật dữ liệu</strong>, gửi thông báo đã che thông tin riêng cho chủ máy để họ thao tác.</p>
  </details>
  <details>
    <summary>Không thấy tệp sau khi đổi chế độ</summary>
    <p>Kiểm tra <strong>Bot làm việc ở</strong> trong <strong>Cài đặt → Chung</strong>. Tệp cũ ở lại nơi bot đã tạo chúng. Mở lại chế độ cũ để lưu bản sao nếu bạn có quyền.</p>
  </details>
  </div>
  <h3>Dùng thử và lưu trữ</h3>
  <div class="faq-group">
  <details>
    <summary>Máy bot dùng thử chạy chậm hoặc dừng</summary>
    <p>Giảm số tab trình duyệt, tách việc thành phần nhỏ rồi chạy từng phần. Nếu VNBot báo hết hạn mức hoặc hết thời gian dùng thử, kiểm tra thông báo trong ứng dụng hoặc hỏi người quản lý tài khoản.</p>
  </details>
  <details>
    <summary>Không nhận được mã xác minh dùng thử qua Zalo</summary>
    <p>Kiểm tra số đã nhập và hộp thư Zalo của số đó. Nếu màn hình hiện đếm ngược, chờ hết rồi gửi lại một lần. Mã xác minh chỉ dùng tại màn hình xác minh của VNBot.</p>
  </details>
  <details>
    <summary>Lưu trữ sắp đầy hoặc chưa sao lưu được</summary>
    <p>Lưu bản sao của các tệp cần giữ. Mở <strong>Cài đặt → Máy bot</strong> để đọc cảnh báo và xem phần nào cần giải phóng. Chỉ xóa tệp bạn xác nhận có thể bỏ.</p>
  </details>
  </div>
  <h3>Mô hình và giọng nói</h3>
  <div class="faq-group">
  <details>
    <summary>Bot gặp lỗi về ảnh hoặc chat quá dài</summary>
    <p>Để đọc ảnh, chọn mô hình hỗ trợ ảnh. Để tạo ảnh, kiểm tra <a href="#ketnoi">nguồn tạo ảnh</a>. Nếu cuộc trò chuyện đã quá dài, mở chat mới và gửi lại phần thông tin cần dùng.</p>
  </details>
  <details>
    <summary>Giọng nói báo kết nối bị từ chối hoặc hết hạn mức</summary>
    <p>Mở <strong>Cài đặt → Giọng nói</strong> và kiểm tra kết nối đang chọn. Xác nhận khóa còn hiệu lực và tài khoản nhà cung cấp còn hạn mức hoặc quyền sử dụng.</p>
  </details>
  </div>
  <h3>Chia sẻ và truy cập</h3>
  <div class="faq-group">
  <details>
    <summary>Không nhập được file bot hoặc không mở được liên kết chia sẻ</summary>
    <p>Chọn đúng tệp <code>vnbot.bot.json</code> từ người gửi. Nếu VNBot báo phiên bản file chưa hỗ trợ, kiểm tra cập nhật ứng dụng. Nếu mở link, kiểm tra email bạn đang dùng rồi nhờ người gửi xác nhận liên kết còn hiệu lực.</p>
  </details>
  <details>
    <summary>Máy ngoại tuyến hoặc không thấy Space sau khi được mời</summary>
    <p>Nhờ chủ máy kiểm tra máy giữ dữ liệu đang bật, có mạng và đã bật điều khiển từ xa. Dùng email nhận lời mời, rồi chọn đúng Tổ chức nếu có nhiều lựa chọn. Mở lại lời mời từ người gửi nếu vẫn chưa thấy Space.</p>
  </details>
  </div>
  <h3>Liên hệ hỗ trợ</h3>
  <div class="faq-group">
  <details>
    <summary>Cần gửi thông tin cho hỗ trợ</summary>
    <p>Gửi tên hệ điều hành, phiên bản VNBot, thao tác ngay trước lỗi và nội dung lỗi. Cắt ảnh quanh phần bị lỗi. Che bằng khối màu đặc hoặc cắt bỏ email, tên người dùng, tên máy, IP, đường dẫn cá nhân, khóa API, mật khẩu, mã đăng nhập, liên kết mời và mã QR trước khi gửi.</p>
  </details>
  </div>
</section>

<section id="taive">
  <h2>Tải, cài và cập nhật VNBot</h2>
  <ol>
    <li>Ưu tiên mở Google Chrome và vào <a href="https://vnbot.run/">trang tải chính thức của VNBot</a>. Chọn tệp theo hệ điều hành.</li>
    <li><strong>Windows.</strong> Tải tệp <code>.exe</code>, mở bộ cài và làm theo các bước trên màn hình.</li>
    <li><strong>Mac.</strong> Mở tệp <code>.dmg</code>. Kéo VNBot vào <strong>Applications</strong>, rồi mở VNBot từ thư mục đó.</li>
    <li><strong>Linux.</strong> Trên Ubuntu hoặc Debian, tải <code>.deb</code> và mở bằng trình cài phần mềm. Nếu dùng AppImage, mở <strong>Thuộc tính</strong> của tệp, cho phép chạy tệp như chương trình rồi mở tệp.</li>
    <li>Để kiểm tra bản đang dùng, mở <strong>Cài đặt → Cập nhật</strong> trong ứng dụng cài trên máy của bạn.</li>
  </ol>
  <figure>
    <img src="media:f0d148bb55e25bc8.webp" width="675" height="282" alt="Kéo biểu tượng VNBot sang thư mục Applications">
    <figcaption>Kéo biểu tượng VNBot vào thư mục Applications (Ứng dụng).</figcaption>
  </figure>
</section>

<section id="maybot">
  <h2>Chọn nơi bot làm việc</h2>
  <p>Khi bot cần mở trình duyệt hoặc chạy lệnh lần đầu, VNBot có thể hỏi <strong>Bot làm việc ở đâu?</strong></p>
  <ul>
    <li><strong>Tiện lợi.</strong> Bot dùng tệp và ứng dụng trên máy của bạn với quyền bạn cấp. Chế độ này dùng được mà không cần Docker.</li>
    <li><strong>Bảo mật dữ liệu.</strong> Bot làm việc trong máy bot riêng. Cài Docker và chừa khoảng 3 GB ổ trống trước khi dùng.</li>
    <li><strong>VNBot Cloud.</strong> Bot làm việc trên máy bot đám mây và có thể tiếp tục khi máy của bạn tắt. Bot và cuộc trò chuyện trên máy của bạn ở lại máy đó.</li>
  </ul>
  <p class="path"><strong>Đổi chế độ</strong> · Cài đặt → Chung → Bot làm việc ở → Đổi → Xác nhận</p>
  <p>Chủ máy có thể đổi chế độ. Tệp bot đã tạo vẫn ở chế độ cũ. Nếu cần tệp đó trong chế độ mới, lưu bản sao trước khi đổi.</p>

  <h3>Cấp quyền điều khiển ứng dụng trên Mac</h3>
  <p>Mở <strong>Cài đặt hệ thống → Quyền riêng tư &amp; Bảo mật</strong>. Cho phép VNBot trong cả <strong>Trợ năng</strong> và <strong>Ghi màn hình</strong>, sau đó thoát hẳn và mở lại VNBot.</p>

  <h3>Mở trình duyệt hoặc tiếp quản khi bot cần bạn</h3>
  <p>Ưu tiên Chrome cho Chế độ Tiện lợi. Nếu VNBot báo thiếu trình duyệt, cài Chrome hoặc Edge rồi thử lại. Nếu bản Linux báo chưa hỗ trợ điều khiển ứng dụng trên màn hình, giao việc qua trình duyệt hoặc lệnh Terminal.</p>
  <p>Khi VNBot yêu cầu đăng nhập hoặc xác minh trên một trang web, mở màn hình của bot, tiếp quản để tự thao tác, rồi trả quyền để bot tiếp tục.</p>
</section>

<section id="khobot">
  <h2>Dùng mẫu và chuyển bot cho người khác</h2>
  <h3>Tạo bot từ Kho bot</h3>
  <ol>
    <li>Mở <strong>Kho bot</strong>.</li>
    <li>Chọn mẫu, đọc phần xem trước rồi bấm <strong>Tạo bot</strong> nếu mẫu dùng được với tài khoản của bạn.</li>
    <li>Khi thấy <strong>Có bản mới</strong>, mở để xem thay đổi. Bấm <strong>Cập nhật</strong> khi muốn dùng bản mới.</li>
  </ol>
  <h3>Xuất và nhập file bot</h3>
  <p class="path"><strong>Người gửi</strong> · Mở bảng của bot → ⋯ → Xuất file bot</p>
  <p class="path"><strong>Người nhận</strong> · Mở mục Nhập file bot → chọn tệp → xem trước → Nhận bot</p>
  <p>Đọc lại lời dặn, kỹ năng và quy trình trước khi gửi <code>vnbot.bot.json</code>. Sau khi nhận, mở bot mới, kiểm tra kết nối cần dùng và bật lại từng lịch khi đã sẵn sàng.</p>
  <p>Nếu tài khoản hiện nút chia sẻ bằng liên kết, gửi liên kết riêng cho người nhận. Nếu liên kết hết hạn, hết lượt hoặc bị thu hồi, nhờ người gửi kiểm tra hoặc gửi file bot.</p>
  <p>Mở <strong>Bảng việc</strong> từ thanh bên khi muốn xem công việc. Mục này có nhãn <strong>Thử nghiệm</strong>.</p>
</section>

<section id="ketnoi">
  <h2>Kết nối mô hình, giọng nói và ứng dụng</h2>
  <h3>Kết nối ChatGPT bằng mã thiết bị</h3>
  <p>Mở <strong>Cài đặt → Mô hình</strong> trong VNBot và chọn kết nối ChatGPT. Nếu trang xác thực yêu cầu quyền đăng nhập bằng mã thiết bị, bật quyền đó trong phần bảo mật của ChatGPT rồi thử lại. Chỉ nhập mã vào trang xác thực chính thức mà VNBot mở.</p>
  <figure>
    <img src="media:230f69c3107f097a.webp" width="827" height="85" alt="Công tắc Bật đăng nhập bằng mã thiết bị trong phần bảo mật ChatGPT">
    <figcaption>Trong phần bảo mật của ChatGPT, bật đăng nhập bằng mã thiết bị.</figcaption>
  </figure>
  <h3>Kiểm tra nguồn tạo ảnh hoặc giọng nói</h3>
  <p>Kết nối <strong>Gói đăng ký ChatGPT</strong> dùng được cả trò chuyện, tạo ảnh và giọng nói. Nếu bot báo chưa có nguồn tạo ảnh, mở <strong>Cài đặt → Mô hình</strong> để kiểm tra kết nối ChatGPT hoặc thêm nguồn khác như khóa API OpenAI, OpenRouter.</p>
  <p>Nếu thao tác gọi, chép lời hoặc đọc câu trả lời gặp lỗi, mở <strong>Cài đặt → Giọng nói</strong> và kiểm tra nhà cung cấp đang chọn. Nếu cấu hình riêng cho giọng nói, kiểm tra quyền của kết nối đó trước khi thử lại.</p>
  <figure>
    <img src="media:221312acca0cc536.webp" width="695" height="322" alt="Mục Giọng nói với ô chọn Nhà cung cấp">
    <figcaption>Trong mục Giọng nói, chọn nhà cung cấp bạn đã kết nối.</figcaption>
  </figure>
  <h3>Kết nối ứng dụng bị từ chối quyền</h3>
  <p>Mở lại <strong>Kết nối ứng dụng</strong>, chọn ứng dụng rồi kết nối bằng đúng tài khoản. Đọc các quyền được yêu cầu trước khi đồng ý. Nếu bạn từ chối một quyền, thử lại với tài khoản có quyền phù hợp hoặc chọn thao tác khác mà bạn có thể cấp quyền.</p>
</section>

<section id="tuxa">
  <h2>Mở đúng VNBot từ xa</h2>
  <ol>
    <li>Trên máy giữ dữ liệu, mở <strong>Cài đặt → Điều khiển từ xa</strong> nếu mục này có trong tài khoản của chủ máy.</li>
    <li>Bật điều khiển từ xa. Giữ máy giữ dữ liệu bật và có mạng.</li>
    <li>Trên thiết bị khác, mở <a href="https://app.vnbot.run">Cổng điều khiển từ xa</a> và chọn đúng nơi muốn vào nếu có nhiều lựa chọn.</li>
  </ol>
  <p>Cổng điều khiển từ xa mở VNBot đang chạy trên máy của bạn hoặc máy Team. Nếu muốn bot chạy khi máy của bạn tắt, mở đúng không gian làm việc trên VNBot Cloud nếu tài khoản của bạn có quyền truy cập.</p>
  <p>Nếu đã nhận lời mời mà chưa thấy <strong>Space</strong>, mở menu tài khoản, kiểm tra đúng email và chọn đúng <strong>Tổ chức</strong> nếu bạn tham gia nhiều nơi.</p>
</section>

<footer>
  <a href="https://vnbot.run/help/">Xem toàn bộ sổ tay VNBot</a> ·
  <a href="https://vnbot.run/help/ky-thuat.md">Sổ tay kỹ thuật dạng văn bản</a>
</footer>
</main>
</div>
</body>
</html>
`],
  ["/help/ky-thuat.md", `# Sổ tay kỹ thuật VNBot

## Lỗi thường gặp

### Cài đặt và máy bot

#### Bộ cài không mở được hoặc mã SHA-256 không khớp

Kiểm tra hệ điều hành và đối chiếu mã SHA-256 của đúng tệp, đúng phiên bản từ trang tải chính thức. Nếu mã khác, tải lại tệp từ trang tải VNBot. Nếu đây là máy cơ quan, nhờ quản trị viên kiểm tra quyền cài đặt.

#### Máy bot chưa sẵn sàng

Nếu đang dùng **Bảo mật dữ liệu**, kiểm tra Docker đã cài, đã chạy và tài khoản có quyền dùng. Chừa khoảng 3 GB ổ trống. Khi đã xử lý nguyên nhân hiển thị trên màn hình, bấm **Khởi động lại và thử lại** nếu thấy nút.

Trên Windows hoặc Mac, mở Docker Desktop. Trên Ubuntu hoặc Debian, làm theo hướng dẫn cài Docker ngay trong hộp thoại. Nếu máy do cơ quan quản lý, nhờ quản trị viên cấp quyền đúng chính sách.

#### Bot không điều khiển được máy

Trong ứng dụng cài trên máy, mở **Cài đặt → Máy bot** và kiểm tra quyền dùng máy. Nếu ứng dụng báo chưa tải được thành phần điều khiển, kiểm tra mạng rồi thử lại. Trên Mac, kiểm tra [Trợ năng và Ghi màn hình](https://vnbot.run/help/ky-thuat/#maybot).

Trên máy Team, nếu VNBot yêu cầu chủ máy bật **Bảo mật dữ liệu**, gửi thông báo đã che thông tin riêng cho chủ máy để họ thao tác.

#### Không thấy tệp sau khi đổi chế độ

Kiểm tra **Bot làm việc ở** trong **Cài đặt → Chung**. Tệp cũ ở lại nơi bot đã tạo chúng. Mở lại chế độ cũ để lưu bản sao nếu bạn có quyền.

### Dùng thử và lưu trữ

#### Máy bot dùng thử chạy chậm hoặc dừng

Giảm số tab trình duyệt, tách việc thành phần nhỏ rồi chạy từng phần. Nếu VNBot báo hết hạn mức hoặc hết thời gian dùng thử, kiểm tra thông báo trong ứng dụng hoặc hỏi người quản lý tài khoản.

#### Không nhận được mã xác minh dùng thử qua Zalo

Kiểm tra số đã nhập và hộp thư Zalo của số đó. Nếu màn hình hiện đếm ngược, chờ hết rồi gửi lại một lần. Mã xác minh chỉ dùng tại màn hình xác minh của VNBot.

#### Lưu trữ sắp đầy hoặc chưa sao lưu được

Lưu bản sao của các tệp cần giữ. Mở **Cài đặt → Máy bot** để đọc cảnh báo và xem phần nào cần giải phóng. Chỉ xóa tệp bạn xác nhận có thể bỏ.

### Mô hình và giọng nói

#### Bot gặp lỗi về ảnh hoặc chat quá dài

Để đọc ảnh, chọn mô hình hỗ trợ ảnh. Để tạo ảnh, kiểm tra [nguồn tạo ảnh](https://vnbot.run/help/ky-thuat/#ketnoi). Nếu cuộc trò chuyện đã quá dài, mở chat mới và gửi lại phần thông tin cần dùng.

#### Giọng nói báo kết nối bị từ chối hoặc hết hạn mức

Mở **Cài đặt → Giọng nói** và kiểm tra kết nối đang chọn. Xác nhận khóa còn hiệu lực và tài khoản nhà cung cấp còn hạn mức hoặc quyền sử dụng.

### Chia sẻ và truy cập

#### Không nhập được file bot hoặc không mở được liên kết chia sẻ

Chọn đúng tệp \`vnbot.bot.json\` từ người gửi. Nếu VNBot báo phiên bản file chưa hỗ trợ, kiểm tra cập nhật ứng dụng. Nếu mở link, kiểm tra email bạn đang dùng rồi nhờ người gửi xác nhận liên kết còn hiệu lực.

#### Máy ngoại tuyến hoặc không thấy Space sau khi được mời

Nhờ chủ máy kiểm tra máy giữ dữ liệu đang bật, có mạng và đã bật điều khiển từ xa. Dùng email nhận lời mời, rồi chọn đúng Tổ chức nếu có nhiều lựa chọn. Mở lại lời mời từ người gửi nếu vẫn chưa thấy Space.

### Liên hệ hỗ trợ

#### Cần gửi thông tin cho hỗ trợ

Gửi tên hệ điều hành, phiên bản VNBot, thao tác ngay trước lỗi và nội dung lỗi. Cắt ảnh quanh phần bị lỗi. Che bằng khối màu đặc hoặc cắt bỏ email, tên người dùng, tên máy, IP, đường dẫn cá nhân, khóa API, mật khẩu, mã đăng nhập, liên kết mời và mã QR trước khi gửi.

## Tải, cài và cập nhật VNBot

1. Ưu tiên mở Google Chrome và vào [trang tải chính thức của VNBot](https://vnbot.run/). Chọn tệp theo hệ điều hành.
2. **Windows.** Tải tệp \`.exe\`, mở bộ cài và làm theo các bước trên màn hình.
3. **Mac.** Mở tệp \`.dmg\`. Kéo VNBot vào **Applications**, rồi mở VNBot từ thư mục đó.
4. **Linux.** Trên Ubuntu hoặc Debian, tải \`.deb\` và mở bằng trình cài phần mềm. Nếu dùng AppImage, mở **Thuộc tính** của tệp, cho phép chạy tệp như chương trình rồi mở tệp.
5. Để kiểm tra bản đang dùng, mở **Cài đặt → Cập nhật** trong ứng dụng cài trên máy của bạn.

## Chọn nơi bot làm việc

Khi bot cần mở trình duyệt hoặc chạy lệnh lần đầu, VNBot có thể hỏi **Bot làm việc ở đâu?**

- **Tiện lợi.** Bot dùng tệp và ứng dụng trên máy của bạn với quyền bạn cấp. Chế độ này dùng được mà không cần Docker.
- **Bảo mật dữ liệu.** Bot làm việc trong máy bot riêng. Cài Docker và chừa khoảng 3 GB ổ trống trước khi dùng.
- **VNBot Cloud.** Bot làm việc trên máy bot đám mây và có thể tiếp tục khi máy của bạn tắt. Bot và cuộc trò chuyện trên máy của bạn ở lại máy đó.

**Đổi chế độ** · Cài đặt → Chung → Bot làm việc ở → Đổi → Xác nhận

Chủ máy có thể đổi chế độ. Tệp bot đã tạo vẫn ở chế độ cũ. Nếu cần tệp đó trong chế độ mới, lưu bản sao trước khi đổi.

### Cấp quyền điều khiển ứng dụng trên Mac

Mở **Cài đặt hệ thống → Quyền riêng tư & Bảo mật**. Cho phép VNBot trong cả **Trợ năng** và **Ghi màn hình**, sau đó thoát hẳn và mở lại VNBot.

### Mở trình duyệt hoặc tiếp quản khi bot cần bạn

Ưu tiên Chrome cho Chế độ Tiện lợi. Nếu VNBot báo thiếu trình duyệt, cài Chrome hoặc Edge rồi thử lại. Nếu bản Linux báo chưa hỗ trợ điều khiển ứng dụng trên màn hình, giao việc qua trình duyệt hoặc lệnh Terminal.

Khi VNBot yêu cầu đăng nhập hoặc xác minh trên một trang web, mở màn hình của bot, tiếp quản để tự thao tác, rồi trả quyền để bot tiếp tục.

## Dùng mẫu và chuyển bot cho người khác

### Tạo bot từ Kho bot

1. Mở **Kho bot**.
2. Chọn mẫu, đọc phần xem trước rồi bấm **Tạo bot** nếu mẫu dùng được với tài khoản của bạn.
3. Khi thấy **Có bản mới**, mở để xem thay đổi. Bấm **Cập nhật** khi muốn dùng bản mới.

### Xuất và nhập file bot

**Người gửi** · Mở bảng của bot → ⋯ → Xuất file bot

**Người nhận** · Mở mục Nhập file bot → chọn tệp → xem trước → Nhận bot

Đọc lại lời dặn, kỹ năng và quy trình trước khi gửi \`vnbot.bot.json\`. Sau khi nhận, mở bot mới, kiểm tra kết nối cần dùng và bật lại từng lịch khi đã sẵn sàng.

Nếu tài khoản hiện nút chia sẻ bằng liên kết, gửi liên kết riêng cho người nhận. Nếu liên kết hết hạn, hết lượt hoặc bị thu hồi, nhờ người gửi kiểm tra hoặc gửi file bot.

Mở **Bảng việc** từ thanh bên khi muốn xem công việc. Mục này có nhãn **Thử nghiệm**.

## Kết nối mô hình, giọng nói và ứng dụng

### Kết nối ChatGPT bằng mã thiết bị

Mở **Cài đặt → Mô hình** trong VNBot và chọn kết nối ChatGPT. Nếu trang xác thực yêu cầu quyền đăng nhập bằng mã thiết bị, bật quyền đó trong phần bảo mật của ChatGPT rồi thử lại. Chỉ nhập mã vào trang xác thực chính thức mà VNBot mở.

### Kiểm tra nguồn tạo ảnh hoặc giọng nói

Kết nối **Gói đăng ký ChatGPT** dùng được cả trò chuyện, tạo ảnh và giọng nói. Nếu bot báo chưa có nguồn tạo ảnh, mở **Cài đặt → Mô hình** để kiểm tra kết nối ChatGPT hoặc thêm nguồn khác như khóa API OpenAI, OpenRouter.

Nếu thao tác gọi, chép lời hoặc đọc câu trả lời gặp lỗi, mở **Cài đặt → Giọng nói** và kiểm tra nhà cung cấp đang chọn. Nếu cấu hình riêng cho giọng nói, kiểm tra quyền của kết nối đó trước khi thử lại.

### Kết nối ứng dụng bị từ chối quyền

Mở lại **Kết nối ứng dụng**, chọn ứng dụng rồi kết nối bằng đúng tài khoản. Đọc các quyền được yêu cầu trước khi đồng ý. Nếu bạn từ chối một quyền, thử lại với tài khoản có quyền phù hợp hoặc chọn thao tác khác mà bạn có thể cấp quyền.

## Mở đúng VNBot từ xa

1. Trên máy giữ dữ liệu, mở **Cài đặt → Điều khiển từ xa** nếu mục này có trong tài khoản của chủ máy.
2. Bật điều khiển từ xa. Giữ máy giữ dữ liệu bật và có mạng.
3. Trên thiết bị khác, mở [Cổng điều khiển từ xa](https://app.vnbot.run) và chọn đúng nơi muốn vào nếu có nhiều lựa chọn.

Cổng điều khiển từ xa mở VNBot đang chạy trên máy của bạn hoặc máy Team. Nếu muốn bot chạy khi máy của bạn tắt, mở đúng không gian làm việc trên VNBot Cloud nếu tài khoản của bạn có quyền truy cập.

Nếu đã nhận lời mời mà chưa thấy **Space**, mở menu tài khoản, kiểm tra đúng email và chọn đúng **Tổ chức** nếu bạn tham gia nhiều nơi.
`],
  ["/help/vnbot-playbook-doi-may-chu-0.6.1-chon-may-chu.webp", { media: "009d706bb7550dbd.webp" }],
  ["/help/vnbot-playbook-doi-may-chu-0.6.1-nhap-dia-chi.webp", { media: "fafb80f23d06672e.webp" }],
  ["/help/vnbot-playbook-doi-may-chu-0.6.1.webp", { media: "b0dad8d2ec9c30a3.webp" }],
  ["/help/vnbot-playbook-doi-may-chu-0.6.1-chon-may-chu-ro.webp", { media: "d327451ddfdf81d3.webp" }],
  ["/help/vnbot-playbook-doi-may-chu-0.6.1-nhap-dia-chi-ro.webp", { media: "d916ca222ea61df2.webp" }],
  ["/help/vnbot-playbook-doi-may-chu-0.6.1-ro.webp", { media: "f88123c346199f10.webp" }],
  ["/help/vnbot-playbook-doi-may-chu-0.6.1-chon-may-chu-anh-moi.webp", { media: "be158db760226701.webp" }],
  ["/help/vnbot-playbook-doi-may-chu-0.6.1-nhap-dia-chi-anh-moi.webp", { media: "74c02776f331a73b.webp" }],
  ["/help/vnbot-playbook-doi-may-chu-0.6.1-anh-moi.webp", { media: "16fd8d250fbb284f.webp" }],
  ["/help/chat-may-chu/index.html", `<!DOCTYPE html><html lang="vi" data-astro-cid-q5a3y3ti><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Kết nối ứng dụng trò chuyện cho máy chủ | VNBot</title><meta name="description" content="Người dùng có thể nhờ người vận hành chuyển tiếp các bước dưới đây. Bạn cần quyền quản trị máy chủ VNBot và quyền quản lý bot Telegram hoặc ứng dụng Slack tương ứng."><meta name="robots" content="index, follow"><link rel="canonical" href="https://vnbot.run/help/chat-may-chu/"><link rel="alternate" type="text/markdown" href="/help/chat-may-chu.md"><meta property="og:title" content="Kết nối ứng dụng trò chuyện cho máy chủ | VNBot"><meta property="og:description" content="Người dùng có thể nhờ người vận hành chuyển tiếp các bước dưới đây. Bạn cần quyền quản trị máy chủ VNBot và quyền quản lý bot Telegram hoặc ứng dụng Slack tương ứng."><meta property="og:url" content="https://vnbot.run/help/chat-may-chu/"><meta property="og:type" content="article"><meta property="og:site_name" content="VNBot"><meta property="og:locale" content="vi_VN"><link rel="stylesheet" href="/help-assets/global.B96qEQcJ.css"><style>body,body .docs-prose h3{font-family:Geist,Aeonik,ui-sans-serif,system-ui,sans-serif}.vnbot-help-bar[data-astro-cid-q5a3y3ti]{border-bottom:1px solid var(--line);background:var(--page);height:57px;color:var(--ink);align-items:center;gap:16px;padding:0 24px;display:flex}.vnbot-help-bar[data-astro-cid-q5a3y3ti] a[data-astro-cid-q5a3y3ti]{color:inherit;font-weight:500;text-decoration:none}.vnbot-help-bar[data-astro-cid-q5a3y3ti] span[data-astro-cid-q5a3y3ti]{color:var(--muted)}.vnbot-help-bar[data-astro-cid-q5a3y3ti] a[data-astro-cid-q5a3y3ti]:last-child{margin-left:auto}
</style></head><body data-astro-cid-q5a3y3ti><a class="skip-link" href="#main" data-astro-cid-q5a3y3ti>Tới nội dung</a><header class="vnbot-help-bar" data-astro-cid-q5a3y3ti><a href="/help/" data-astro-cid-q5a3y3ti>VNBot</a><span data-astro-cid-q5a3y3ti>Hướng dẫn</span><a href="https://vnbot.run" data-astro-cid-q5a3y3ti>vnbot.run</a></header><div class="docs-shell docs" data-astro-cid-q5a3y3ti><nav class="docs-nav docs-nav--desktop" aria-label="Hướng dẫn VNBot"><div class="docs-nav__section"><ul><li><a href="/help/">Mục lục</a></li></ul></div><div class="docs-nav__section"><p>Người đang dùng</p><ul><li><a href="/help/vnbot-la-gi/">VNBot là gì</a></li><li><a href="/help/bat-dau/">Bắt đầu trong cuộc chat</a></li><li><a href="/help/mo-hinh/">Nối mô hình</a></li><li><a href="/help/ket-noi-ung-dung/">Kết nối ứng dụng</a></li><li><a href="/help/telegram/">Telegram</a></li><li><a href="/help/may-tinh/">Máy tính của bot</a></li><li><a href="/help/quy-trinh/">Đặt việc tự chạy</a></li><li><a href="/help/giong-noi/">Giọng nói</a></li><li><a href="/help/space-moi/">Không gian và lời mời</a></li><li><a href="/help/ket-noi-tu-xa/">Kết nối từ xa</a></li><li><a href="/help/tai-khoan/">Tài khoản</a></li><li><a href="/help/khi-gap-loi/">Khi gặp lỗi</a></li><li><a href="/help/plugin-va-ky-nang/">Tiện ích mở rộng và kỹ năng</a></li><li><a href="/help/gui-plugin/">Gửi và xét duyệt tiện ích mở rộng</a></li><li><a href="/help/cuoc-hop/">Cho bot tham gia cuộc họp</a></li><li><a href="/help/co-gi-moi/">Có gì mới trong VNBot</a></li><li><a href="/help/may-tinh-docker/">Cài Docker cho máy tính của bot</a></li></ul></div><div class="docs-nav__section"><p>Người quản trị máy</p><ul><li><a href="/help/quan-tri/">Dành cho người quản trị</a></li><li><a href="/help/tai-khoan-may-chu/">Tài khoản trên máy chủ của bạn</a></li><li><a href="/help/nang-cap/">Nâng cấp VNBot và giữ dữ liệu</a></li><li><a href="/help/chat-may-chu/" aria-current="page">Kết nối ứng dụng trò chuyện cho máy chủ</a></li><li><a href="/help/oauth-mcp/">Đăng nhập một máy chủ MCP bằng OAuth</a></li></ul></div></nav><details class="docs-menu"><summary>Mục lục</summary><nav class="docs-nav" aria-label="Hướng dẫn VNBot"><div class="docs-nav__section"><ul><li><a href="/help/">Mục lục</a></li></ul></div><div class="docs-nav__section"><p>Người đang dùng</p><ul><li><a href="/help/vnbot-la-gi/">VNBot là gì</a></li><li><a href="/help/bat-dau/">Bắt đầu trong cuộc chat</a></li><li><a href="/help/mo-hinh/">Nối mô hình</a></li><li><a href="/help/ket-noi-ung-dung/">Kết nối ứng dụng</a></li><li><a href="/help/telegram/">Telegram</a></li><li><a href="/help/may-tinh/">Máy tính của bot</a></li><li><a href="/help/quy-trinh/">Đặt việc tự chạy</a></li><li><a href="/help/giong-noi/">Giọng nói</a></li><li><a href="/help/space-moi/">Không gian và lời mời</a></li><li><a href="/help/ket-noi-tu-xa/">Kết nối từ xa</a></li><li><a href="/help/tai-khoan/">Tài khoản</a></li><li><a href="/help/khi-gap-loi/">Khi gặp lỗi</a></li><li><a href="/help/plugin-va-ky-nang/">Tiện ích mở rộng và kỹ năng</a></li><li><a href="/help/gui-plugin/">Gửi và xét duyệt tiện ích mở rộng</a></li><li><a href="/help/cuoc-hop/">Cho bot tham gia cuộc họp</a></li><li><a href="/help/co-gi-moi/">Có gì mới trong VNBot</a></li><li><a href="/help/may-tinh-docker/">Cài Docker cho máy tính của bot</a></li></ul></div><div class="docs-nav__section"><p>Người quản trị máy</p><ul><li><a href="/help/quan-tri/">Dành cho người quản trị</a></li><li><a href="/help/tai-khoan-may-chu/">Tài khoản trên máy chủ của bạn</a></li><li><a href="/help/nang-cap/">Nâng cấp VNBot và giữ dữ liệu</a></li><li><a href="/help/chat-may-chu/" aria-current="page">Kết nối ứng dụng trò chuyện cho máy chủ</a></li><li><a href="/help/oauth-mcp/">Đăng nhập một máy chủ MCP bằng OAuth</a></li></ul></div></nav></details><main id="main" class="docs-main"><article class="docs-prose"><h1 id="kết-nối-ứng-dụng-trò-chuyện-cho-máy-chủ">Kết nối ứng dụng trò chuyện cho máy chủ</h1>
<p>Người dùng có thể nhờ người vận hành chuyển tiếp các bước dưới đây. Bạn cần quyền quản trị máy chủ VNBot và quyền quản lý bot Telegram hoặc ứng dụng Slack tương ứng.</p>
<h2 id="telegram-va-slack">Thiết lập Telegram và Slack</h2>
<p>Mở <strong>Cài đặt</strong> → <strong>Nhắn tin</strong>. Trong <strong>Ứng dụng trò chuyện của máy chủ</strong>, chọn <strong>Thiết lập</strong> ở hàng cần nối. Nếu không thấy nút, kiểm tra quyền quản trị viên máy chủ hoặc nhờ người vận hành cấu hình. Với thông tin đã có, mở menu của hàng đó rồi chọn <strong>Sửa thông tin đăng nhập</strong>.</p>
<h3 id="telegram">Telegram</h3>
<ol>
<li>Tạo bot bằng lệnh <code>/newbot</code> trong cuộc trò chuyện với BotFather. Điền mã BotFather trả về vào trường <code>Bot token</code>.</li>
<li>Tạo một chuỗi bí mật riêng từ chữ, số, gạch ngang hoặc gạch dưới. Điền chuỗi đó vào <code>Webhook secret</code> rồi chọn <strong>Lưu</strong>. Với máy chủ đơn lẻ chưa đăng ký webhook, API có thể nhận tin bằng cách thăm dò Telegram.</li>
<li>Nếu dùng webhook, sao chép <strong>URL webhook</strong> VNBot hiển thị và đăng ký URL HTTPS đó bằng phương thức <code>setWebhook</code> của Telegram Bot API. Đặt <code>secret_token</code> trùng với chuỗi vừa lưu. Máy chạy nhiều bản API cần đăng ký webhook trước khi chạy song song. Giữ riêng mã bot và chuỗi bí mật.</li>
<li>Trong <strong>Nhắn tin</strong>, mở kết nối Telegram và làm theo chỉ dẫn ghép nối. Gửi một tin nhắn thử trực tiếp cho bot.</li>
</ol>
<h3 id="slack">Slack</h3>
<ol>
<li>Tạo ứng dụng Slack cho workspace của bạn và cài vào workspace. Lấy bot token cùng signing secret của ứng dụng.</li>
<li>Điền vào <code>Bot token</code> và <code>Signing secret</code> ở hàng Slack rồi chọn <strong>Lưu</strong>. Trong phần sự kiện của ứng dụng Slack, dùng <strong>URL webhook</strong> VNBot hiển thị làm địa chỉ nhận sự kiện. Bật sự kiện <code>app_mention</code> và <code>message.im</code>. Cấp các quyền tương ứng để đọc lượt nhắc, nhận tin nhắn riêng và gửi phản hồi. Cài lại ứng dụng Slack khi đổi quyền.</li>
<li>Mời bot vào kênh được phép, nhắc tên bot để thử, hoặc dùng chỉ dẫn ghép nối trong <strong>Nhắn tin</strong> để thử nhắn riêng.</li>
</ol>
<p>Cách trên cấu hình một workspace Slack. Nếu muốn nhiều workspace tự cài qua OAuth, người vận hành đặt <code>SLACK_CLIENT_ID</code>, <code>SLACK_CLIENT_SECRET</code> và <code>SLACK_SIGNING_SECRET</code> trên API và worker. Đăng ký đường dẫn <code>/api/v1/messaging/install/slack/callback</code> trên địa chỉ API công khai làm địa chỉ chuyển hướng. Địa chỉ nhận sự kiện vẫn là <code>/api/v1/messaging/webhook/slack</code>. Khi chuyển từ mã bot tĩnh sang OAuth, ghép nối lại các tài khoản và cuộc trò chuyện Slack đang dùng.</p>
</article><footer class="docs-pager"><a href="/help/nang-cap/"><span>Trước</span>Nâng cấp VNBot và giữ dữ liệu</a><a class="docs-pager__next" href="/help/oauth-mcp/"><span>Sau</span>Đăng nhập một máy chủ MCP bằng OAuth</a></footer><p><a href="/help/chat-may-chu.md">Xem Markdown</a></p></main></div></body></html>`],
  ["/help/chat-may-chu.md", `# Kết nối ứng dụng trò chuyện cho máy chủ

Người dùng có thể nhờ người vận hành chuyển tiếp các bước dưới đây. Bạn cần quyền quản trị máy chủ VNBot và quyền quản lý bot Telegram hoặc ứng dụng Slack tương ứng.

<h2 id="telegram-va-slack">Thiết lập Telegram và Slack</h2>

Mở **Cài đặt** → **Nhắn tin**. Trong **Ứng dụng trò chuyện của máy chủ**, chọn **Thiết lập** ở hàng cần nối. Nếu không thấy nút, kiểm tra quyền quản trị viên máy chủ hoặc nhờ người vận hành cấu hình. Với thông tin đã có, mở menu của hàng đó rồi chọn **Sửa thông tin đăng nhập**.

### Telegram

1. Tạo bot bằng lệnh \`/newbot\` trong cuộc trò chuyện với BotFather. Điền mã BotFather trả về vào trường \`Bot token\`.
2. Tạo một chuỗi bí mật riêng từ chữ, số, gạch ngang hoặc gạch dưới. Điền chuỗi đó vào \`Webhook secret\` rồi chọn **Lưu**. Với máy chủ đơn lẻ chưa đăng ký webhook, API có thể nhận tin bằng cách thăm dò Telegram.
3. Nếu dùng webhook, sao chép **URL webhook** VNBot hiển thị và đăng ký URL HTTPS đó bằng phương thức \`setWebhook\` của Telegram Bot API. Đặt \`secret_token\` trùng với chuỗi vừa lưu. Máy chạy nhiều bản API cần đăng ký webhook trước khi chạy song song. Giữ riêng mã bot và chuỗi bí mật.
4. Trong **Nhắn tin**, mở kết nối Telegram và làm theo chỉ dẫn ghép nối. Gửi một tin nhắn thử trực tiếp cho bot.

### Slack

1. Tạo ứng dụng Slack cho workspace của bạn và cài vào workspace. Lấy bot token cùng signing secret của ứng dụng.
2. Điền vào \`Bot token\` và \`Signing secret\` ở hàng Slack rồi chọn **Lưu**. Trong phần sự kiện của ứng dụng Slack, dùng **URL webhook** VNBot hiển thị làm địa chỉ nhận sự kiện. Bật sự kiện \`app_mention\` và \`message.im\`. Cấp các quyền tương ứng để đọc lượt nhắc, nhận tin nhắn riêng và gửi phản hồi. Cài lại ứng dụng Slack khi đổi quyền.
3. Mời bot vào kênh được phép, nhắc tên bot để thử, hoặc dùng chỉ dẫn ghép nối trong **Nhắn tin** để thử nhắn riêng.

Cách trên cấu hình một workspace Slack. Nếu muốn nhiều workspace tự cài qua OAuth, người vận hành đặt \`SLACK_CLIENT_ID\`, \`SLACK_CLIENT_SECRET\` và \`SLACK_SIGNING_SECRET\` trên API và worker. Đăng ký đường dẫn \`/api/v1/messaging/install/slack/callback\` trên địa chỉ API công khai làm địa chỉ chuyển hướng. Địa chỉ nhận sự kiện vẫn là \`/api/v1/messaging/webhook/slack\`. Khi chuyển từ mã bot tĩnh sang OAuth, ghép nối lại các tài khoản và cuộc trò chuyện Slack đang dùng.
`],
  ["/help/co-gi-moi/index.html", `<!DOCTYPE html><html lang="vi" data-astro-cid-q5a3y3ti><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Có gì mới trong VNBot | VNBot</title><meta name="description" content="Các thay đổi của VNBot 0.7.0."><meta name="robots" content="index, follow"><link rel="canonical" href="https://vnbot.run/help/co-gi-moi/"><link rel="alternate" type="text/markdown" href="/help/co-gi-moi.md"><meta property="og:title" content="Có gì mới trong VNBot | VNBot"><meta property="og:description" content="Các thay đổi của VNBot 0.7.0."><meta property="og:url" content="https://vnbot.run/help/co-gi-moi/"><meta property="og:type" content="article"><meta property="og:site_name" content="VNBot"><meta property="og:locale" content="vi_VN"><link rel="stylesheet" href="/help-assets/global.B96qEQcJ.css"><style>body,body .docs-prose h3{font-family:Geist,Aeonik,ui-sans-serif,system-ui,sans-serif}.vnbot-help-bar[data-astro-cid-q5a3y3ti]{border-bottom:1px solid var(--line);background:var(--page);height:57px;color:var(--ink);align-items:center;gap:16px;padding:0 24px;display:flex}.vnbot-help-bar[data-astro-cid-q5a3y3ti] a[data-astro-cid-q5a3y3ti]{color:inherit;font-weight:500;text-decoration:none}.vnbot-help-bar[data-astro-cid-q5a3y3ti] span[data-astro-cid-q5a3y3ti]{color:var(--muted)}.vnbot-help-bar[data-astro-cid-q5a3y3ti] a[data-astro-cid-q5a3y3ti]:last-child{margin-left:auto}
</style></head><body data-astro-cid-q5a3y3ti><a class="skip-link" href="#main" data-astro-cid-q5a3y3ti>Tới nội dung</a><header class="vnbot-help-bar" data-astro-cid-q5a3y3ti><a href="/help/" data-astro-cid-q5a3y3ti>VNBot</a><span data-astro-cid-q5a3y3ti>Hướng dẫn</span><a href="https://vnbot.run" data-astro-cid-q5a3y3ti>vnbot.run</a></header><div class="docs-shell docs" data-astro-cid-q5a3y3ti><nav class="docs-nav docs-nav--desktop" aria-label="Hướng dẫn VNBot"><div class="docs-nav__section"><ul><li><a href="/help/">Mục lục</a></li></ul></div><div class="docs-nav__section"><p>Người đang dùng</p><ul><li><a href="/help/vnbot-la-gi/">VNBot là gì</a></li><li><a href="/help/bat-dau/">Bắt đầu trong cuộc chat</a></li><li><a href="/help/mo-hinh/">Nối mô hình</a></li><li><a href="/help/ket-noi-ung-dung/">Kết nối ứng dụng</a></li><li><a href="/help/telegram/">Telegram</a></li><li><a href="/help/may-tinh/">Máy tính của bot</a></li><li><a href="/help/quy-trinh/">Đặt việc tự chạy</a></li><li><a href="/help/giong-noi/">Giọng nói</a></li><li><a href="/help/space-moi/">Không gian và lời mời</a></li><li><a href="/help/ket-noi-tu-xa/">Kết nối từ xa</a></li><li><a href="/help/tai-khoan/">Tài khoản</a></li><li><a href="/help/khi-gap-loi/">Khi gặp lỗi</a></li><li><a href="/help/plugin-va-ky-nang/">Tiện ích mở rộng và kỹ năng</a></li><li><a href="/help/gui-plugin/">Gửi và xét duyệt tiện ích mở rộng</a></li><li><a href="/help/cuoc-hop/">Cho bot tham gia cuộc họp</a></li><li><a href="/help/co-gi-moi/" aria-current="page">Có gì mới trong VNBot</a></li><li><a href="/help/may-tinh-docker/">Cài Docker cho máy tính của bot</a></li></ul></div><div class="docs-nav__section"><p>Người quản trị máy</p><ul><li><a href="/help/quan-tri/">Dành cho người quản trị</a></li><li><a href="/help/tai-khoan-may-chu/">Tài khoản trên máy chủ của bạn</a></li><li><a href="/help/nang-cap/">Nâng cấp VNBot và giữ dữ liệu</a></li><li><a href="/help/chat-may-chu/">Kết nối ứng dụng trò chuyện cho máy chủ</a></li><li><a href="/help/oauth-mcp/">Đăng nhập một máy chủ MCP bằng OAuth</a></li></ul></div></nav><details class="docs-menu"><summary>Mục lục</summary><nav class="docs-nav" aria-label="Hướng dẫn VNBot"><div class="docs-nav__section"><ul><li><a href="/help/">Mục lục</a></li></ul></div><div class="docs-nav__section"><p>Người đang dùng</p><ul><li><a href="/help/vnbot-la-gi/">VNBot là gì</a></li><li><a href="/help/bat-dau/">Bắt đầu trong cuộc chat</a></li><li><a href="/help/mo-hinh/">Nối mô hình</a></li><li><a href="/help/ket-noi-ung-dung/">Kết nối ứng dụng</a></li><li><a href="/help/telegram/">Telegram</a></li><li><a href="/help/may-tinh/">Máy tính của bot</a></li><li><a href="/help/quy-trinh/">Đặt việc tự chạy</a></li><li><a href="/help/giong-noi/">Giọng nói</a></li><li><a href="/help/space-moi/">Không gian và lời mời</a></li><li><a href="/help/ket-noi-tu-xa/">Kết nối từ xa</a></li><li><a href="/help/tai-khoan/">Tài khoản</a></li><li><a href="/help/khi-gap-loi/">Khi gặp lỗi</a></li><li><a href="/help/plugin-va-ky-nang/">Tiện ích mở rộng và kỹ năng</a></li><li><a href="/help/gui-plugin/">Gửi và xét duyệt tiện ích mở rộng</a></li><li><a href="/help/cuoc-hop/">Cho bot tham gia cuộc họp</a></li><li><a href="/help/co-gi-moi/" aria-current="page">Có gì mới trong VNBot</a></li><li><a href="/help/may-tinh-docker/">Cài Docker cho máy tính của bot</a></li></ul></div><div class="docs-nav__section"><p>Người quản trị máy</p><ul><li><a href="/help/quan-tri/">Dành cho người quản trị</a></li><li><a href="/help/tai-khoan-may-chu/">Tài khoản trên máy chủ của bạn</a></li><li><a href="/help/nang-cap/">Nâng cấp VNBot và giữ dữ liệu</a></li><li><a href="/help/chat-may-chu/">Kết nối ứng dụng trò chuyện cho máy chủ</a></li><li><a href="/help/oauth-mcp/">Đăng nhập một máy chủ MCP bằng OAuth</a></li></ul></div></nav></details><main id="main" class="docs-main"><article class="docs-prose"><h1 id="có-gì-mới-trong-vnbot">Có gì mới trong VNBot</h1>
<h2 id="v0-7-0">VNBot 0.7.0</h2>
<p>Tính năng mới:</p>
<ul>
<li>Tạo và thu hồi khóa API theo bot hoặc Space trong phần Cài đặt.</li>
<li>Chia sẻ trang cho Space khác trong cùng tổ chức với quyền Xem hoặc Tương tác. Chủ trang có thể thu hồi quyền.</li>
<li>Bot có thể đính kèm thành phẩm đến 50 MiB theo cấu hình mặc định. Video lớn hơn 10 MiB chỉ tải khi bạn bấm phát.</li>
<li>Tìm plugin trong danh mục chung, nhập plugin từ GitHub và tạo kỹ năng cho bot. Xem <a href="/help/plugin-va-ky-nang/#nhap-plugin">plugin và kỹ năng</a>.</li>
<li>Cài và đăng nhập Antigravity ngay trong VNBot trên Windows, macOS và Linux, không cần mở Terminal. Nếu máy đã có sẵn Antigravity, VNBot dùng luôn bản đó.</li>
<li>Chỉ và hỏi cho biết lý do khi chưa thể gọi Live.</li>
<li>Xem lại thông tin chẩn đoán khi gặp lỗi trong cuộc trò chuyện. Nếu đăng nhập qua trình duyệt bị gián đoạn, bạn có thể mở lại trình duyệt hoặc sao chép liên kết.</li>
<li>Bot dùng năm linh vật VNBot. Ảnh đại diện bạn tự tải lên được giữ nguyên.</li>
</ul>
<p>Sửa lỗi và ổn định:</p>
<ul>
<li>Trên Windows, VNBot giữ đúng cửa sổ bạn chọn khi chia sẻ màn hình. Khi chỉ và hỏi hai vùng ảnh cùng nhãn, VNBot phân biệt hai vùng theo vị trí bạn đã chọn.</li>
<li>Khi desktop kết nối tới máy chủ từ xa, đăng nhập Antigravity diễn ra qua trình duyệt bạn mở. Sau khi đăng nhập Google, quay lại VNBot để tiếp tục.</li>
<li>Khi bot chạy nhiều thao tác Composio cùng lúc, VNBot kiểm tra quyền của từng thao tác. Các kỹ năng từ tiện ích cá nhân tuân theo quyền của từng thành viên trong Space.</li>
<li>VNBot giữ lại công việc chưa lưu khi máy tính của bot gặp lỗi lúc tạo bản lưu.</li>
<li>Bộ cài .deb đi kèm PostgreSQL cần Ubuntu 24.04 trở lên. Xem <a href="/help/nang-cap/#may-chu">cách nâng cấp và giữ dữ liệu</a> nếu VNBot đang chạy trên máy chủ của bạn.</li>
</ul>
</article><footer class="docs-pager"><a href="/help/cuoc-hop/"><span>Trước</span>Cho bot tham gia cuộc họp</a><a class="docs-pager__next" href="/help/may-tinh-docker/"><span>Sau</span>Cài Docker cho máy tính của bot</a></footer><p><a href="/help/co-gi-moi.md">Xem Markdown</a></p></main></div></body></html>`],
  ["/help/co-gi-moi.md", `# Có gì mới trong VNBot

<h2 id="v0-7-0">VNBot 0.7.0</h2>

Tính năng mới:

- Tạo và thu hồi khóa API theo bot hoặc Space trong phần Cài đặt.
- Chia sẻ trang cho Space khác trong cùng tổ chức với quyền Xem hoặc Tương tác. Chủ trang có thể thu hồi quyền.
- Bot có thể đính kèm thành phẩm đến 50 MiB theo cấu hình mặc định. Video lớn hơn 10 MiB chỉ tải khi bạn bấm phát.
- Tìm plugin trong danh mục chung, nhập plugin từ GitHub và tạo kỹ năng cho bot. Xem [plugin và kỹ năng](/help/plugin-va-ky-nang/#nhap-plugin).
- Cài và đăng nhập Antigravity ngay trong VNBot trên Windows, macOS và Linux, không cần mở Terminal. Nếu máy đã có sẵn Antigravity, VNBot dùng luôn bản đó.
- Chỉ và hỏi cho biết lý do khi chưa thể gọi Live.
- Xem lại thông tin chẩn đoán khi gặp lỗi trong cuộc trò chuyện. Nếu đăng nhập qua trình duyệt bị gián đoạn, bạn có thể mở lại trình duyệt hoặc sao chép liên kết.
- Bot dùng năm linh vật VNBot. Ảnh đại diện bạn tự tải lên được giữ nguyên.

Sửa lỗi và ổn định:

- Trên Windows, VNBot giữ đúng cửa sổ bạn chọn khi chia sẻ màn hình. Khi chỉ và hỏi hai vùng ảnh cùng nhãn, VNBot phân biệt hai vùng theo vị trí bạn đã chọn.
- Khi desktop kết nối tới máy chủ từ xa, đăng nhập Antigravity diễn ra qua trình duyệt bạn mở. Sau khi đăng nhập Google, quay lại VNBot để tiếp tục.
- Khi bot chạy nhiều thao tác Composio cùng lúc, VNBot kiểm tra quyền của từng thao tác. Các kỹ năng từ tiện ích cá nhân tuân theo quyền của từng thành viên trong Space.
- VNBot giữ lại công việc chưa lưu khi máy tính của bot gặp lỗi lúc tạo bản lưu.
- Bộ cài .deb đi kèm PostgreSQL cần Ubuntu 24.04 trở lên. Xem [cách nâng cấp và giữ dữ liệu](/help/nang-cap/#may-chu) nếu VNBot đang chạy trên máy chủ của bạn.
`],
  ["/help/cuoc-hop/index.html", `<!DOCTYPE html><html lang="vi" data-astro-cid-q5a3y3ti><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Cho bot tham gia cuộc họp | VNBot</title><meta name="description" content="Xin phép người tham gia trước khi để bot ghi âm hoặc chép lời. Thành viên trong Space có thể đọc bản chép lời được chia sẻ tại đó."><meta name="robots" content="index, follow"><link rel="canonical" href="https://vnbot.run/help/cuoc-hop/"><link rel="alternate" type="text/markdown" href="/help/cuoc-hop.md"><meta property="og:title" content="Cho bot tham gia cuộc họp | VNBot"><meta property="og:description" content="Xin phép người tham gia trước khi để bot ghi âm hoặc chép lời. Thành viên trong Space có thể đọc bản chép lời được chia sẻ tại đó."><meta property="og:url" content="https://vnbot.run/help/cuoc-hop/"><meta property="og:type" content="article"><meta property="og:site_name" content="VNBot"><meta property="og:locale" content="vi_VN"><link rel="stylesheet" href="/help-assets/global.B96qEQcJ.css"><style>body,body .docs-prose h3{font-family:Geist,Aeonik,ui-sans-serif,system-ui,sans-serif}.vnbot-help-bar[data-astro-cid-q5a3y3ti]{border-bottom:1px solid var(--line);background:var(--page);height:57px;color:var(--ink);align-items:center;gap:16px;padding:0 24px;display:flex}.vnbot-help-bar[data-astro-cid-q5a3y3ti] a[data-astro-cid-q5a3y3ti]{color:inherit;font-weight:500;text-decoration:none}.vnbot-help-bar[data-astro-cid-q5a3y3ti] span[data-astro-cid-q5a3y3ti]{color:var(--muted)}.vnbot-help-bar[data-astro-cid-q5a3y3ti] a[data-astro-cid-q5a3y3ti]:last-child{margin-left:auto}
</style></head><body data-astro-cid-q5a3y3ti><a class="skip-link" href="#main" data-astro-cid-q5a3y3ti>Tới nội dung</a><header class="vnbot-help-bar" data-astro-cid-q5a3y3ti><a href="/help/" data-astro-cid-q5a3y3ti>VNBot</a><span data-astro-cid-q5a3y3ti>Hướng dẫn</span><a href="https://vnbot.run" data-astro-cid-q5a3y3ti>vnbot.run</a></header><div class="docs-shell docs" data-astro-cid-q5a3y3ti><nav class="docs-nav docs-nav--desktop" aria-label="Hướng dẫn VNBot"><div class="docs-nav__section"><ul><li><a href="/help/">Mục lục</a></li></ul></div><div class="docs-nav__section"><p>Người đang dùng</p><ul><li><a href="/help/vnbot-la-gi/">VNBot là gì</a></li><li><a href="/help/bat-dau/">Bắt đầu trong cuộc chat</a></li><li><a href="/help/mo-hinh/">Nối mô hình</a></li><li><a href="/help/ket-noi-ung-dung/">Kết nối ứng dụng</a></li><li><a href="/help/telegram/">Telegram</a></li><li><a href="/help/may-tinh/">Máy tính của bot</a></li><li><a href="/help/quy-trinh/">Đặt việc tự chạy</a></li><li><a href="/help/giong-noi/">Giọng nói</a></li><li><a href="/help/space-moi/">Không gian và lời mời</a></li><li><a href="/help/ket-noi-tu-xa/">Kết nối từ xa</a></li><li><a href="/help/tai-khoan/">Tài khoản</a></li><li><a href="/help/khi-gap-loi/">Khi gặp lỗi</a></li><li><a href="/help/plugin-va-ky-nang/">Tiện ích mở rộng và kỹ năng</a></li><li><a href="/help/gui-plugin/">Gửi và xét duyệt tiện ích mở rộng</a></li><li><a href="/help/cuoc-hop/" aria-current="page">Cho bot tham gia cuộc họp</a></li><li><a href="/help/co-gi-moi/">Có gì mới trong VNBot</a></li><li><a href="/help/may-tinh-docker/">Cài Docker cho máy tính của bot</a></li></ul></div><div class="docs-nav__section"><p>Người quản trị máy</p><ul><li><a href="/help/quan-tri/">Dành cho người quản trị</a></li><li><a href="/help/tai-khoan-may-chu/">Tài khoản trên máy chủ của bạn</a></li><li><a href="/help/nang-cap/">Nâng cấp VNBot và giữ dữ liệu</a></li><li><a href="/help/chat-may-chu/">Kết nối ứng dụng trò chuyện cho máy chủ</a></li><li><a href="/help/oauth-mcp/">Đăng nhập một máy chủ MCP bằng OAuth</a></li></ul></div></nav><details class="docs-menu"><summary>Mục lục</summary><nav class="docs-nav" aria-label="Hướng dẫn VNBot"><div class="docs-nav__section"><ul><li><a href="/help/">Mục lục</a></li></ul></div><div class="docs-nav__section"><p>Người đang dùng</p><ul><li><a href="/help/vnbot-la-gi/">VNBot là gì</a></li><li><a href="/help/bat-dau/">Bắt đầu trong cuộc chat</a></li><li><a href="/help/mo-hinh/">Nối mô hình</a></li><li><a href="/help/ket-noi-ung-dung/">Kết nối ứng dụng</a></li><li><a href="/help/telegram/">Telegram</a></li><li><a href="/help/may-tinh/">Máy tính của bot</a></li><li><a href="/help/quy-trinh/">Đặt việc tự chạy</a></li><li><a href="/help/giong-noi/">Giọng nói</a></li><li><a href="/help/space-moi/">Không gian và lời mời</a></li><li><a href="/help/ket-noi-tu-xa/">Kết nối từ xa</a></li><li><a href="/help/tai-khoan/">Tài khoản</a></li><li><a href="/help/khi-gap-loi/">Khi gặp lỗi</a></li><li><a href="/help/plugin-va-ky-nang/">Tiện ích mở rộng và kỹ năng</a></li><li><a href="/help/gui-plugin/">Gửi và xét duyệt tiện ích mở rộng</a></li><li><a href="/help/cuoc-hop/" aria-current="page">Cho bot tham gia cuộc họp</a></li><li><a href="/help/co-gi-moi/">Có gì mới trong VNBot</a></li><li><a href="/help/may-tinh-docker/">Cài Docker cho máy tính của bot</a></li></ul></div><div class="docs-nav__section"><p>Người quản trị máy</p><ul><li><a href="/help/quan-tri/">Dành cho người quản trị</a></li><li><a href="/help/tai-khoan-may-chu/">Tài khoản trên máy chủ của bạn</a></li><li><a href="/help/nang-cap/">Nâng cấp VNBot và giữ dữ liệu</a></li><li><a href="/help/chat-may-chu/">Kết nối ứng dụng trò chuyện cho máy chủ</a></li><li><a href="/help/oauth-mcp/">Đăng nhập một máy chủ MCP bằng OAuth</a></li></ul></div></nav></details><main id="main" class="docs-main"><article class="docs-prose"><h1 id="cho-bot-tham-gia-cuộc-họp">Cho bot tham gia cuộc họp</h1>
<p>Xin phép người tham gia trước khi để bot ghi âm hoặc chép lời. Thành viên trong Space có thể đọc bản chép lời được chia sẻ tại đó.</p>
<h2 id="noi-nha-cung-cap">Nối nhà cung cấp cuộc họp trên máy chủ</h2>
<p>Người vận hành chuẩn bị một workspace Recall.ai. Trong cấu hình của API và worker, đặt <code>MEETING_PROVIDER=recall</code>, <code>MEETING_API_KEY</code>, <code>MEETING_REGION</code> cùng <code>MEETING_WEBHOOK_SECRET</code> của workspace. Dùng <code>MEETING_WEBHOOK_SIGNATURE=svix</code> nếu workspace dùng chữ ký Svix. Kiểm tra gói và phí ghi âm, chép lời của nhà cung cấp.</p>
<p>Trong workspace của nhà cung cấp, đặt địa chỉ nhận sự kiện thành <code>/api/meetings/events</code> trên địa chỉ API HTTPS công khai. Đăng ký các sự kiện trạng thái bot cùng <code>recording.done</code>, <code>recording.failed</code>, <code>transcript.done</code> và <code>transcript.failed</code>. Nạp cấu hình mới cho hai dịch vụ, rồi bật cho Space cần dùng.</p>
<h2 id="bat-cho-space">Bật tính năng cho một Space</h2>
<ol>
<li>Nhờ người vận hành thêm ID của Space vào <code>MEETING_SPACE_IDS</code> trên API và worker rồi nạp lại cấu hình. Tách nhiều ID bằng dấu phẩy. Giá trị <code>*</code> bật cho mọi Space, kể cả Space tạo sau.</li>
<li>Mở cuộc trò chuyện với bot trong Space đã bật, chọn <strong>Cuộc họp</strong> rồi dùng <strong>Tham gia bằng liên kết</strong>. Dán liên kết người tham dự của cuộc gọi Google Meet, Zoom hoặc Microsoft Teams.</li>
<li>Nếu phòng họp có phòng chờ, chấp nhận bot và cấp quyền ghi theo yêu cầu của nền tảng. Mở lại <strong>Cuộc họp</strong> để kiểm tra kết quả.</li>
</ol>
<h2 id="noi-lich">Kết nối Google Calendar với bot</h2>
<ol>
<li>Người vận hành tạo OAuth client web trong Google và bật Google Calendar API. Đăng ký <code>/api/meetings/calendar/oauth/callback</code> trên địa chỉ web HTTPS của VNBot. Quyền cần cấp là đọc sự kiện lịch và đọc email tài khoản.</li>
<li>Điền <code>MEETING_CALENDAR_CLIENT_ID</code>, <code>MEETING_CALENDAR_CLIENT_SECRET</code> và cùng một <code>MEETING_SIGNING_KEY</code> chuyên dùng trên API và worker. Đăng ký <code>calendar.update</code> và <code>calendar.sync_events</code> vào <code>/api/meetings/calendar/webhook</code> trên địa chỉ API công khai của VNBot. Nếu dùng khóa ký riêng cho địa chỉ lịch, đặt <code>MEETING_CALENDAR_WEBHOOK_SECRET</code>.</li>
<li>Sau khi người vận hành nạp cấu hình, mở <strong>Cuộc họp</strong> của bot. Trong <strong>Tự động tham gia cuộc họp trong lịch</strong>, bấm <strong>Kết nối lịch</strong>, đăng nhập và chọn một cuộc họp hoặc cả chuỗi lặp. Trên desktop, đăng nhập mở trong trình duyệt và cần địa chỉ web HTTPS công khai. Quay lại VNBot sau khi cấp quyền.</li>
<li>Kiểm tra sự kiện hiện <strong>Đã lên lịch</strong>. Khi tổ chức cuộc gọi, cho bot vào phòng chờ và cấp quyền ghi nếu được hỏi.</li>
</ol>
</article><footer class="docs-pager"><a href="/help/gui-plugin/"><span>Trước</span>Gửi và xét duyệt tiện ích mở rộng</a><a class="docs-pager__next" href="/help/co-gi-moi/"><span>Sau</span>Có gì mới trong VNBot</a></footer><p><a href="/help/cuoc-hop.md">Xem Markdown</a></p></main></div></body></html>`],
  ["/help/cuoc-hop.md", `# Cho bot tham gia cuộc họp

Xin phép người tham gia trước khi để bot ghi âm hoặc chép lời. Thành viên trong Space có thể đọc bản chép lời được chia sẻ tại đó.

<h2 id="noi-nha-cung-cap">Nối nhà cung cấp cuộc họp trên máy chủ</h2>

Người vận hành chuẩn bị một workspace Recall.ai. Trong cấu hình của API và worker, đặt \`MEETING_PROVIDER=recall\`, \`MEETING_API_KEY\`, \`MEETING_REGION\` cùng \`MEETING_WEBHOOK_SECRET\` của workspace. Dùng \`MEETING_WEBHOOK_SIGNATURE=svix\` nếu workspace dùng chữ ký Svix. Kiểm tra gói và phí ghi âm, chép lời của nhà cung cấp.

Trong workspace của nhà cung cấp, đặt địa chỉ nhận sự kiện thành \`/api/meetings/events\` trên địa chỉ API HTTPS công khai. Đăng ký các sự kiện trạng thái bot cùng \`recording.done\`, \`recording.failed\`, \`transcript.done\` và \`transcript.failed\`. Nạp cấu hình mới cho hai dịch vụ, rồi bật cho Space cần dùng.

<h2 id="bat-cho-space">Bật tính năng cho một Space</h2>

1. Nhờ người vận hành thêm ID của Space vào \`MEETING_SPACE_IDS\` trên API và worker rồi nạp lại cấu hình. Tách nhiều ID bằng dấu phẩy. Giá trị \`*\` bật cho mọi Space, kể cả Space tạo sau.
2. Mở cuộc trò chuyện với bot trong Space đã bật, chọn **Cuộc họp** rồi dùng **Tham gia bằng liên kết**. Dán liên kết người tham dự của cuộc gọi Google Meet, Zoom hoặc Microsoft Teams.
3. Nếu phòng họp có phòng chờ, chấp nhận bot và cấp quyền ghi theo yêu cầu của nền tảng. Mở lại **Cuộc họp** để kiểm tra kết quả.

<h2 id="noi-lich">Kết nối Google Calendar với bot</h2>

1. Người vận hành tạo OAuth client web trong Google và bật Google Calendar API. Đăng ký \`/api/meetings/calendar/oauth/callback\` trên địa chỉ web HTTPS của VNBot. Quyền cần cấp là đọc sự kiện lịch và đọc email tài khoản.
2. Điền \`MEETING_CALENDAR_CLIENT_ID\`, \`MEETING_CALENDAR_CLIENT_SECRET\` và cùng một \`MEETING_SIGNING_KEY\` chuyên dùng trên API và worker. Đăng ký \`calendar.update\` và \`calendar.sync_events\` vào \`/api/meetings/calendar/webhook\` trên địa chỉ API công khai của VNBot. Nếu dùng khóa ký riêng cho địa chỉ lịch, đặt \`MEETING_CALENDAR_WEBHOOK_SECRET\`.
3. Sau khi người vận hành nạp cấu hình, mở **Cuộc họp** của bot. Trong **Tự động tham gia cuộc họp trong lịch**, bấm **Kết nối lịch**, đăng nhập và chọn một cuộc họp hoặc cả chuỗi lặp. Trên desktop, đăng nhập mở trong trình duyệt và cần địa chỉ web HTTPS công khai. Quay lại VNBot sau khi cấp quyền.
4. Kiểm tra sự kiện hiện **Đã lên lịch**. Khi tổ chức cuộc gọi, cho bot vào phòng chờ và cấp quyền ghi nếu được hỏi.
`],
  ["/help/gui-plugin/index.html", `<!DOCTYPE html><html lang="vi" data-astro-cid-q5a3y3ti><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Gửi và xét duyệt tiện ích mở rộng | VNBot</title><meta name="description" content="Chuẩn bị một tiện ích mở rộng chạy được trong VNBot và chỉ dùng dữ liệu mẫu khi kiểm thử."><meta name="robots" content="index, follow"><link rel="canonical" href="https://vnbot.run/help/gui-plugin/"><link rel="alternate" type="text/markdown" href="/help/gui-plugin.md"><meta property="og:title" content="Gửi và xét duyệt tiện ích mở rộng | VNBot"><meta property="og:description" content="Chuẩn bị một tiện ích mở rộng chạy được trong VNBot và chỉ dùng dữ liệu mẫu khi kiểm thử."><meta property="og:url" content="https://vnbot.run/help/gui-plugin/"><meta property="og:type" content="article"><meta property="og:site_name" content="VNBot"><meta property="og:locale" content="vi_VN"><link rel="stylesheet" href="/help-assets/global.B96qEQcJ.css"><style>body,body .docs-prose h3{font-family:Geist,Aeonik,ui-sans-serif,system-ui,sans-serif}.vnbot-help-bar[data-astro-cid-q5a3y3ti]{border-bottom:1px solid var(--line);background:var(--page);height:57px;color:var(--ink);align-items:center;gap:16px;padding:0 24px;display:flex}.vnbot-help-bar[data-astro-cid-q5a3y3ti] a[data-astro-cid-q5a3y3ti]{color:inherit;font-weight:500;text-decoration:none}.vnbot-help-bar[data-astro-cid-q5a3y3ti] span[data-astro-cid-q5a3y3ti]{color:var(--muted)}.vnbot-help-bar[data-astro-cid-q5a3y3ti] a[data-astro-cid-q5a3y3ti]:last-child{margin-left:auto}
</style></head><body data-astro-cid-q5a3y3ti><a class="skip-link" href="#main" data-astro-cid-q5a3y3ti>Tới nội dung</a><header class="vnbot-help-bar" data-astro-cid-q5a3y3ti><a href="/help/" data-astro-cid-q5a3y3ti>VNBot</a><span data-astro-cid-q5a3y3ti>Hướng dẫn</span><a href="https://vnbot.run" data-astro-cid-q5a3y3ti>vnbot.run</a></header><div class="docs-shell docs" data-astro-cid-q5a3y3ti><nav class="docs-nav docs-nav--desktop" aria-label="Hướng dẫn VNBot"><div class="docs-nav__section"><ul><li><a href="/help/">Mục lục</a></li></ul></div><div class="docs-nav__section"><p>Người đang dùng</p><ul><li><a href="/help/vnbot-la-gi/">VNBot là gì</a></li><li><a href="/help/bat-dau/">Bắt đầu trong cuộc chat</a></li><li><a href="/help/mo-hinh/">Nối mô hình</a></li><li><a href="/help/ket-noi-ung-dung/">Kết nối ứng dụng</a></li><li><a href="/help/telegram/">Telegram</a></li><li><a href="/help/may-tinh/">Máy tính của bot</a></li><li><a href="/help/quy-trinh/">Đặt việc tự chạy</a></li><li><a href="/help/giong-noi/">Giọng nói</a></li><li><a href="/help/space-moi/">Không gian và lời mời</a></li><li><a href="/help/ket-noi-tu-xa/">Kết nối từ xa</a></li><li><a href="/help/tai-khoan/">Tài khoản</a></li><li><a href="/help/khi-gap-loi/">Khi gặp lỗi</a></li><li><a href="/help/plugin-va-ky-nang/">Tiện ích mở rộng và kỹ năng</a></li><li><a href="/help/gui-plugin/" aria-current="page">Gửi và xét duyệt tiện ích mở rộng</a></li><li><a href="/help/cuoc-hop/">Cho bot tham gia cuộc họp</a></li><li><a href="/help/co-gi-moi/">Có gì mới trong VNBot</a></li><li><a href="/help/may-tinh-docker/">Cài Docker cho máy tính của bot</a></li></ul></div><div class="docs-nav__section"><p>Người quản trị máy</p><ul><li><a href="/help/quan-tri/">Dành cho người quản trị</a></li><li><a href="/help/tai-khoan-may-chu/">Tài khoản trên máy chủ của bạn</a></li><li><a href="/help/nang-cap/">Nâng cấp VNBot và giữ dữ liệu</a></li><li><a href="/help/chat-may-chu/">Kết nối ứng dụng trò chuyện cho máy chủ</a></li><li><a href="/help/oauth-mcp/">Đăng nhập một máy chủ MCP bằng OAuth</a></li></ul></div></nav><details class="docs-menu"><summary>Mục lục</summary><nav class="docs-nav" aria-label="Hướng dẫn VNBot"><div class="docs-nav__section"><ul><li><a href="/help/">Mục lục</a></li></ul></div><div class="docs-nav__section"><p>Người đang dùng</p><ul><li><a href="/help/vnbot-la-gi/">VNBot là gì</a></li><li><a href="/help/bat-dau/">Bắt đầu trong cuộc chat</a></li><li><a href="/help/mo-hinh/">Nối mô hình</a></li><li><a href="/help/ket-noi-ung-dung/">Kết nối ứng dụng</a></li><li><a href="/help/telegram/">Telegram</a></li><li><a href="/help/may-tinh/">Máy tính của bot</a></li><li><a href="/help/quy-trinh/">Đặt việc tự chạy</a></li><li><a href="/help/giong-noi/">Giọng nói</a></li><li><a href="/help/space-moi/">Không gian và lời mời</a></li><li><a href="/help/ket-noi-tu-xa/">Kết nối từ xa</a></li><li><a href="/help/tai-khoan/">Tài khoản</a></li><li><a href="/help/khi-gap-loi/">Khi gặp lỗi</a></li><li><a href="/help/plugin-va-ky-nang/">Tiện ích mở rộng và kỹ năng</a></li><li><a href="/help/gui-plugin/" aria-current="page">Gửi và xét duyệt tiện ích mở rộng</a></li><li><a href="/help/cuoc-hop/">Cho bot tham gia cuộc họp</a></li><li><a href="/help/co-gi-moi/">Có gì mới trong VNBot</a></li><li><a href="/help/may-tinh-docker/">Cài Docker cho máy tính của bot</a></li></ul></div><div class="docs-nav__section"><p>Người quản trị máy</p><ul><li><a href="/help/quan-tri/">Dành cho người quản trị</a></li><li><a href="/help/tai-khoan-may-chu/">Tài khoản trên máy chủ của bạn</a></li><li><a href="/help/nang-cap/">Nâng cấp VNBot và giữ dữ liệu</a></li><li><a href="/help/chat-may-chu/">Kết nối ứng dụng trò chuyện cho máy chủ</a></li><li><a href="/help/oauth-mcp/">Đăng nhập một máy chủ MCP bằng OAuth</a></li></ul></div></nav></details><main id="main" class="docs-main"><article class="docs-prose"><h1 id="gửi-và-xét-duyệt-tiện-ích-mở-rộng">Gửi và xét duyệt tiện ích mở rộng</h1>
<p>Chuẩn bị một tiện ích mở rộng chạy được trong VNBot và chỉ dùng dữ liệu mẫu khi kiểm thử.</p>
<h2 id="xet-duyet">Xét duyệt đề xuất và yêu cầu nhận trang</h2>
<p>Trong danh sách xét duyệt của máy chủ, mở thẻ <strong>Đang chờ</strong>. Đối chiếu tên, địa chỉ kho mã, trang web và hướng dẫn kiểm thử với thông tin trong đề xuất. Với yêu cầu liên quan đến một trang tích hợp, dùng mã định danh hiện trong đề xuất để đối chiếu hồ sơ. Nếu thiếu thông tin để xác minh, có thể để lại đề xuất chờ xử lý.</p>
<p>Bấm <strong>Phê duyệt</strong> hoặc <strong>Từ chối</strong> đối với đề xuất tiện ích. Với yêu cầu nhận trang, dùng <strong>Duyệt yêu cầu nhận</strong> hoặc <strong>Từ chối yêu cầu nhận</strong>. Khi từ chối, nêu lý do cụ thể để người gửi biết cần sửa gì.</p>
<h2 id="gui-xet-duyet">Gửi tiện ích cho kho VNBot</h2>
<p><a href="/help/plugin-va-ky-nang/#nhap-plugin">Nhập và thử tiện ích trong VNBot</a> trước. Chuẩn bị địa chỉ kho GitHub công khai, địa chỉ logo, mô tả việc tiện ích giải quyết và cách kiểm thử. Sau khi điền biểu mẫu, xác nhận đã thử và gửi xét duyệt. Kết quả xét duyệt được gửi qua email.</p>
<form class="plugin-form" action="https://app.vnbot.run/api/v1/plugin-submissions" data-plugin-form data-failure="Chưa gửi được đề xuất. Vui lòng thử lại." novalidate><label><span>Email</span><input name="email" type="email" placeholder="you@acme.com" required></label><label><span>Tên plugin</span><input name="name" type="text" placeholder="Acme" required></label><label><span>Trang web</span><input name="website" type="text" inputmode="url" placeholder="https://acme.com"></label><label><span>Đường dẫn logo</span><input name="logo" type="text" inputmode="url" placeholder="https://acme.com/logo.svg" required></label><label><span>Kho mã GitHub</span><input name="source" type="text" inputmode="url" placeholder="https://github.com/acme/plugin" required></label><label><span>Mô tả</span><textarea name="description" rows="3" placeholder="Plugin giúp người dùng làm việc gì?" required></textarea></label><label><span>Hướng dẫn kiểm thử</span><textarea name="testing" rows="3" placeholder="Cách thử trong VNBot với dữ liệu giả, không dùng khóa thật" required></textarea></label><label class="plugin-form__check"><input name="tested" type="checkbox" required><span>Tôi đã thử plugin này trong VNBot và xác nhận hoạt động</span></label><p class="plugin-form__error" role="alert" data-plugin-error hidden></p><button class="button button--primary" type="submit">Gửi xét duyệt</button></form><p class="plugin-form__done" role="status" data-plugin-done hidden>Đã nhận đề xuất. Kết quả xét duyệt sẽ được gửi qua email.</p><script type="module">var e=document.querySelector(\`[data-plugin-form]\`),t=document.querySelector(\`[data-plugin-error]\`),n=document.querySelector(\`[data-plugin-done]\`),r=t=>e?.querySelector(\`[name="\${t}"]\`)??null;function i(){if(e&&t){for(let t of e.querySelectorAll(\`[data-field-error]\`))t.remove();for(let t of e.querySelectorAll(\`[aria-invalid]\`))t.removeAttribute(\`aria-invalid\`),t.removeAttribute(\`aria-describedby\`);t.hidden=!0}}function a(e){if(!t)return;let n=[],i=null;for(let t of e){let e=r(t.field),a=e?.closest(\`label\`);if(!e||!a){n.push(t.message);continue}if(e.hasAttribute(\`aria-invalid\`))continue;let o=document.createElement(\`p\`);o.id=\`\${t.field}-error\`,o.className=\`plugin-form__error plugin-form__error--field\`,o.dataset.fieldError=\`\`,o.textContent=t.message,a.after(o),e.setAttribute(\`aria-invalid\`,\`true\`),e.setAttribute(\`aria-describedby\`,o.id),i??=e}n.length&&(t.textContent=n.join(\`. \`),t.hidden=!1),i?.focus()}e?.addEventListener(\`input\`,e=>{let t=e.target;t.hasAttribute(\`aria-invalid\`)&&(document.getElementById(t.getAttribute(\`aria-describedby\`)??\`\`)?.remove(),t.removeAttribute(\`aria-invalid\`),t.removeAttribute(\`aria-describedby\`))}),e?.addEventListener(\`submit\`,async r=>{if(r.preventDefault(),!t||!n)return;i();let o=e.dataset.failure||\`Could not submit. Try again.\`,s=[...e.elements].filter(e=>e instanceof HTMLInputElement||e instanceof HTMLTextAreaElement),c=s.filter(e=>!e.validity.valid);if(c.length){a(c.map(e=>({field:e.name,message:e.validationMessage})));return}let l=Object.fromEntries(s.filter(e=>e.type===\`checkbox\`?e.checked:e.value).map(e=>[e.name,e.type===\`checkbox\`||e.value])),u=e.querySelector(\`button\`);u&&(u.disabled=!0);try{let t=await fetch(e.action,{method:\`POST\`,headers:{"content-type":\`application/json\`},body:JSON.stringify(l)});if(t.ok){e.hidden=!0,n.hidden=!1;return}let r=await t.json().catch(()=>({}));a(r.issues??[{field:\`\`,message:r.error??o}])}catch{a([{field:\`\`,message:o}])}finally{u&&(u.disabled=!1)}});</script></article><footer class="docs-pager"><a href="/help/plugin-va-ky-nang/"><span>Trước</span>Tiện ích mở rộng và kỹ năng</a><a class="docs-pager__next" href="/help/cuoc-hop/"><span>Sau</span>Cho bot tham gia cuộc họp</a></footer><p><a href="/help/gui-plugin.md">Xem Markdown</a></p></main></div></body></html>`],
  ["/help/gui-plugin.md", `# Gửi và xét duyệt tiện ích mở rộng

Chuẩn bị một tiện ích mở rộng chạy được trong VNBot và chỉ dùng dữ liệu mẫu khi kiểm thử.

<h2 id="xet-duyet">Xét duyệt đề xuất và yêu cầu nhận trang</h2>

Trong danh sách xét duyệt của máy chủ, mở thẻ **Đang chờ**. Đối chiếu tên, địa chỉ kho mã, trang web và hướng dẫn kiểm thử với thông tin trong đề xuất. Với yêu cầu liên quan đến một trang tích hợp, dùng mã định danh hiện trong đề xuất để đối chiếu hồ sơ. Nếu thiếu thông tin để xác minh, có thể để lại đề xuất chờ xử lý.

Bấm **Phê duyệt** hoặc **Từ chối** đối với đề xuất tiện ích. Với yêu cầu nhận trang, dùng **Duyệt yêu cầu nhận** hoặc **Từ chối yêu cầu nhận**. Khi từ chối, nêu lý do cụ thể để người gửi biết cần sửa gì.

<h2 id="gui-xet-duyet">Gửi tiện ích cho kho VNBot</h2>

[Nhập và thử tiện ích trong VNBot](/help/plugin-va-ky-nang/#nhap-plugin) trước. Chuẩn bị địa chỉ kho GitHub công khai, địa chỉ logo, mô tả việc tiện ích giải quyết và cách kiểm thử. Sau khi điền biểu mẫu, xác nhận đã thử và gửi xét duyệt. Kết quả xét duyệt được gửi qua email.
`],
  ["/help/may-tinh-docker/index.html", `<!DOCTYPE html><html lang="vi" data-astro-cid-q5a3y3ti><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Cài Docker cho máy tính của bot | VNBot</title><meta name="description" content="Chuẩn bị Docker khi máy tính riêng của bot chưa sẵn sàng."><meta name="robots" content="index, follow"><link rel="canonical" href="https://vnbot.run/help/may-tinh-docker/"><link rel="alternate" type="text/markdown" href="/help/may-tinh-docker.md"><meta property="og:title" content="Cài Docker cho máy tính của bot | VNBot"><meta property="og:description" content="Chuẩn bị Docker khi máy tính riêng của bot chưa sẵn sàng."><meta property="og:url" content="https://vnbot.run/help/may-tinh-docker/"><meta property="og:type" content="article"><meta property="og:site_name" content="VNBot"><meta property="og:locale" content="vi_VN"><link rel="stylesheet" href="/help-assets/global.B96qEQcJ.css"><style>body,body .docs-prose h3{font-family:Geist,Aeonik,ui-sans-serif,system-ui,sans-serif}.vnbot-help-bar[data-astro-cid-q5a3y3ti]{border-bottom:1px solid var(--line);background:var(--page);height:57px;color:var(--ink);align-items:center;gap:16px;padding:0 24px;display:flex}.vnbot-help-bar[data-astro-cid-q5a3y3ti] a[data-astro-cid-q5a3y3ti]{color:inherit;font-weight:500;text-decoration:none}.vnbot-help-bar[data-astro-cid-q5a3y3ti] span[data-astro-cid-q5a3y3ti]{color:var(--muted)}.vnbot-help-bar[data-astro-cid-q5a3y3ti] a[data-astro-cid-q5a3y3ti]:last-child{margin-left:auto}
</style></head><body data-astro-cid-q5a3y3ti><a class="skip-link" href="#main" data-astro-cid-q5a3y3ti>Tới nội dung</a><header class="vnbot-help-bar" data-astro-cid-q5a3y3ti><a href="/help/" data-astro-cid-q5a3y3ti>VNBot</a><span data-astro-cid-q5a3y3ti>Hướng dẫn</span><a href="https://vnbot.run" data-astro-cid-q5a3y3ti>vnbot.run</a></header><div class="docs-shell docs" data-astro-cid-q5a3y3ti><nav class="docs-nav docs-nav--desktop" aria-label="Hướng dẫn VNBot"><div class="docs-nav__section"><ul><li><a href="/help/">Mục lục</a></li></ul></div><div class="docs-nav__section"><p>Người đang dùng</p><ul><li><a href="/help/vnbot-la-gi/">VNBot là gì</a></li><li><a href="/help/bat-dau/">Bắt đầu trong cuộc chat</a></li><li><a href="/help/mo-hinh/">Nối mô hình</a></li><li><a href="/help/ket-noi-ung-dung/">Kết nối ứng dụng</a></li><li><a href="/help/telegram/">Telegram</a></li><li><a href="/help/may-tinh/">Máy tính của bot</a></li><li><a href="/help/quy-trinh/">Đặt việc tự chạy</a></li><li><a href="/help/giong-noi/">Giọng nói</a></li><li><a href="/help/space-moi/">Không gian và lời mời</a></li><li><a href="/help/ket-noi-tu-xa/">Kết nối từ xa</a></li><li><a href="/help/tai-khoan/">Tài khoản</a></li><li><a href="/help/khi-gap-loi/">Khi gặp lỗi</a></li><li><a href="/help/plugin-va-ky-nang/">Tiện ích mở rộng và kỹ năng</a></li><li><a href="/help/gui-plugin/">Gửi và xét duyệt tiện ích mở rộng</a></li><li><a href="/help/cuoc-hop/">Cho bot tham gia cuộc họp</a></li><li><a href="/help/co-gi-moi/">Có gì mới trong VNBot</a></li><li><a href="/help/may-tinh-docker/" aria-current="page">Cài Docker cho máy tính của bot</a></li></ul></div><div class="docs-nav__section"><p>Người quản trị máy</p><ul><li><a href="/help/quan-tri/">Dành cho người quản trị</a></li><li><a href="/help/tai-khoan-may-chu/">Tài khoản trên máy chủ của bạn</a></li><li><a href="/help/nang-cap/">Nâng cấp VNBot và giữ dữ liệu</a></li><li><a href="/help/chat-may-chu/">Kết nối ứng dụng trò chuyện cho máy chủ</a></li><li><a href="/help/oauth-mcp/">Đăng nhập một máy chủ MCP bằng OAuth</a></li></ul></div></nav><details class="docs-menu"><summary>Mục lục</summary><nav class="docs-nav" aria-label="Hướng dẫn VNBot"><div class="docs-nav__section"><ul><li><a href="/help/">Mục lục</a></li></ul></div><div class="docs-nav__section"><p>Người đang dùng</p><ul><li><a href="/help/vnbot-la-gi/">VNBot là gì</a></li><li><a href="/help/bat-dau/">Bắt đầu trong cuộc chat</a></li><li><a href="/help/mo-hinh/">Nối mô hình</a></li><li><a href="/help/ket-noi-ung-dung/">Kết nối ứng dụng</a></li><li><a href="/help/telegram/">Telegram</a></li><li><a href="/help/may-tinh/">Máy tính của bot</a></li><li><a href="/help/quy-trinh/">Đặt việc tự chạy</a></li><li><a href="/help/giong-noi/">Giọng nói</a></li><li><a href="/help/space-moi/">Không gian và lời mời</a></li><li><a href="/help/ket-noi-tu-xa/">Kết nối từ xa</a></li><li><a href="/help/tai-khoan/">Tài khoản</a></li><li><a href="/help/khi-gap-loi/">Khi gặp lỗi</a></li><li><a href="/help/plugin-va-ky-nang/">Tiện ích mở rộng và kỹ năng</a></li><li><a href="/help/gui-plugin/">Gửi và xét duyệt tiện ích mở rộng</a></li><li><a href="/help/cuoc-hop/">Cho bot tham gia cuộc họp</a></li><li><a href="/help/co-gi-moi/">Có gì mới trong VNBot</a></li><li><a href="/help/may-tinh-docker/" aria-current="page">Cài Docker cho máy tính của bot</a></li></ul></div><div class="docs-nav__section"><p>Người quản trị máy</p><ul><li><a href="/help/quan-tri/">Dành cho người quản trị</a></li><li><a href="/help/tai-khoan-may-chu/">Tài khoản trên máy chủ của bạn</a></li><li><a href="/help/nang-cap/">Nâng cấp VNBot và giữ dữ liệu</a></li><li><a href="/help/chat-may-chu/">Kết nối ứng dụng trò chuyện cho máy chủ</a></li><li><a href="/help/oauth-mcp/">Đăng nhập một máy chủ MCP bằng OAuth</a></li></ul></div></nav></details><main id="main" class="docs-main"><article class="docs-prose"><h1 id="cài-docker-cho-máy-tính-của-bot">Cài Docker cho máy tính của bot</h1>
<h2 id="cai-docker">Khi VNBot báo chưa cài Docker</h2>
<p>Máy tính riêng của bot cần Docker chạy trên máy đặt VNBot. Nếu bạn đang dùng VNBot từ xa, nhờ người vận hành máy đó kiểm tra.</p>
<ol>
<li>
<p>Trên Windows hoặc macOS, <a href="https://www.docker.com/products/docker-desktop/">tải Docker Desktop từ Docker</a> rồi mở Docker Desktop. Trên Ubuntu hoặc Debian, mở cửa sổ dòng lệnh và chạy lệnh VNBot hiển thị.</p>
<pre class="astro-code github-dark" style="background-color:#24292e;color:#e1e4e8; overflow-x: auto;" tabindex="0" data-language="sh"><code><span class="line"><span style="color:#B392F0">sudo</span><span style="color:#9ECBFF"> apt</span><span style="color:#9ECBFF"> update</span><span style="color:#E1E4E8"> &amp;&amp; </span><span style="color:#B392F0">sudo</span><span style="color:#9ECBFF"> apt</span><span style="color:#9ECBFF"> install</span><span style="color:#9ECBFF"> docker.io</span></span></code></pre>
</li>
<li>
<p>Nếu VNBot báo tài khoản Linux chưa có quyền dùng Docker, nhờ người quản trị máy cấp quyền cho tài khoản đang chạy VNBot. Đăng xuất khỏi hệ điều hành rồi đăng nhập lại để quyền mới có hiệu lực. Chỉ cấp quyền Docker cho tài khoản bạn tin cậy.</p>
</li>
<li>
<p>Quay lại VNBot và bấm <strong>Khởi động lại và thử lại</strong> nếu nút này đang hiển thị.</p>
</li>
</ol>
</article><footer class="docs-pager"><a href="/help/co-gi-moi/"><span>Trước</span>Có gì mới trong VNBot</a><a class="docs-pager__next" href="/help/quan-tri/"><span>Sau</span>Dành cho người quản trị</a></footer><p><a href="/help/may-tinh-docker.md">Xem Markdown</a></p></main></div></body></html>`],
  ["/help/may-tinh-docker.md", `# Cài Docker cho máy tính của bot

<h2 id="cai-docker">Khi VNBot báo chưa cài Docker</h2>

Máy tính riêng của bot cần Docker chạy trên máy đặt VNBot. Nếu bạn đang dùng VNBot từ xa, nhờ người vận hành máy đó kiểm tra.

1. Trên Windows hoặc macOS, [tải Docker Desktop từ Docker](https://www.docker.com/products/docker-desktop/) rồi mở Docker Desktop. Trên Ubuntu hoặc Debian, mở cửa sổ dòng lệnh và chạy lệnh VNBot hiển thị.

   \`\`\`sh
   sudo apt update && sudo apt install docker.io
   \`\`\`

2. Nếu VNBot báo tài khoản Linux chưa có quyền dùng Docker, nhờ người quản trị máy cấp quyền cho tài khoản đang chạy VNBot. Đăng xuất khỏi hệ điều hành rồi đăng nhập lại để quyền mới có hiệu lực. Chỉ cấp quyền Docker cho tài khoản bạn tin cậy.
3. Quay lại VNBot và bấm **Khởi động lại và thử lại** nếu nút này đang hiển thị.
`],
  ["/help/nang-cap/index.html", `<!DOCTYPE html><html lang="vi" data-astro-cid-q5a3y3ti><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Nâng cấp VNBot và giữ dữ liệu | VNBot</title><meta name="description" content="Cập nhật trên máy đang giữ bot, cuộc trò chuyện và tệp. Nếu bạn đang nối tới máy khác, người vận hành máy đó cần thực hiện các bước dành cho máy chủ."><meta name="robots" content="index, follow"><link rel="canonical" href="https://vnbot.run/help/nang-cap/"><link rel="alternate" type="text/markdown" href="/help/nang-cap.md"><meta property="og:title" content="Nâng cấp VNBot và giữ dữ liệu | VNBot"><meta property="og:description" content="Cập nhật trên máy đang giữ bot, cuộc trò chuyện và tệp. Nếu bạn đang nối tới máy khác, người vận hành máy đó cần thực hiện các bước dành cho máy chủ."><meta property="og:url" content="https://vnbot.run/help/nang-cap/"><meta property="og:type" content="article"><meta property="og:site_name" content="VNBot"><meta property="og:locale" content="vi_VN"><link rel="stylesheet" href="/help-assets/global.B96qEQcJ.css"><style>body,body .docs-prose h3{font-family:Geist,Aeonik,ui-sans-serif,system-ui,sans-serif}.vnbot-help-bar[data-astro-cid-q5a3y3ti]{border-bottom:1px solid var(--line);background:var(--page);height:57px;color:var(--ink);align-items:center;gap:16px;padding:0 24px;display:flex}.vnbot-help-bar[data-astro-cid-q5a3y3ti] a[data-astro-cid-q5a3y3ti]{color:inherit;font-weight:500;text-decoration:none}.vnbot-help-bar[data-astro-cid-q5a3y3ti] span[data-astro-cid-q5a3y3ti]{color:var(--muted)}.vnbot-help-bar[data-astro-cid-q5a3y3ti] a[data-astro-cid-q5a3y3ti]:last-child{margin-left:auto}
</style></head><body data-astro-cid-q5a3y3ti><a class="skip-link" href="#main" data-astro-cid-q5a3y3ti>Tới nội dung</a><header class="vnbot-help-bar" data-astro-cid-q5a3y3ti><a href="/help/" data-astro-cid-q5a3y3ti>VNBot</a><span data-astro-cid-q5a3y3ti>Hướng dẫn</span><a href="https://vnbot.run" data-astro-cid-q5a3y3ti>vnbot.run</a></header><div class="docs-shell docs" data-astro-cid-q5a3y3ti><nav class="docs-nav docs-nav--desktop" aria-label="Hướng dẫn VNBot"><div class="docs-nav__section"><ul><li><a href="/help/">Mục lục</a></li></ul></div><div class="docs-nav__section"><p>Người đang dùng</p><ul><li><a href="/help/vnbot-la-gi/">VNBot là gì</a></li><li><a href="/help/bat-dau/">Bắt đầu trong cuộc chat</a></li><li><a href="/help/mo-hinh/">Nối mô hình</a></li><li><a href="/help/ket-noi-ung-dung/">Kết nối ứng dụng</a></li><li><a href="/help/telegram/">Telegram</a></li><li><a href="/help/may-tinh/">Máy tính của bot</a></li><li><a href="/help/quy-trinh/">Đặt việc tự chạy</a></li><li><a href="/help/giong-noi/">Giọng nói</a></li><li><a href="/help/space-moi/">Không gian và lời mời</a></li><li><a href="/help/ket-noi-tu-xa/">Kết nối từ xa</a></li><li><a href="/help/tai-khoan/">Tài khoản</a></li><li><a href="/help/khi-gap-loi/">Khi gặp lỗi</a></li><li><a href="/help/plugin-va-ky-nang/">Tiện ích mở rộng và kỹ năng</a></li><li><a href="/help/gui-plugin/">Gửi và xét duyệt tiện ích mở rộng</a></li><li><a href="/help/cuoc-hop/">Cho bot tham gia cuộc họp</a></li><li><a href="/help/co-gi-moi/">Có gì mới trong VNBot</a></li><li><a href="/help/may-tinh-docker/">Cài Docker cho máy tính của bot</a></li></ul></div><div class="docs-nav__section"><p>Người quản trị máy</p><ul><li><a href="/help/quan-tri/">Dành cho người quản trị</a></li><li><a href="/help/tai-khoan-may-chu/">Tài khoản trên máy chủ của bạn</a></li><li><a href="/help/nang-cap/" aria-current="page">Nâng cấp VNBot và giữ dữ liệu</a></li><li><a href="/help/chat-may-chu/">Kết nối ứng dụng trò chuyện cho máy chủ</a></li><li><a href="/help/oauth-mcp/">Đăng nhập một máy chủ MCP bằng OAuth</a></li></ul></div></nav><details class="docs-menu"><summary>Mục lục</summary><nav class="docs-nav" aria-label="Hướng dẫn VNBot"><div class="docs-nav__section"><ul><li><a href="/help/">Mục lục</a></li></ul></div><div class="docs-nav__section"><p>Người đang dùng</p><ul><li><a href="/help/vnbot-la-gi/">VNBot là gì</a></li><li><a href="/help/bat-dau/">Bắt đầu trong cuộc chat</a></li><li><a href="/help/mo-hinh/">Nối mô hình</a></li><li><a href="/help/ket-noi-ung-dung/">Kết nối ứng dụng</a></li><li><a href="/help/telegram/">Telegram</a></li><li><a href="/help/may-tinh/">Máy tính của bot</a></li><li><a href="/help/quy-trinh/">Đặt việc tự chạy</a></li><li><a href="/help/giong-noi/">Giọng nói</a></li><li><a href="/help/space-moi/">Không gian và lời mời</a></li><li><a href="/help/ket-noi-tu-xa/">Kết nối từ xa</a></li><li><a href="/help/tai-khoan/">Tài khoản</a></li><li><a href="/help/khi-gap-loi/">Khi gặp lỗi</a></li><li><a href="/help/plugin-va-ky-nang/">Tiện ích mở rộng và kỹ năng</a></li><li><a href="/help/gui-plugin/">Gửi và xét duyệt tiện ích mở rộng</a></li><li><a href="/help/cuoc-hop/">Cho bot tham gia cuộc họp</a></li><li><a href="/help/co-gi-moi/">Có gì mới trong VNBot</a></li><li><a href="/help/may-tinh-docker/">Cài Docker cho máy tính của bot</a></li></ul></div><div class="docs-nav__section"><p>Người quản trị máy</p><ul><li><a href="/help/quan-tri/">Dành cho người quản trị</a></li><li><a href="/help/tai-khoan-may-chu/">Tài khoản trên máy chủ của bạn</a></li><li><a href="/help/nang-cap/" aria-current="page">Nâng cấp VNBot và giữ dữ liệu</a></li><li><a href="/help/chat-may-chu/">Kết nối ứng dụng trò chuyện cho máy chủ</a></li><li><a href="/help/oauth-mcp/">Đăng nhập một máy chủ MCP bằng OAuth</a></li></ul></div></nav></details><main id="main" class="docs-main"><article class="docs-prose"><h1 id="nâng-cấp-vnbot-và-giữ-dữ-liệu">Nâng cấp VNBot và giữ dữ liệu</h1>
<p>Cập nhật trên máy đang giữ bot, cuộc trò chuyện và tệp. Nếu bạn đang nối tới máy khác, người vận hành máy đó cần thực hiện các bước dành cho máy chủ.</p>
<h2 id="tu-van-hanh">Bắt đầu chạy VNBot trên máy của bạn</h2>
<ol>
<li>Mở <a href="https://app.vnbot.run/tai-app">Tải VNBot</a> và chọn bộ cài theo hệ điều hành của máy sẽ giữ dữ liệu.</li>
<li>Mở VNBot trên máy đó, đăng nhập rồi tạo bot trong Space. Máy này giữ bot, cuộc trò chuyện và tệp của bạn.</li>
<li>Nếu trước đây dùng VNBot Cloud, xem <a href="#chuyen-tu-cloud">cách mang cấu hình bot về máy</a>. Nếu đã cài máy chủ và muốn lên bản mới, xem <a href="#may-chu">cách nâng cấp</a>.</li>
</ol>
<h2 id="chuyen-tu-cloud">Mang cấu hình bot từ Cloud về máy của bạn</h2>
<ol>
<li>Trong màn hình thông báo hết hạn mức máy Cloud, mở nút xuất bot và lưu tệp <code>vnbot.bot.json</code> cho từng bot cần giữ. Tải riêng những tệp làm việc cần lưu trước khi mất quyền truy cập.</li>
<li><a href="#tu-van-hanh">Cài VNBot trên máy của bạn</a>. Khi tạo bot trên máy mới, dùng tệp đã tải để xem lại tên, hướng dẫn và cấu hình. Kết nối lại các dịch vụ mà bot cần.</li>
<li>Kiểm tra bot mới với dữ liệu mẫu. Cuộc trò chuyện, tệp làm việc và trí nhớ vẫn lưu ở máy cũ.</li>
</ol>
<h2 id="may-chu">Nâng cấp máy chủ đang chạy</h2>
<p>Lên lịch lúc ít người dùng. Sao lưu cơ sở dữ liệu, tệp dữ liệu, cấu hình cùng các khóa mã hóa đang dùng. Giữ lại bản cài hoặc thẻ ảnh đang chạy và kiểm tra rằng có thể đọc bản sao lưu trước khi cập nhật.</p>
<h3 id="ubuntu-với-bộ-cài-deb">Ubuntu với bộ cài .deb</h3>
<p>VNBot 0.7.0 cần Ubuntu 24.04 trở lên khi dùng gói .deb của VNBot. Trên máy Linux có giao diện, phần cập nhật cho bản .deb có nút <strong>Tải bộ cài .deb</strong>. Với VPS, lấy bộ cài .deb mới nhất từ <a href="https://app.vnbot.run/tai-app">Tải VNBot</a> rồi chuyển tệp lên máy đang chạy VNBot.</p>
<p>Cài đè gói trên cùng máy, với cùng tài khoản chạy VNBot. Thay tên tệp ví dụ dưới đây bằng tên bộ cài đã tải.</p>
<pre class="astro-code github-dark" style="background-color:#24292e;color:#e1e4e8; overflow-x: auto;" tabindex="0" data-language="sh"><code><span class="line"><span style="color:#B392F0">sudo</span><span style="color:#9ECBFF"> apt</span><span style="color:#9ECBFF"> install</span><span style="color:#9ECBFF"> ./VNBot-moi.deb</span></span></code></pre>
<p>Nếu bản cài chạy qua dịch vụ <code>vnbot</code>, kiểm tra <code>systemctl is-active vnbot</code> và khởi động lại dịch vụ nếu còn chạy bản cũ. Với ứng dụng có cửa sổ, thoát hẳn rồi mở lại. Mở địa chỉ VNBot đang dùng, kiểm tra phiên bản, đăng nhập bằng tài khoản cũ rồi mở lại một cuộc trò chuyện và một tệp đã có.</p>
<h3 id="docker-compose">Docker Compose</h3>
<ol>
<li>Dùng đúng thư mục dự án, tệp <code>.env</code>, danh sách tệp Compose và tên dự án hiện tại để giữ nguyên các ổ dữ liệu. Xem ghi chú của bản mới trước nếu bản cũ dùng một phiên bản chính PostgreSQL khác.</li>
<li>Với bản cài dùng ảnh phát hành, sửa dòng có <code>IMAGE_TAG=</code> trong tệp <code>.env</code> của bản cài thành thẻ đầy đủ của bản muốn cài. Ví dụ dưới đây dùng tệp từ trình cài ảnh. Thêm lại mọi tệp ghi đè của bản cài khi chạy. Với bản tự dựng ảnh <code>local</code>, dùng mã nguồn của bản định cài và chạy <code>up</code> với <code>--build</code> thay cho bước <code>pull</code>.</li>
<li>Đợi API báo khỏe. Kiểm tra bằng tài khoản đang dùng như ở bước dành cho .deb.</li>
</ol>
<pre class="astro-code github-dark" style="background-color:#24292e;color:#e1e4e8; overflow-x: auto;" tabindex="0" data-language="sh"><code><span class="line"><span style="color:#B392F0">docker</span><span style="color:#9ECBFF"> compose</span><span style="color:#79B8FF"> --env-file</span><span style="color:#9ECBFF"> .env</span><span style="color:#79B8FF"> -f</span><span style="color:#9ECBFF"> docker-compose.images.yml</span><span style="color:#9ECBFF"> pull</span><span style="color:#9ECBFF"> api</span><span style="color:#9ECBFF"> worker</span><span style="color:#9ECBFF"> web</span></span>
<span class="line"><span style="color:#B392F0">docker</span><span style="color:#9ECBFF"> compose</span><span style="color:#79B8FF"> --env-file</span><span style="color:#9ECBFF"> .env</span><span style="color:#79B8FF"> -f</span><span style="color:#9ECBFF"> docker-compose.images.yml</span><span style="color:#9ECBFF"> up</span><span style="color:#79B8FF"> -d</span><span style="color:#79B8FF"> --wait</span><span style="color:#79B8FF"> --pull</span><span style="color:#9ECBFF"> never</span><span style="color:#9ECBFF"> api</span><span style="color:#9ECBFF"> worker</span><span style="color:#9ECBFF"> web</span></span></code></pre>
<p>Giữ các ổ dữ liệu Compose. Tránh <code>docker compose down -v</code> vì lệnh đó có thể xóa chúng. Nếu di chuyển dữ liệu thất bại, kiểm tra trạng thái trước khi thử lại. Bật lại ảnh cũ không hoàn tác thay đổi cơ sở dữ liệu. Dùng bản sao lưu tương ứng nếu cần phục hồi về trước lần nâng cấp.</p>
<p>Nếu người vận hành đã bật bộ cập nhật Compose và trang quản trị hiện <strong>Cập nhật máy chủ</strong>, dùng nút đó sau khi sao lưu. VNBot sẽ kiểm tra bản phát hành và báo kết quả trên trang quản trị.</p>
</article><footer class="docs-pager"><a href="/help/tai-khoan-may-chu/"><span>Trước</span>Tài khoản trên máy chủ của bạn</a><a class="docs-pager__next" href="/help/chat-may-chu/"><span>Sau</span>Kết nối ứng dụng trò chuyện cho máy chủ</a></footer><p><a href="/help/nang-cap.md">Xem Markdown</a></p></main></div></body></html>`],
  ["/help/nang-cap.md", `# Nâng cấp VNBot và giữ dữ liệu

Cập nhật trên máy đang giữ bot, cuộc trò chuyện và tệp. Nếu bạn đang nối tới máy khác, người vận hành máy đó cần thực hiện các bước dành cho máy chủ.

<h2 id="tu-van-hanh">Bắt đầu chạy VNBot trên máy của bạn</h2>

1. Mở [Tải VNBot](https://app.vnbot.run/tai-app) và chọn bộ cài theo hệ điều hành của máy sẽ giữ dữ liệu.
2. Mở VNBot trên máy đó, đăng nhập rồi tạo bot trong Space. Máy này giữ bot, cuộc trò chuyện và tệp của bạn.
3. Nếu trước đây dùng VNBot Cloud, xem [cách mang cấu hình bot về máy](#chuyen-tu-cloud). Nếu đã cài máy chủ và muốn lên bản mới, xem [cách nâng cấp](#may-chu).

<h2 id="chuyen-tu-cloud">Mang cấu hình bot từ Cloud về máy của bạn</h2>

1. Trong màn hình thông báo hết hạn mức máy Cloud, mở nút xuất bot và lưu tệp \`vnbot.bot.json\` cho từng bot cần giữ. Tải riêng những tệp làm việc cần lưu trước khi mất quyền truy cập.
2. [Cài VNBot trên máy của bạn](#tu-van-hanh). Khi tạo bot trên máy mới, dùng tệp đã tải để xem lại tên, hướng dẫn và cấu hình. Kết nối lại các dịch vụ mà bot cần.
3. Kiểm tra bot mới với dữ liệu mẫu. Cuộc trò chuyện, tệp làm việc và trí nhớ vẫn lưu ở máy cũ.

<h2 id="may-chu">Nâng cấp máy chủ đang chạy</h2>

Lên lịch lúc ít người dùng. Sao lưu cơ sở dữ liệu, tệp dữ liệu, cấu hình cùng các khóa mã hóa đang dùng. Giữ lại bản cài hoặc thẻ ảnh đang chạy và kiểm tra rằng có thể đọc bản sao lưu trước khi cập nhật.

### Ubuntu với bộ cài .deb

VNBot 0.7.0 cần Ubuntu 24.04 trở lên khi dùng gói .deb của VNBot. Trên máy Linux có giao diện, phần cập nhật cho bản .deb có nút **Tải bộ cài .deb**. Với VPS, lấy bộ cài .deb mới nhất từ [Tải VNBot](https://app.vnbot.run/tai-app) rồi chuyển tệp lên máy đang chạy VNBot.

Cài đè gói trên cùng máy, với cùng tài khoản chạy VNBot. Thay tên tệp ví dụ dưới đây bằng tên bộ cài đã tải.

\`\`\`sh
sudo apt install ./VNBot-moi.deb
\`\`\`

Nếu bản cài chạy qua dịch vụ \`vnbot\`, kiểm tra \`systemctl is-active vnbot\` và khởi động lại dịch vụ nếu còn chạy bản cũ. Với ứng dụng có cửa sổ, thoát hẳn rồi mở lại. Mở địa chỉ VNBot đang dùng, kiểm tra phiên bản, đăng nhập bằng tài khoản cũ rồi mở lại một cuộc trò chuyện và một tệp đã có.

### Docker Compose

1. Dùng đúng thư mục dự án, tệp \`.env\`, danh sách tệp Compose và tên dự án hiện tại để giữ nguyên các ổ dữ liệu. Xem ghi chú của bản mới trước nếu bản cũ dùng một phiên bản chính PostgreSQL khác.
2. Với bản cài dùng ảnh phát hành, sửa dòng có \`IMAGE_TAG=\` trong tệp \`.env\` của bản cài thành thẻ đầy đủ của bản muốn cài. Ví dụ dưới đây dùng tệp từ trình cài ảnh. Thêm lại mọi tệp ghi đè của bản cài khi chạy. Với bản tự dựng ảnh \`local\`, dùng mã nguồn của bản định cài và chạy \`up\` với \`--build\` thay cho bước \`pull\`.
3. Đợi API báo khỏe. Kiểm tra bằng tài khoản đang dùng như ở bước dành cho .deb.

\`\`\`sh
docker compose --env-file .env -f docker-compose.images.yml pull api worker web
docker compose --env-file .env -f docker-compose.images.yml up -d --wait --pull never api worker web
\`\`\`

Giữ các ổ dữ liệu Compose. Tránh \`docker compose down -v\` vì lệnh đó có thể xóa chúng. Nếu di chuyển dữ liệu thất bại, kiểm tra trạng thái trước khi thử lại. Bật lại ảnh cũ không hoàn tác thay đổi cơ sở dữ liệu. Dùng bản sao lưu tương ứng nếu cần phục hồi về trước lần nâng cấp.

Nếu người vận hành đã bật bộ cập nhật Compose và trang quản trị hiện **Cập nhật máy chủ**, dùng nút đó sau khi sao lưu. VNBot sẽ kiểm tra bản phát hành và báo kết quả trên trang quản trị.
`],
  ["/help/oauth-mcp/index.html", `<!DOCTYPE html><html lang="vi" data-astro-cid-q5a3y3ti><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Đăng nhập một máy chủ MCP bằng OAuth | VNBot</title><meta name="description" content="OAuth cho phép bạn đăng nhập vào dịch vụ MCP bằng tài khoản của mình. Một số dịch vụ yêu cầu tạo OAuth client và đăng ký trước địa chỉ mà VNBot nhận kết quả đăng nhập."><meta name="robots" content="index, follow"><link rel="canonical" href="https://vnbot.run/help/oauth-mcp/"><link rel="alternate" type="text/markdown" href="/help/oauth-mcp.md"><meta property="og:title" content="Đăng nhập một máy chủ MCP bằng OAuth | VNBot"><meta property="og:description" content="OAuth cho phép bạn đăng nhập vào dịch vụ MCP bằng tài khoản của mình. Một số dịch vụ yêu cầu tạo OAuth client và đăng ký trước địa chỉ mà VNBot nhận kết quả đăng nhập."><meta property="og:url" content="https://vnbot.run/help/oauth-mcp/"><meta property="og:type" content="article"><meta property="og:site_name" content="VNBot"><meta property="og:locale" content="vi_VN"><link rel="stylesheet" href="/help-assets/global.B96qEQcJ.css"><style>body,body .docs-prose h3{font-family:Geist,Aeonik,ui-sans-serif,system-ui,sans-serif}.vnbot-help-bar[data-astro-cid-q5a3y3ti]{border-bottom:1px solid var(--line);background:var(--page);height:57px;color:var(--ink);align-items:center;gap:16px;padding:0 24px;display:flex}.vnbot-help-bar[data-astro-cid-q5a3y3ti] a[data-astro-cid-q5a3y3ti]{color:inherit;font-weight:500;text-decoration:none}.vnbot-help-bar[data-astro-cid-q5a3y3ti] span[data-astro-cid-q5a3y3ti]{color:var(--muted)}.vnbot-help-bar[data-astro-cid-q5a3y3ti] a[data-astro-cid-q5a3y3ti]:last-child{margin-left:auto}
</style></head><body data-astro-cid-q5a3y3ti><a class="skip-link" href="#main" data-astro-cid-q5a3y3ti>Tới nội dung</a><header class="vnbot-help-bar" data-astro-cid-q5a3y3ti><a href="/help/" data-astro-cid-q5a3y3ti>VNBot</a><span data-astro-cid-q5a3y3ti>Hướng dẫn</span><a href="https://vnbot.run" data-astro-cid-q5a3y3ti>vnbot.run</a></header><div class="docs-shell docs" data-astro-cid-q5a3y3ti><nav class="docs-nav docs-nav--desktop" aria-label="Hướng dẫn VNBot"><div class="docs-nav__section"><ul><li><a href="/help/">Mục lục</a></li></ul></div><div class="docs-nav__section"><p>Người đang dùng</p><ul><li><a href="/help/vnbot-la-gi/">VNBot là gì</a></li><li><a href="/help/bat-dau/">Bắt đầu trong cuộc chat</a></li><li><a href="/help/mo-hinh/">Nối mô hình</a></li><li><a href="/help/ket-noi-ung-dung/">Kết nối ứng dụng</a></li><li><a href="/help/telegram/">Telegram</a></li><li><a href="/help/may-tinh/">Máy tính của bot</a></li><li><a href="/help/quy-trinh/">Đặt việc tự chạy</a></li><li><a href="/help/giong-noi/">Giọng nói</a></li><li><a href="/help/space-moi/">Không gian và lời mời</a></li><li><a href="/help/ket-noi-tu-xa/">Kết nối từ xa</a></li><li><a href="/help/tai-khoan/">Tài khoản</a></li><li><a href="/help/khi-gap-loi/">Khi gặp lỗi</a></li><li><a href="/help/plugin-va-ky-nang/">Tiện ích mở rộng và kỹ năng</a></li><li><a href="/help/gui-plugin/">Gửi và xét duyệt tiện ích mở rộng</a></li><li><a href="/help/cuoc-hop/">Cho bot tham gia cuộc họp</a></li><li><a href="/help/co-gi-moi/">Có gì mới trong VNBot</a></li><li><a href="/help/may-tinh-docker/">Cài Docker cho máy tính của bot</a></li></ul></div><div class="docs-nav__section"><p>Người quản trị máy</p><ul><li><a href="/help/quan-tri/">Dành cho người quản trị</a></li><li><a href="/help/tai-khoan-may-chu/">Tài khoản trên máy chủ của bạn</a></li><li><a href="/help/nang-cap/">Nâng cấp VNBot và giữ dữ liệu</a></li><li><a href="/help/chat-may-chu/">Kết nối ứng dụng trò chuyện cho máy chủ</a></li><li><a href="/help/oauth-mcp/" aria-current="page">Đăng nhập một máy chủ MCP bằng OAuth</a></li></ul></div></nav><details class="docs-menu"><summary>Mục lục</summary><nav class="docs-nav" aria-label="Hướng dẫn VNBot"><div class="docs-nav__section"><ul><li><a href="/help/">Mục lục</a></li></ul></div><div class="docs-nav__section"><p>Người đang dùng</p><ul><li><a href="/help/vnbot-la-gi/">VNBot là gì</a></li><li><a href="/help/bat-dau/">Bắt đầu trong cuộc chat</a></li><li><a href="/help/mo-hinh/">Nối mô hình</a></li><li><a href="/help/ket-noi-ung-dung/">Kết nối ứng dụng</a></li><li><a href="/help/telegram/">Telegram</a></li><li><a href="/help/may-tinh/">Máy tính của bot</a></li><li><a href="/help/quy-trinh/">Đặt việc tự chạy</a></li><li><a href="/help/giong-noi/">Giọng nói</a></li><li><a href="/help/space-moi/">Không gian và lời mời</a></li><li><a href="/help/ket-noi-tu-xa/">Kết nối từ xa</a></li><li><a href="/help/tai-khoan/">Tài khoản</a></li><li><a href="/help/khi-gap-loi/">Khi gặp lỗi</a></li><li><a href="/help/plugin-va-ky-nang/">Tiện ích mở rộng và kỹ năng</a></li><li><a href="/help/gui-plugin/">Gửi và xét duyệt tiện ích mở rộng</a></li><li><a href="/help/cuoc-hop/">Cho bot tham gia cuộc họp</a></li><li><a href="/help/co-gi-moi/">Có gì mới trong VNBot</a></li><li><a href="/help/may-tinh-docker/">Cài Docker cho máy tính của bot</a></li></ul></div><div class="docs-nav__section"><p>Người quản trị máy</p><ul><li><a href="/help/quan-tri/">Dành cho người quản trị</a></li><li><a href="/help/tai-khoan-may-chu/">Tài khoản trên máy chủ của bạn</a></li><li><a href="/help/nang-cap/">Nâng cấp VNBot và giữ dữ liệu</a></li><li><a href="/help/chat-may-chu/">Kết nối ứng dụng trò chuyện cho máy chủ</a></li><li><a href="/help/oauth-mcp/" aria-current="page">Đăng nhập một máy chủ MCP bằng OAuth</a></li></ul></div></nav></details><main id="main" class="docs-main"><article class="docs-prose"><h1 id="đăng-nhập-một-máy-chủ-mcp-bằng-oauth">Đăng nhập một máy chủ MCP bằng OAuth</h1>
<p>OAuth cho phép bạn đăng nhập vào dịch vụ MCP bằng tài khoản của mình. Một số dịch vụ yêu cầu tạo OAuth client và đăng ký trước địa chỉ mà VNBot nhận kết quả đăng nhập.</p>
<h2 id="loi-dia-chi-chuyen-huong">Sửa lỗi địa chỉ chuyển hướng</h2>
<ol>
<li>Mở VNBot tại địa chỉ web chính thức mà người vận hành máy chủ cung cấp. Nếu bạn vào qua IP, địa chỉ nội bộ hoặc tên miền khác, hãy thử lại từ địa chỉ chính thức.</li>
<li>Nếu dùng máy chủ tự vận hành, kiểm tra <code>WEB_ORIGIN</code> của API đúng giao thức, tên miền và cổng mà bạn dùng. VNBot đăng ký đường dẫn <code>/mcp/oauth/callback</code> trên địa chỉ web đó. Sau khi sửa cấu hình, nạp lại API. Giữ nguyên các địa chỉ truy cập hợp lệ của hệ thống khi đổi cấu hình proxy.</li>
<li>Nếu nhà cung cấp từ chối địa chỉ, vào màn hình thiết lập OAuth của kết nối MCP. Sao chép giá trị <strong>URI chuyển hướng</strong> và thêm nguyên giá trị đó vào danh sách địa chỉ được phép của đúng OAuth client. Kiểm tra cả <code>https://</code>, cổng và đường dẫn. Quay lại VNBot, mở một lượt đăng nhập mới.</li>
</ol>
<h2 id="tao-oauth-client">Tạo OAuth client khi dịch vụ MCP yêu cầu</h2>
<ol>
<li>Trong biểu mẫu thiết lập kết nối MCP, lấy <strong>URI chuyển hướng</strong> đang hiển thị. Nút <strong>Sao chép Redirect URI</strong> sao chép cả địa chỉ.</li>
<li>Dùng liên kết mở trang của nhà cung cấp ngay trong biểu mẫu nếu có. Tạo OAuth client cho ứng dụng web theo yêu cầu nhà cung cấp và đăng ký địa chỉ vừa sao chép. Nếu dịch vụ yêu cầu phê duyệt ứng dụng hoặc chỉ cho tài khoản thử nghiệm đăng nhập, hoàn tất bước đó ở phía nhà cung cấp.</li>
<li>Trở lại VNBot, điền <strong>Client ID</strong> và <strong>Client secret</strong> nếu biểu mẫu yêu cầu. Nếu trường là <strong>Client secret (tuỳ chọn)</strong>, làm theo yêu cầu của nhà cung cấp. Chỉ nhập mã bí mật vào trường dành cho nó.</li>
<li>Bấm <strong>Lưu và đăng nhập</strong>, chọn tài khoản được cấp quyền ở nhà cung cấp, rồi quay lại VNBot. Nếu hủy đăng nhập, có thể thử lại với client vừa lưu.</li>
</ol>
</article><footer class="docs-pager"><a href="/help/chat-may-chu/"><span>Trước</span>Kết nối ứng dụng trò chuyện cho máy chủ</a></footer><p><a href="/help/oauth-mcp.md">Xem Markdown</a></p></main></div></body></html>`],
  ["/help/oauth-mcp.md", `# Đăng nhập một máy chủ MCP bằng OAuth

OAuth cho phép bạn đăng nhập vào dịch vụ MCP bằng tài khoản của mình. Một số dịch vụ yêu cầu tạo OAuth client và đăng ký trước địa chỉ mà VNBot nhận kết quả đăng nhập.

<h2 id="loi-dia-chi-chuyen-huong">Sửa lỗi địa chỉ chuyển hướng</h2>

1. Mở VNBot tại địa chỉ web chính thức mà người vận hành máy chủ cung cấp. Nếu bạn vào qua IP, địa chỉ nội bộ hoặc tên miền khác, hãy thử lại từ địa chỉ chính thức.
2. Nếu dùng máy chủ tự vận hành, kiểm tra \`WEB_ORIGIN\` của API đúng giao thức, tên miền và cổng mà bạn dùng. VNBot đăng ký đường dẫn \`/mcp/oauth/callback\` trên địa chỉ web đó. Sau khi sửa cấu hình, nạp lại API. Giữ nguyên các địa chỉ truy cập hợp lệ của hệ thống khi đổi cấu hình proxy.
3. Nếu nhà cung cấp từ chối địa chỉ, vào màn hình thiết lập OAuth của kết nối MCP. Sao chép giá trị **URI chuyển hướng** và thêm nguyên giá trị đó vào danh sách địa chỉ được phép của đúng OAuth client. Kiểm tra cả \`https://\`, cổng và đường dẫn. Quay lại VNBot, mở một lượt đăng nhập mới.

<h2 id="tao-oauth-client">Tạo OAuth client khi dịch vụ MCP yêu cầu</h2>

1. Trong biểu mẫu thiết lập kết nối MCP, lấy **URI chuyển hướng** đang hiển thị. Nút **Sao chép Redirect URI** sao chép cả địa chỉ.
2. Dùng liên kết mở trang của nhà cung cấp ngay trong biểu mẫu nếu có. Tạo OAuth client cho ứng dụng web theo yêu cầu nhà cung cấp và đăng ký địa chỉ vừa sao chép. Nếu dịch vụ yêu cầu phê duyệt ứng dụng hoặc chỉ cho tài khoản thử nghiệm đăng nhập, hoàn tất bước đó ở phía nhà cung cấp.
3. Trở lại VNBot, điền **Client ID** và **Client secret** nếu biểu mẫu yêu cầu. Nếu trường là **Client secret (tuỳ chọn)**, làm theo yêu cầu của nhà cung cấp. Chỉ nhập mã bí mật vào trường dành cho nó.
4. Bấm **Lưu và đăng nhập**, chọn tài khoản được cấp quyền ở nhà cung cấp, rồi quay lại VNBot. Nếu hủy đăng nhập, có thể thử lại với client vừa lưu.
`],
  ["/help/plugin-va-ky-nang/index.html", `<!DOCTYPE html><html lang="vi" data-astro-cid-q5a3y3ti><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Tiện ích mở rộng và kỹ năng | VNBot</title><meta name="description" content="Kỹ năng là hướng dẫn bot có thể dùng lại. Tiện ích mở rộng là gói có thể chứa một hoặc nhiều kỹ năng hoặc kết nối MCP."><meta name="robots" content="index, follow"><link rel="canonical" href="https://vnbot.run/help/plugin-va-ky-nang/"><link rel="alternate" type="text/markdown" href="/help/plugin-va-ky-nang.md"><meta property="og:title" content="Tiện ích mở rộng và kỹ năng | VNBot"><meta property="og:description" content="Kỹ năng là hướng dẫn bot có thể dùng lại. Tiện ích mở rộng là gói có thể chứa một hoặc nhiều kỹ năng hoặc kết nối MCP."><meta property="og:url" content="https://vnbot.run/help/plugin-va-ky-nang/"><meta property="og:type" content="article"><meta property="og:site_name" content="VNBot"><meta property="og:locale" content="vi_VN"><link rel="stylesheet" href="/help-assets/global.B96qEQcJ.css"><style>body,body .docs-prose h3{font-family:Geist,Aeonik,ui-sans-serif,system-ui,sans-serif}.vnbot-help-bar[data-astro-cid-q5a3y3ti]{border-bottom:1px solid var(--line);background:var(--page);height:57px;color:var(--ink);align-items:center;gap:16px;padding:0 24px;display:flex}.vnbot-help-bar[data-astro-cid-q5a3y3ti] a[data-astro-cid-q5a3y3ti]{color:inherit;font-weight:500;text-decoration:none}.vnbot-help-bar[data-astro-cid-q5a3y3ti] span[data-astro-cid-q5a3y3ti]{color:var(--muted)}.vnbot-help-bar[data-astro-cid-q5a3y3ti] a[data-astro-cid-q5a3y3ti]:last-child{margin-left:auto}
</style></head><body data-astro-cid-q5a3y3ti><a class="skip-link" href="#main" data-astro-cid-q5a3y3ti>Tới nội dung</a><header class="vnbot-help-bar" data-astro-cid-q5a3y3ti><a href="/help/" data-astro-cid-q5a3y3ti>VNBot</a><span data-astro-cid-q5a3y3ti>Hướng dẫn</span><a href="https://vnbot.run" data-astro-cid-q5a3y3ti>vnbot.run</a></header><div class="docs-shell docs" data-astro-cid-q5a3y3ti><nav class="docs-nav docs-nav--desktop" aria-label="Hướng dẫn VNBot"><div class="docs-nav__section"><ul><li><a href="/help/">Mục lục</a></li></ul></div><div class="docs-nav__section"><p>Người đang dùng</p><ul><li><a href="/help/vnbot-la-gi/">VNBot là gì</a></li><li><a href="/help/bat-dau/">Bắt đầu trong cuộc chat</a></li><li><a href="/help/mo-hinh/">Nối mô hình</a></li><li><a href="/help/ket-noi-ung-dung/">Kết nối ứng dụng</a></li><li><a href="/help/telegram/">Telegram</a></li><li><a href="/help/may-tinh/">Máy tính của bot</a></li><li><a href="/help/quy-trinh/">Đặt việc tự chạy</a></li><li><a href="/help/giong-noi/">Giọng nói</a></li><li><a href="/help/space-moi/">Không gian và lời mời</a></li><li><a href="/help/ket-noi-tu-xa/">Kết nối từ xa</a></li><li><a href="/help/tai-khoan/">Tài khoản</a></li><li><a href="/help/khi-gap-loi/">Khi gặp lỗi</a></li><li><a href="/help/plugin-va-ky-nang/" aria-current="page">Tiện ích mở rộng và kỹ năng</a></li><li><a href="/help/gui-plugin/">Gửi và xét duyệt tiện ích mở rộng</a></li><li><a href="/help/cuoc-hop/">Cho bot tham gia cuộc họp</a></li><li><a href="/help/co-gi-moi/">Có gì mới trong VNBot</a></li><li><a href="/help/may-tinh-docker/">Cài Docker cho máy tính của bot</a></li></ul></div><div class="docs-nav__section"><p>Người quản trị máy</p><ul><li><a href="/help/quan-tri/">Dành cho người quản trị</a></li><li><a href="/help/tai-khoan-may-chu/">Tài khoản trên máy chủ của bạn</a></li><li><a href="/help/nang-cap/">Nâng cấp VNBot và giữ dữ liệu</a></li><li><a href="/help/chat-may-chu/">Kết nối ứng dụng trò chuyện cho máy chủ</a></li><li><a href="/help/oauth-mcp/">Đăng nhập một máy chủ MCP bằng OAuth</a></li></ul></div></nav><details class="docs-menu"><summary>Mục lục</summary><nav class="docs-nav" aria-label="Hướng dẫn VNBot"><div class="docs-nav__section"><ul><li><a href="/help/">Mục lục</a></li></ul></div><div class="docs-nav__section"><p>Người đang dùng</p><ul><li><a href="/help/vnbot-la-gi/">VNBot là gì</a></li><li><a href="/help/bat-dau/">Bắt đầu trong cuộc chat</a></li><li><a href="/help/mo-hinh/">Nối mô hình</a></li><li><a href="/help/ket-noi-ung-dung/">Kết nối ứng dụng</a></li><li><a href="/help/telegram/">Telegram</a></li><li><a href="/help/may-tinh/">Máy tính của bot</a></li><li><a href="/help/quy-trinh/">Đặt việc tự chạy</a></li><li><a href="/help/giong-noi/">Giọng nói</a></li><li><a href="/help/space-moi/">Không gian và lời mời</a></li><li><a href="/help/ket-noi-tu-xa/">Kết nối từ xa</a></li><li><a href="/help/tai-khoan/">Tài khoản</a></li><li><a href="/help/khi-gap-loi/">Khi gặp lỗi</a></li><li><a href="/help/plugin-va-ky-nang/" aria-current="page">Tiện ích mở rộng và kỹ năng</a></li><li><a href="/help/gui-plugin/">Gửi và xét duyệt tiện ích mở rộng</a></li><li><a href="/help/cuoc-hop/">Cho bot tham gia cuộc họp</a></li><li><a href="/help/co-gi-moi/">Có gì mới trong VNBot</a></li><li><a href="/help/may-tinh-docker/">Cài Docker cho máy tính của bot</a></li></ul></div><div class="docs-nav__section"><p>Người quản trị máy</p><ul><li><a href="/help/quan-tri/">Dành cho người quản trị</a></li><li><a href="/help/tai-khoan-may-chu/">Tài khoản trên máy chủ của bạn</a></li><li><a href="/help/nang-cap/">Nâng cấp VNBot và giữ dữ liệu</a></li><li><a href="/help/chat-may-chu/">Kết nối ứng dụng trò chuyện cho máy chủ</a></li><li><a href="/help/oauth-mcp/">Đăng nhập một máy chủ MCP bằng OAuth</a></li></ul></div></nav></details><main id="main" class="docs-main"><article class="docs-prose"><h1 id="tiện-ích-mở-rộng-và-kỹ-năng">Tiện ích mở rộng và kỹ năng</h1>
<p>Kỹ năng là hướng dẫn bot có thể dùng lại. Tiện ích mở rộng là gói có thể chứa một hoặc nhiều kỹ năng hoặc kết nối MCP.</p>
<h2 id="nhap-plugin">Tạo và nhập tiện ích mở rộng từ GitHub</h2>
<ol>
<li>Tạo kho GitHub công khai. Đặt <code>plugin.json</code> trong một thư mục <code>.claude-plugin</code>, <code>.codex-plugin</code>, <code>.cursor-plugin</code> hoặc <code>.grok-plugin</code> theo định dạng bạn dùng. Ví dụ tối giản cho một gói kỹ năng là <code>.claude-plugin/plugin.json</code> với nội dung <code>{"name":"kiem-tra-don-hang","description":"Hướng dẫn kiểm tra đơn hàng"}</code>.</li>
<li>Đặt nội dung hướng dẫn trong <code>skills/&lt;ten-ky-nang&gt;/SKILL.md</code>. Nếu thêm MCP, dùng tệp cấu hình MCP đúng theo định dạng của gói. Đọc lại toàn bộ kho trước khi công khai và bỏ khóa bí mật, mật khẩu và dữ liệu khách hàng.</li>
<li>Trong màn hình tiện ích mở rộng của VNBot, mở <strong>Nâng cao</strong> nếu menu nhập chưa hiện, bấm <strong>Thêm tùy chỉnh</strong> rồi chọn <strong>Từ GitHub</strong>. Dán địa chỉ HTTPS của kho công khai vào <strong>URL GitHub của tiện ích mở rộng</strong>. Nếu tiện ích nằm trong thư mục con, dán địa chỉ GitHub của thư mục đó.</li>
<li>Bấm <strong>Xem trước</strong>. Kiểm tra tiện ích và kỹ năng hiện đúng, rồi bấm <strong>Thêm</strong> cho gói kỹ năng hoặc <strong>Kết nối</strong> cho tiện ích có kết nối. Thử với một bot và dữ liệu mẫu.</li>
</ol>
<h2 id="tao-ky-nang">Tạo kỹ năng của riêng bạn</h2>
<ol>
<li>Trong <strong>Kỹ năng</strong>, bấm <strong>Thêm</strong>, rồi chọn <strong>Viết thủ công</strong> hoặc <strong>Kỹ năng mới</strong>, tùy menu đang hiển thị.</li>
<li>Sửa mẫu <code>SKILL.md</code>. Dùng tên ngắn dễ nhận biết, mô tả khi nào nên dùng kỹ năng và viết từng bước bot cần làm.</li>
<li>Bấm <strong>Lưu</strong>, rồi nhờ bot trong Space hiện tại thử làm đúng việc đó. Nếu menu có <strong>Tạo trong trò chuyện</strong>, bạn cũng có thể mô tả việc cần làm và nhờ bot soạn kỹ năng cùng bạn.</li>
</ol>
<h2 id="nhap-ky-nang">Nhập gói kỹ năng có sẵn từ GitHub</h2>
<p>Trong <strong>Kỹ năng</strong>, chọn <strong>Thêm</strong> → <strong>Từ GitHub</strong>. Dán địa chỉ HTTPS của kho công khai hoặc thư mục chứa gói có <code>plugin.json</code> hay các tệp <code>SKILL.md</code>. Bấm <strong>Xem trước</strong> để kiểm tra nội dung, rồi bấm <strong>Thêm</strong>. Nếu bạn tự viết gói, xem <a href="#nhap-plugin">cách sắp xếp tệp</a>.</p>
</article><footer class="docs-pager"><a href="/help/khi-gap-loi/"><span>Trước</span>Khi gặp lỗi</a><a class="docs-pager__next" href="/help/gui-plugin/"><span>Sau</span>Gửi và xét duyệt tiện ích mở rộng</a></footer><p><a href="/help/plugin-va-ky-nang.md">Xem Markdown</a></p></main></div></body></html>`],
  ["/help/plugin-va-ky-nang.md", `# Tiện ích mở rộng và kỹ năng

Kỹ năng là hướng dẫn bot có thể dùng lại. Tiện ích mở rộng là gói có thể chứa một hoặc nhiều kỹ năng hoặc kết nối MCP.

<h2 id="nhap-plugin">Tạo và nhập tiện ích mở rộng từ GitHub</h2>

1. Tạo kho GitHub công khai. Đặt \`plugin.json\` trong một thư mục \`.claude-plugin\`, \`.codex-plugin\`, \`.cursor-plugin\` hoặc \`.grok-plugin\` theo định dạng bạn dùng. Ví dụ tối giản cho một gói kỹ năng là \`.claude-plugin/plugin.json\` với nội dung \`{"name":"kiem-tra-don-hang","description":"Hướng dẫn kiểm tra đơn hàng"}\`.
2. Đặt nội dung hướng dẫn trong \`skills/<ten-ky-nang>/SKILL.md\`. Nếu thêm MCP, dùng tệp cấu hình MCP đúng theo định dạng của gói. Đọc lại toàn bộ kho trước khi công khai và bỏ khóa bí mật, mật khẩu và dữ liệu khách hàng.
3. Trong màn hình tiện ích mở rộng của VNBot, mở **Nâng cao** nếu menu nhập chưa hiện, bấm **Thêm tùy chỉnh** rồi chọn **Từ GitHub**. Dán địa chỉ HTTPS của kho công khai vào **URL GitHub của tiện ích mở rộng**. Nếu tiện ích nằm trong thư mục con, dán địa chỉ GitHub của thư mục đó.
4. Bấm **Xem trước**. Kiểm tra tiện ích và kỹ năng hiện đúng, rồi bấm **Thêm** cho gói kỹ năng hoặc **Kết nối** cho tiện ích có kết nối. Thử với một bot và dữ liệu mẫu.

<h2 id="tao-ky-nang">Tạo kỹ năng của riêng bạn</h2>

1. Trong **Kỹ năng**, bấm **Thêm**, rồi chọn **Viết thủ công** hoặc **Kỹ năng mới**, tùy menu đang hiển thị.
2. Sửa mẫu \`SKILL.md\`. Dùng tên ngắn dễ nhận biết, mô tả khi nào nên dùng kỹ năng và viết từng bước bot cần làm.
3. Bấm **Lưu**, rồi nhờ bot trong Space hiện tại thử làm đúng việc đó. Nếu menu có **Tạo trong trò chuyện**, bạn cũng có thể mô tả việc cần làm và nhờ bot soạn kỹ năng cùng bạn.

<h2 id="nhap-ky-nang">Nhập gói kỹ năng có sẵn từ GitHub</h2>

Trong **Kỹ năng**, chọn **Thêm** → **Từ GitHub**. Dán địa chỉ HTTPS của kho công khai hoặc thư mục chứa gói có \`plugin.json\` hay các tệp \`SKILL.md\`. Bấm **Xem trước** để kiểm tra nội dung, rồi bấm **Thêm**. Nếu bạn tự viết gói, xem [cách sắp xếp tệp](#nhap-plugin).
`],
];
