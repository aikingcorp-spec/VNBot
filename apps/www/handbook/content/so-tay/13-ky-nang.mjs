export default `<section class="ch" id="ky-nang" data-level="mid"><div class="chhead"><span class="chnum">12</span><div><h2>Trí nhớ và dạy kỹ năng</h2><span class="lv lv-mid">Dùng hằng ngày</span> <span class="muted">Cho bot nhớ đúng và làm đều tay.</span></div></div>
<h3>Trí nhớ</h3>
<ul>
  <li><b>Trí nhớ dùng chung</b> (<span class="ui">Cài đặt → Trí nhớ</span>, tệp <code>MEMORY.md</code>): điều mọi bot trong không gian cần biết như tên công ty, giờ mở cửa, cách viết báo cáo.</li>
  <li><b>Trí nhớ của từng bot</b>: ghi chú bot tự viết khi làm việc.</li>
  <li>Nói thẳng cũng được: "nhớ là hóa đơn nhà cung cấp lưu vào thư mục Kế toán/2026".</li>
</ul>
<pre><code>Tên doanh nghiệp: Spa Hoa Sen, 12 Nguyễn Trãi, Q.1, TP.HCM.
Giờ mở cửa: 9:00 đến 21:00, nghỉ thứ Hai.
Xưng hô với khách: "chị/anh", ký tên "Hoa Sen Spa".
Không bao giờ hứa giảm giá khi chưa hỏi chủ.</code></pre><figure class="shot mid" style="max-width:682px"><img loading="lazy" src="media:0d74393c50a86e21.webp" width="660" height="452" alt="Cài đặt → Trí nhớ hiển thị mục Trí nhớ dùng chung (MEMORY.md) và Kết nối nhà cung cấp trí nhớ"><figcaption><b>Cài đặt → Trí nhớ</b>: lưu thông tin dùng chung vào <code>MEMORY.md</code> để mọi bot trong không gian đều biết.</figcaption></figure>

<h3 id="day-ky-nang">Dạy kỹ năng: 3 cách</h3>
<p><b>Kỹ năng</b> là cách làm một việc viết thành các bước. Bot tự dùng khi gặp việc khớp, hoặc bạn gõ <b>/</b> ở đầu tin để gọi.</p>
<ol class="steps">
  <li><b>Làm cùng bot một lần, rồi nhắn "lưu cách làm này thành kỹ năng"</b><p>Cách dễ nhất. Bot tự viết các bước để lần sau nó và các bot khác làm lại đúng như vậy.</p></li>
  <li><b>Tự viết: menu tài khoản → Kỹ năng → Kỹ năng mới</b><p>Gồm tên, một dòng mô tả "khi nào dùng", và các bước. Bấm <b>Lưu</b>.</p>
    <figure class="shot"><img src="media:24bba9067bdab8c1.webp" alt="Hộp Kỹ năng: ô Kỹ năng mới đang viết kỹ năng nhắc lịch hẹn spa với tên, mô tả và 3 bước; bên dưới là mục Duyệt các kỹ năng làm sẵn" width="920" height="460"><figcaption>Viết theo mẫu: <code>name</code>, <code>description</code> (khi nào dùng), rồi các bước. Mục <b>Duyệt</b> bên dưới có kỹ năng làm sẵn, bấm <b>Thêm</b>.</figcaption></figure></li>
  <li><b>Dạy bằng cách làm mẫu (Dạy một việc)</b><p>Mở máy tính của bot, chọn <b>Dạy một việc</b>, mô tả kết quả, bấm <b>Bắt đầu ghi</b> rồi tự làm việc đó trên màn hình. Gõ mật khẩu bằng <b>Nhập liệu được bảo vệ</b>. Bấm <b>Dừng dạy bot</b>: bot gửi <b>Bản nháp kỹ năng</b> để bạn sửa và lưu, hoặc <b>Thêm vào quy trình</b>.</p></li>
</ol>
<pre><code>---
name: nhac-lich-hen-spa
description: Soạn tin nhắc lịch hẹn ngày mai cho khách spa. Dùng khi chủ nhắn "nhắc lịch".
---
1. Đọc lịch ngày mai trong Google Calendar "Lịch spa".
2. Mỗi khách một tin, tối đa 3 câu: giờ, dịch vụ, kỹ thuật viên.
3. Gửi danh sách cho chủ duyệt. Không tự gửi cho khách.</code></pre>
<p class="muted">Kỹ năng thêm <b>Từ GitHub</b> chỉ là hướng dẫn, đoạn mã đi kèm không được chạy. Kỹ năng <b>VNBot</b> có sẵn giúp bot đọc hướng dẫn tại vnbot.run/help để trả lời bạn cách dùng VNBot.</p>
</section>

<!-- 13 -->
`;
