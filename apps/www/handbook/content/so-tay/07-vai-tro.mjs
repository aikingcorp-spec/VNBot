export default `<section class="ch" id="vai-tro" data-level="basic"><div class="chhead"><span class="chnum">6</span><div><h2>Bot đầu tiên và đặt vai trò</h2><span class="lv lv-basic">Cơ bản</span> <span class="muted">Mỗi bot một việc. Có 3 cách đặt vai trò.</span></div></div>
<p class="lead">Nối mô hình xong, bot <b>Chief</b> chào bạn và gợi ý vài việc. Bot làm tốt nhất khi mỗi bot chỉ lo một việc: bot chăm khách, bot báo cáo, bot đăng bài.</p>
<figure class="shot"><img src="media:cc3701c7c82b792e.webp" alt="Giao diện VNBot: thanh bên có bot Chief, khung chat có lời chào và 4 lựa chọn, nút Kết nối ứng dụng ở góc dưới trái" width="1200" height="788"><figcaption>Thanh bên trái là danh sách bot. <b>Kết nối ứng dụng</b> ở góc dưới trái dùng ở <a href="#composio">chương 8</a>.</figcaption></figure>

<h3>Tạo bot mới</h3>
<p>Bấm dấu <b>+</b> ở đầu thanh bên. Menu có <b>Bot mới</b>, <b>Cuộc trò chuyện nhóm mới</b>, <b>Không gian riêng mới</b>.</p>
<div class="shots">
  <figure class="shot" style="max-width:622px"><img src="media:2357e6523dbfde63.webp" alt="Menu dấu cộng: Bot mới, Cuộc trò chuyện nhóm mới, Không gian riêng mới" width="600" height="260"><figcaption>Menu dấu <b>+</b>.</figcaption></figure>
  <figure class="shot" style="max-width:488px"><img src="media:3f421727c32ae228.webp" alt="Hộp Bot mới: chọn hình bot, ô tên, bảng màu, Nhập bot có sẵn, Huỷ, Tạo" width="466" height="518"><figcaption>Đặt tên, chọn hình (bộ VNBot: Nón, Bánh chưng, Áo dài, Khăn rằn, Sen) và màu, bấm <b>Tạo</b>.</figcaption></figure>
</div>

<h3>Cách 1. Nhắn vai trò cho bot (dễ nhất)</h3>
<p>Nhắn bằng lời thường: bot là ai, làm việc gì, không được làm gì. Bot tóm tắt lại và <b>xin phép cập nhật Chỉ dẫn</b> bằng một thẻ duyệt. Bấm <b>Cho phép một lần</b> là xong.</p>
<pre><code>Em làm trợ lý chăm khách cho Spa Hoa Sen nhé: trả lời giá, giờ mở cửa,
soạn tin nhắc lịch hẹn, chị duyệt rồi mới gửi. Không hứa giảm giá khi chưa hỏi chị.</code></pre>
<figure class="shot"><img src="media:d96e1b19e1fbedbb.webp" alt="Khung chat với bot Chăm khách Spa: người dùng giao vai trò, đặt việc mỗi sáng 8 giờ và nhờ lưu kỹ năng; bot trả lời từng việc" width="1200" height="750"><figcaption>Lời của bot trong ảnh là câu trả lời mẫu, để bạn thấy trình tự: giao vai trò, đặt việc theo lịch, lưu kỹ năng.</figcaption></figure>
<figure class="shot mid" style="max-width:622px"><img src="media:26bec00a6442af31.webp" alt="Thẻ duyệt Cập nhật chỉ dẫn? đã chọn Cho phép một lần" width="600" height="225"><figcaption>Thẻ "Cập nhật chỉ dẫn?" bot gửi để xin đổi vai trò. Nội dung đã làm mờ.</figcaption></figure>

<h3>Cách 2. Tự viết Chỉ dẫn</h3>
<p>Bấm tên bot ở đầu khung chat để mở bảng bên phải. Mở <b>Cài đặt</b>, sửa ô <b>Chỉ dẫn</b>. Ô <b>Cách bot khác nhìn thấy</b> là một dòng mô tả để các bot khác biết hỏi đúng bot này.</p>
<div class="shots">
  <figure class="shot narrow" style="max-width:405px"><img src="media:bb8f340a7385abaa.webp" alt="Bảng bên phải của bot: Quy trình, Cài đặt (Mô hình, Thông báo, Máy tính riêng), Chỉ dẫn 5 phần và Cách bot khác nhìn thấy" width="383" height="660"><figcaption>Chỉ dẫn viết theo mẫu 5 phần. Biểu tượng đồng hồ cạnh chữ Chỉ dẫn là lịch sử để lấy lại bản cũ.</figcaption></figure>
  <div>
<p><b>Mẫu Chỉ dẫn 5 phần</b></p>
<pre><code>1. Vai trò: Em là trợ lý chăm khách của Spa Hoa Sen.
2. Việc chính: trả lời giá, giờ mở cửa; soạn tin nhắc lịch hẹn.
3. Không được làm: không hứa giảm giá, không tự gửi tin cho khách.
4. Giọng: lịch sự, xưng "em", gọi "anh/chị".
5. Khi không chắc: hỏi lại chị Lan.</code></pre>
<p>Cũng trong bảng này: chọn <b>Mô hình</b> riêng cho bot, bật <b>Thông báo</b>, bật <b>Máy tính riêng</b> khi bot cần tệp và đăng nhập tách khỏi bot khác.</p>
  </div>
</div>

<h3>Cách 3. Dùng Kho bot</h3><p>Mở <strong>Kho bot</strong>, chọn mẫu rồi đọc phần xem trước. Chọn <strong>Tạo bot</strong> nếu mẫu dùng được với tài khoản của bạn. Khi thấy <strong>Có bản mới</strong>, mở để xem thay đổi trước khi bấm <strong>Cập nhật</strong>.</p><figure class="shot mid"><img loading="lazy" src="media:548882e17d64e55e.webp" width="776" height="707" alt="Danh sách các mẫu trong Kho bot"><figcaption>Chọn một mẫu theo công việc của bạn.</figcaption></figure><figure class="shot mid"><img loading="lazy" src="media:4312801e52f610cf.webp" width="776" height="300" alt="Mẫu Bản tin buổi sáng có nút Tạo bot"><figcaption>Xem trước mẫu rồi bấm Tạo bot.</figcaption></figure>



<h3>Các nút trong khung chat</h3>
<ul>
  <li>Gõ tin, bấm Enter. Bot đang làm vẫn nhắn tiếp được.</li>
  <li>Nút <b>+</b> bên trái ô nhắn: đính kèm ảnh, PDF, Excel, Word.</li>
  <li>Nút ■ hoặc phím <kbd>Esc</kbd>: dừng lượt bot đang chạy.</li>
  <li>Gõ <b>@</b> để gọi bot khác, gõ <b>/</b> ở đầu tin để chọn kỹ năng.</li>
  <li>Biểu tượng chuông (Hoạt động): xem bot nào đang chạy, bot nào chờ bạn. Kính lúp hoặc <kbd>Ctrl</kbd>+<kbd>K</kbd>: tìm nhanh.</li>
</ul>
<h3>Xuất và nhập file bot</h3>
<p class="path"><strong>Người gửi</strong> · Mở bảng của bot → ⋯ → Xuất file bot</p>
<p class="path"><strong>Người nhận</strong> · Mở mục Nhập file bot → chọn tệp → xem trước → Nhận bot</p>
<p>Đọc lại lời dặn, kỹ năng và quy trình trước khi gửi <code>vnbot.bot.json</code>. Sau khi nhận, mở bot mới, kiểm tra kết nối cần dùng và bật lại từng lịch khi đã sẵn sàng.</p>
<h3>Nhập bot từ công cụ khác</h3><p>Mở Nhập bot có sẵn và chọn công cụ bạn đang dùng.</p><figure class="shot mid modal" style="max-width:622px"><img loading="lazy" src="media:147e4c1be37d9aac.webp" width="1170" height="506" alt="Hộp Nhập bot có sẵn với các lựa chọn Nhập file bot, Grok Bot, Hermes, OpenClaw và Bot khác"><figcaption>Chọn <b>Nhập file bot</b> ở hàng trên nếu bạn có tệp <code>vnbot.bot.json</code>. Nếu chuyển bot từ công cụ khác, chọn một trong bốn mục bên dưới.</figcaption></figure><h3>Chia sẻ bot bằng liên kết</h3><p>Mở bảng bot và chọn <strong>⋯ → Chia sẻ bot</strong> nếu mục này hiện. Chọn người nhận, số lượt nhận và thời hạn nếu cần. Bấm <strong>Tạo liên kết chia sẻ</strong> rồi gửi riêng cho người nhận.</p><figure class="shot narrow" style="max-width:404px"><img loading="lazy" src="media:50f7139236046680.webp" width="382" height="198" alt="Menu ba chấm của bot với các mục Xuất file bot, Chia sẻ bot và Xuất"><figcaption>Chọn <b>Xuất file bot</b> để tải tệp <code>vnbot.bot.json</code> gửi người khác, <b>Chia sẻ bot</b> để tạo liên kết, hoặc <b>Xuất</b> để lưu bản <code>-export.json</code>.</figcaption></figure><figure class="shot narrow" style="max-width:442px"><img loading="lazy" src="media:4271cbf50b5f5b3f.webp" width="420" height="265" alt="Hộp Chia sẻ Chăm khách Spa với mục Tùy chọn và nút Tạo liên kết chia sẻ"><figcaption>Mở <b>Tùy chọn</b> nếu muốn giới hạn người nhận, số lượt hoặc thời hạn, rồi bấm <b>Tạo liên kết chia sẻ</b>.</figcaption></figure><p>Người nhận mở liên kết, xem trước và chọn nhận bot. Quy trình mới nhận ở trạng thái tạm dừng để người nhận kiểm tra trước khi bật.</p></section>

<!-- 7 -->
`;
