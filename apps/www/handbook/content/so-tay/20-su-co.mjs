export default `<section class="ch" id="su-co" data-level="all"><div class="chhead"><span class="chnum">19</span><div><h2>Xử lý sự cố</h2><span class="lv lv-all">Mọi cấp độ</span> <span class="muted">Bấm vào từng lỗi để xem cách sửa.</span></div></div>
<h3>Khi tải và cài</h3>
<details class="faq"><summary>Trình duyệt chặn tệp tải về</summary>
<p>Tải lại từ <a href="https://vnbot.run/">trang chủ VNBot</a> và kiểm tra tệp theo <a href="#kiem-tra-tep">hướng dẫn kiểm tra bộ cài</a>. Nếu trình duyệt vẫn chặn, hỏi người quản trị máy hoặc bộ phận hỗ trợ.</p></details>
<details class="faq"><summary>Windows: "Windows đã bảo vệ PC của bạn"</summary>
<p>Kiểm tra nguồn và <a href="#kiem-tra-tep">tính toàn vẹn của bộ cài</a>. Nếu là máy cơ quan, nhờ quản trị viên kiểm tra quyền cài đặt.</p></details>
<details class="faq"><summary>Mac: "VNBot" Not Opened, hoặc "VNBot is damaged"</summary>
<p>Xác nhận tệp tải từ trang chủ VNBot. Nếu macOS chặn mở, đọc lý do trong <strong>Cài đặt hệ thống → Quyền riêng tư &amp; Bảo mật</strong>. Nếu macOS báo tệp bị hỏng, tải lại từ trang chủ.</p><div class="shots"><figure class="shot narrow" style="max-width:322px"><img loading="lazy" src="media:58081f2941a2d3a3.webp" width="300" height="315" alt="Hộp cảnh báo macOS VNBot Not Opened với nút Done"><figcaption>Bấm <b>Done</b> (không bấm Move to Trash).</figcaption></figure><figure class="shot mid" style="max-width:562px"><img loading="lazy" src="media:f0bae06bbde2e8ae.webp" width="540" height="533" alt="Cài đặt hệ thống macOS mục Privacy &amp; Security có nút Open Anyway cho VNBot"><figcaption>Mở <b>Cài đặt hệ thống → Quyền riêng tư &amp; Bảo mật</b>, cuộn xuống mục Bảo mật rồi bấm <b>Open Anyway</b>.</figcaption></figure></div></details>
<details class="faq"><summary>Linux: AppImage không mở, hoặc lệnh cài báo "amd64 only"</summary>
<p>Kiểm tra đã tải đúng tệp Linux cho máy. Với AppImage, cho phép chạy tệp trong <strong>Thuộc tính</strong>. Nếu hệ điều hành báo thiếu FUSE, xem hướng dẫn FUSE của bản Linux đang dùng hoặc chọn tệp <code>.deb</code> trên <a href="https://vnbot.run/">trang chủ VNBot</a> khi máy hỗ trợ.</p></details>
<h3>Khi đăng nhập, nối mô hình</h3>
<details class="faq"><summary>Không nhận được mã 6 số, hoặc nhập mã xong vẫn không vào được</summary>
<p>Kiểm tra lại địa chỉ email đã nhập và xem thư mục Spam hoặc Quảng cáo. Mã dùng trong 10 phút; nếu hết hạn, bấm gửi lại mã mới. Vẫn không vào được, nhắn hỗ trợ trong nhóm Zalo <a href="https://zalo.me/g/qd14ki3pghxb5u3enjxh" target="_blank" rel="noopener">Cộng đồng VNBot</a>.</p></details>
<details class="faq"><summary>ChatGPT báo "Bật tính năng đăng nhập bằng mã thiết bị..."</summary>
<p>chatgpt.com → Cài đặt → Bảo mật và đăng nhập, bật <b>Bật đăng nhập bằng mã thiết bị cho Codex...</b>. Trong VNBot bấm Hủy rồi đăng nhập lại (<a href="#chatgpt">xem ảnh</a>).</p></details>
<details class="faq"><summary>Bot báo hết hạn mức hoặc lỗi mô hình</summary>
<p>Gói đã hết lượt trong khung giờ. Chờ gói hồi lại, hoặc thêm mô hình dự phòng. Hết thời gian chờ không nhất thiết là khóa sai: kiểm tra mạng trước.</p></details>
<h3>Khi nối ứng dụng</h3>
<details class="faq"><summary>Dán khóa Composio bị báo lỗi "For You consumer key (ck_…)"</summary>
<p>Bạn lấy nhầm khóa ở khu vực FOR YOU. Trên Composio bấm <b>Switch</b> sang <b>Platform</b>, vào <b>API Keys</b>, tạo khóa mới bắt đầu bằng <code>ak_</code> (<a href="#composio">xem ảnh</a>).</p></details>
<details class="faq"><summary>Dán khóa Composio có chữ COMPOSIO_API_KEY= hoặc dấu ngoặc kép</summary>
<p>Không sao, VNBot tự bỏ phần thừa. Nếu vẫn lỗi, chỉ dán phần bắt đầu bằng <code>ak_</code>.</p></details>
<details class="faq"><summary>Kết nối ứng dụng báo chưa có khóa Composio</summary>
<p>Người cài VNBot làm <a href="#composio">chương 8</a>. Đổi khóa xong, chờ danh sách tải lại.</p></details>
<details class="faq"><summary>Gmail, Drive, Facebook báo hết hạn đăng nhập</summary>
<p>Mở Kết nối ứng dụng, chọn ứng dụng đó, kết nối lại và đăng nhập lại.</p></details>
<details class="faq"><summary>X (Twitter) không kết nối được</summary>
<p>Kiểm tra lại các mã của app X ở bước 3 đã dán đúng ô trong Auth Config, app đã nối với project, và đã tích "I trust this app" trước khi bấm Authorize. Kiểm tra tài khoản X Developer còn tín dụng (Pay Per Use).</p></details>
<details class="faq"><summary>Bot không mở được trang web hoặc không chạy được Grok CLI</summary>
<p>Mở <strong>Cài đặt → Máy bot</strong> và kiểm tra quyền dùng máy. Nếu dùng Chế độ Tiện lợi, cài Chrome hoặc Edge nếu ứng dụng báo thiếu trình duyệt. Kiểm tra công cụ đã được cài ở nơi bot đang làm việc.</p></details>
<h3>Khi dùng</h3>
<details class="faq"><summary>Việc tự chạy không chạy đúng giờ, hoặc chạy mà không làm</summary>
<p>Kiểm tra múi giờ trong Cài đặt → Chung, công tắc Đang hoạt động, máy đang bật. Hành động có thể đang chờ thẻ duyệt hoặc bị Chặn trong Cài đặt → Phê duyệt: mở khung chat của bot để xem.</p></details>
<details class="faq"><summary>Ở Giọng nói không thấy tùy chọn dùng gói đang trả</summary>
<p>Bạn cần nối <b>ChatGPT</b> hoặc <b>xAI (SuperGrok / X Premium)</b> trước ở <span class="ui">Cài đặt → Mô hình</span>, rồi mới vào <span class="ui">Cài đặt → Giọng nói</span>, để trống ô khóa và bấm <b>Kết nối</b> (<a href="#giong-dung-goi">xem bảng</a>).</p></details>
<h3>Hỏi trợ giúp đúng cách</h3>
<pre><code>Máy: Windows / Mac / Linux, phiên bản VNBot đang dùng: …
Đang làm gì thì lỗi: ...
Nội dung lỗi: ...
Ảnh chụp màn hình (đã che email, khóa, mật khẩu)</code></pre>
<div class="callout warn">Không gửi mật khẩu, khóa API, mã đăng nhập cho bất kỳ ai, kể cả người tự nhận là hỗ trợ.</div>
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
    <p>Trong ứng dụng cài trên máy, mở <strong>Cài đặt → Máy bot</strong> và kiểm tra quyền dùng máy. Nếu ứng dụng báo chưa tải được thành phần điều khiển, kiểm tra mạng rồi thử lại. Trên Mac, kiểm tra <a href="#may-tinh">Trợ năng và Ghi màn hình</a>.</p>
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
  <p><strong>Khi máy bot dùng thử hết giờ:</strong> Kiểm tra hạn mức đang hiển thị trong VNBot. Nếu đang làm dở, ghi lại bước cần tiếp tục.</p></details>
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
    <p>Để đọc ảnh, chọn mô hình hỗ trợ ảnh. Để tạo ảnh, kiểm tra <a href="#mo-hinh">nguồn tạo ảnh</a>. Nếu cuộc trò chuyện đã quá dài, mở chat mới và gửi lại phần thông tin cần dùng.</p>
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
  </div></section>

<!-- 20 -->
`;
