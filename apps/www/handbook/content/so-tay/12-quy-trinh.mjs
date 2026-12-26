export default `<section class="ch" id="quy-trinh" data-level="mid"><div class="chhead"><span class="chnum">11</span><div><h2>Việc tự chạy theo lịch (Quy trình)</h2><span class="lv lv-mid">Dùng hằng ngày</span> <span class="muted">Bot làm việc khi bạn không ngồi gõ.</span></div></div>
<p class="lead"><b>Quy trình</b> là một lời nhắn bot tự chạy theo lịch hoặc khi có thay đổi. Mỗi lần chạy, bot báo kết quả vào khung chat của nó.</p>
<h3>Cách nhanh nhất: nhắn bot</h3>
<ul>
  <li>"Mỗi ngày làm việc lúc 8 giờ sáng, tóm tắt lịch hẹn và email chưa đọc."</li>
  <li>"Thứ Hai hằng tuần, xem trang bảng giá của 3 đối thủ và báo chỗ thay đổi."</li>
  <li>"20 phút nữa nhắc tôi gọi cho chị Hạnh."</li>
</ul>
<h3>Tự tạo</h3>
<div class="shots">
  <figure class="shot narrow" style="max-width:405px"><img src="media:3ff7d4bd24e87ce8.webp" alt="Màn hình Quy trình: công tắc Đang hoạt động, nút Chạy ngay, ô Tên, ô Chỉ dẫn, menu Thêm điều kiện kích hoạt gồm Theo lịch, Tin nhắn Slack, Khi có thay đổi, Sự kiện Git, Webhook" width="383" height="500"><figcaption>Bảng của bot → <b>Quy trình mới</b> → <b>Thêm điều kiện kích hoạt</b>.</figcaption></figure>
  <ol class="steps">
    <li><b>Bấm tên bot, chọn Quy trình mới</b></li>
    <li><b>Đặt Tên, viết Chỉ dẫn</b><p>Nói rõ lấy dữ liệu ở đâu, kết quả trình bày thế nào, việc gì không được làm.</p></li>
    <li><b>Thêm điều kiện kích hoạt</b><p><b>Theo lịch</b> (giờ, ngày, tuần...), <b>Khi có thay đổi</b> (kiểm tra ngắn nhất 5 phút một lần), <b>Webhook</b>, <b>Sự kiện Git</b>, <b>Tin nhắn Slack</b>.</p></li>
    <li><b>Bấm Chạy ngay để thử, rồi Lưu</b><p>Xem kết quả trong <b>Lịch sử chạy</b>. Tắt <b>Đang hoạt động</b> để tạm dừng.</p></li>
  </ol>
</div>
<div class="callout tip"><b>Mỗi lần chạy đều tốn hạn mức.</b> Chạy mỗi 5 phút là 288 lần một ngày. Chọn tần suất thấp nhất đủ dùng. Lịch chạy theo múi giờ trong <span class="ui">Cài đặt → Chung</span>. Máy tắt hoặc ngủ thì lịch không chạy.</div>

<h3 id="cong-thuc">Công thức mẫu</h3>
<div class="recipe">
  <div class="rh"><span class="biz">Spa, thẩm mỹ</span><h4>Nhắc lịch hẹn ngày mai</h4></div>
  <p><b>Cần nối</b>: Google Calendar. <b>Chạy</b>: mỗi ngày 20:00.</p>
<pre><code>Đọc lịch hẹn ngày mai trong Google Calendar "Lịch spa".
Với mỗi khách: soạn tin nhắc lịch ngắn có giờ, dịch vụ, tên kỹ thuật viên. Không quá 3 câu.
Gửi tôi danh sách tin đã soạn để tôi duyệt. Không tự gửi cho khách.</code></pre>
</div>
<div class="recipe">
  <div class="rh"><span class="biz">Quán ăn</span><h4>Báo cáo doanh thu đầu tuần</h4></div>
  <p><b>Cần nối</b>: Google Sheet. <b>Chạy</b>: thứ Hai 8:00.</p>
<pre><code>Mở bảng "Doanh thu 2026". So tuần trước với tuần liền trước.
Viết 5 gạch đầu dòng: tổng, chênh lệch %, 3 món bán chạy, 3 món bán chậm, một đề xuất.
Số tiền ghi dạng đồng Việt Nam. Thiếu số liệu thì ghi rõ, không đoán.</code></pre>
</div>
<div class="recipe">
  <div class="rh"><span class="biz">Marketing</span><h4>Lịch bài đăng fanpage tuần</h4></div>
  <p><b>Cần nối</b>: Facebook, Google Sheet. <b>Chạy</b>: thứ Sáu 15:00.</p>
<pre><code>Đọc sheet "Ý tưởng nội dung" tab Tuần tới.
Viết 5 bài đăng Facebook, mỗi bài dưới 120 chữ, giọng thân thiện, kèm gợi ý ảnh.
Gửi tôi bảng: ngày đăng, nội dung, ảnh. Chỉ đăng sau khi tôi duyệt từng bài.</code></pre>
</div>
</section>

<!-- 12 -->
`;
