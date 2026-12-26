export default `<section class="ch" id="ung-dung" data-level="mid"><div class="chhead"><span class="chnum">9</span><div><h2>Nối Gmail, Drive, Facebook, X, Grok, Zalo</h2><span class="lv lv-mid">Dùng hằng ngày</span> <span class="muted">Làm sau khi đã có khóa Composio.</span></div></div>
<p class="lead">Có 2 cách nối ứng dụng: <b>nhắn bot</b> ("kết nối Google Drive của tôi"), hoặc mở <b>Kết nối ứng dụng</b>, tìm ứng dụng và bấm <b>Thêm</b>. Trước khi nối, nghĩ xem bot cần <b>đọc</b>, <b>soạn nháp</b>, hay <b>gửi, đăng</b>: nối được ứng dụng chưa có nghĩa là làm được mọi chức năng của nó.</p>
<figure class="shot"><img src="media:b9eba18ade2899c4.webp" alt="Hộp Tích hợp đã kết nối Composio: danh sách Gmail, Google Calendar, Google Drive, Slack, Notion, mỗi dòng có nút Thêm" width="1120" height="790"><figcaption>Bấm <b>Thêm</b> cạnh ứng dụng. Ô <b>Tìm ứng dụng</b> và các nhóm (Năng suất, Bán hàng &amp; CRM, Tiếp thị...) giúp tìm nhanh.</figcaption></figure>

<h3 id="google">Gmail, Google Drive, Google Sheet, Calendar</h3>
<ol class="steps">
  <li><b>Nhắn bot</b><pre><code>Hãy kết nối với Google Drive và Google Sheet của tôi thông qua Composio.</code></pre></li>
  <li><b>Bấm vào thẻ kết nối bot gửi</b><p>Trang Google mở ra: chọn đúng tài khoản, đọc quyền, bấm <b>Cho phép</b>.</p></li>
  <li><b>Thử ngay</b><p>"Tóm tắt 5 email mới nhất", hoặc "Đọc bảng Doanh thu 2026 trên Drive và cho tôi tổng tháng này".</p></li>
</ol>
<figure class="shot mid"><img src="media:36e0d29faed331b8.webp" alt="Hướng dẫn tóm tắt nối Google Drive và Google Sheet: nhập lời nhắn, bot gửi yêu cầu kết nối Google, chấp nhận quyền, kết nối thành công" width="1200" height="900"><figcaption>4 bước nối Google Drive, Google Sheet.</figcaption></figure>

<h3 id="facebook">Fanpage Facebook</h3>
<ol class="steps">
  <li><b>Mở Kết nối ứng dụng, gõ "facebook"</b><p>Bấm <b>Thêm</b> cạnh <b>Facebook</b>.</p>
    <figure class="shot"><img src="media:de2dd983b703116b.webp" alt="Hộp Tích hợp, ô tìm gõ fa, dòng Facebook có nút Thêm" width="1200" height="539"><figcaption>Gõ vài chữ đầu để lọc.</figcaption></figure></li>
  <li><b>Đăng nhập Facebook qua Composio</b><p>Dùng tài khoản Facebook là <b>quản trị viên</b> của fanpage.</p></li>
  <li><b>Chọn fanpage muốn nối, cho phép</b><p>Chỉ tích các trang bạn muốn bot dùng. Thử: "Soạn 3 bài đăng cho fanpage tuần này, gửi tôi duyệt trước".</p></li>
</ol>
<div class="callout warn">Để Phê duyệt ở chế độ Hỏi với bot đăng fanpage. Bot soạn nội dung xong, bạn duyệt rồi bot mới đăng.</div>

<h3 id="x-twitter">X (Twitter)</h3>
<p>X cần thêm một bước: bạn tự tạo <b>app trên X Developer</b>, rồi khai báo app đó trong Composio. X tính phí API theo lượt dùng (Pay Per Use), xem giá trên trang X Developer trước.</p>
<ol class="steps">
  <li><b>Vào <a href="https://developer.x.com/" target="_blank" rel="noopener">developer.x.com</a>, mở mục Apps, bấm Create App</b>
    <figure class="shot"><img src="media:321548cb8d00b133.webp" alt="X Developer Console, mục Apps, nút Create App" width="1200" height="531"><figcaption>Menu trái chọn <b>Apps</b>, góc phải bấm <b>Create App</b>.</figcaption></figure></li>
  <li><b>Đặt tên app, chọn project, bấm Create</b>
    <figure class="shot mid"><img src="media:61950cf1034abc99.webp" alt="Hộp Create New Client Application: ô Application Name, Project Access, nút Create" width="786" height="673"><figcaption>Đặt tên app, tích ít nhất một project.</figcaption></figure></li>
  <li><b>Lưu lại các mã của app</b><p>Sau khi tạo, X hiện <b>Consumer ID</b> (Client ID), <b>Secret key</b> (Client Secret) và <b>Bearer token</b>. Cất vào nơi an toàn, chỉ dán vào Composio, không gửi qua chat.</p></li>
  <li><b>Vào Composio (khu vực PLATFORM) → Auth Configs → Create</b>
    <figure class="shot"><img src="media:f41b658b6cf8793b.webp" alt="Composio, mục Auth Configs, nút Create" width="1200" height="547"><figcaption>Menu trái <b>Auth Configs</b>, góc phải <b>Create</b>.</figcaption></figure></li>
  <li><b>Tìm "Twitter", chọn, đặt tên cấu hình, bấm Next</b>
    <figure class="shot mid"><img src="media:209a37d01fdce1bd.webp" alt="Hộp Create Auth Config, ô tìm gõ tw, dòng Twitter OAuth 2.0" width="768" height="828"><figcaption>Gõ "tw", chọn <b>Twitter</b>.</figcaption></figure></li>
  <li><b>Dán các mã ở bước 3 vào đúng ô, bấm Create Auth Config</b></li>
  <li><b>Bấm Connect Account, đăng nhập X, tích "I trust this app", bấm Authorize app</b>
    <div class="shots">
      <figure class="shot"><img src="media:63005e800136b612.webp" alt="Chi tiết cấu hình Twitter trong Composio, nút Connect Account" width="1200" height="681"><figcaption>Mở cấu hình vừa tạo, bấm <b>Connect Account</b>.</figcaption></figure>
      <figure class="shot narrow"><img src="media:cc4a0627e73a37c6.webp" alt="Trang X xin quyền: ô I trust this app và nút Authorize app" width="660" height="880"><figcaption>Tích <b>I trust this app</b>, bấm <b>Authorize app</b>.</figcaption></figure>
    </div></li>
  <li><b>Quay về VNBot → Kết nối ứng dụng → tìm "Twitter" → Thêm</b>
    <figure class="shot"><img src="media:8abc1f91c989212b.webp" alt="Hộp Tích hợp của VNBot, tìm tw, dòng Twitter đang thêm" width="1200" height="541"><figcaption>Dòng Twitter chuyển sang "Đang thêm" rồi kết nối xong.</figcaption></figure></li>
</ol>
<div class="callout note">Đã có khóa Composio thì không cần tạo lại. Khóa Composio khác các mã của app X: phần tạo app X và Auth Config vẫn phải làm.</div>

<h3 id="grok-cli">Grok CLI (tạo ảnh bằng tài khoản Grok)</h3>
<p>Grok CLI là công cụ dòng lệnh chính thức của xAI. Bot cài và chạy nó trên máy bạn, đăng nhập bằng tài khoản Grok của bạn (không cần khóa API) để tạo ảnh. Cần bật <span class="ui">Cài đặt → Máy bot</span>.</p>
<ol class="steps">
  <li><b>Nhắn bot</b><pre><code>Kết nối Grok CLI bằng OAuth để tạo ảnh nhé, không dùng API key.
Dùng Grok CLI chính thức: github.com/xai-org/grok-build
Chạy grok login --device-auth, gửi tôi link và mã xác thực để tôi đăng nhập.
Sau đó thử tạo ảnh bằng /imagine.
Nếu thiếu quyền hoặc gặp lỗi thì báo tôi, đừng tự chuyển sang API trả phí.</code></pre></li>
  <li><b>Bấm link bot gửi, nhập mã, đăng nhập tài khoản Grok</b><p>Bot xin phép chạy lệnh qua thẻ duyệt, bấm cho phép.</p></li>
  <li><b>Thử tạo ảnh</b><p>"Tạo ảnh banner khai trương spa, tông xanh lá, có chữ Hoa Sen Spa".</p></li>
</ol>
<figure class="shot mid"><img src="media:a23ec82a68566e8d.webp" alt="Hướng dẫn tóm tắt kết nối Grok CLI: nhập lời nhắn, dùng Grok CLI chính thức, chạy grok login --device-auth, đăng nhập bằng link và mã, tạo ảnh bằng /imagine" width="1200" height="675"><figcaption>5 bước nối Grok CLI.</figcaption></figure>

<h3 id="zalo">Zalo cá nhân <span class="lv lv-adv">Thử nghiệm</span></h3>
<div class="callout warn"><b>Chưa phải tích hợp chính thức.</b> Cách này dùng thư viện cộng đồng <code>zca-js</code> (github.com/RFS-ADRENO/zca-js), không do Zalo cung cấp. Tài khoản Zalo có thể bị hạn chế hoặc khóa. Nên dùng một tài khoản Zalo phụ, không dùng tài khoản đang bán hàng chính. Không gửi cookie, mã OTP cho ai.</div>
<ol class="steps">
  <li><b>Nhắn bot</b><pre><code>Kết nối Zalo cá nhân qua cầu nối zalo bridge zca (github.com/RFS-ADRENO/zca-js).</code></pre></li>
  <li><b>Quét mã QR bot gửi bằng ứng dụng Zalo trên điện thoại</b></li>
</ol>
<figure class="shot narrow"><img src="media:b452ded1b594c96c.webp" alt="Hướng dẫn tóm tắt kết nối Zalo cá nhân: nhập lời nhắn, dùng zca-js, quét mã đăng nhập Zalo" width="724" height="1087"><figcaption>3 bước, chỉ làm khi đã hiểu rủi ro.</figcaption></figure>

<h3>Ứng dụng không có trong danh sách: máy chủ MCP</h3>
<p>Trong hộp Tích hợp bấm dấu <b>+</b>, chọn <b>Thêm máy chủ MCP</b>, nhập tên, địa chỉ HTTPS, cách xác thực, bấm <b>Xác minh và thêm</b>. Dành cho người rành kỹ thuật.</p>
<div class="callout warn">Không bao giờ dán mật khẩu, khóa API hay mã OTP vào khung chat. Dùng ô bảo mật hoặc thẻ bảo mật bot gửi. Xem, sửa, xóa trong <span class="ui">Cài đặt → Kho bảo mật</span>.</div>
</section>

<!-- 10 -->
`;
