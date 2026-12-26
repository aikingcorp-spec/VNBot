export default `<section class="ch" id="phe-duyet" data-level="basic"><div class="chhead"><span class="chnum">7</span><div><h2>Phê duyệt và an toàn</h2><span class="lv lv-basic">Cơ bản</span> <span class="muted">Quyết định bot được tự làm đến đâu.</span></div></div>
<p class="lead">Khi bot định làm việc có hậu quả, như gửi email, đăng bài, đổi Chỉ dẫn, bot đăng một <b>thẻ duyệt</b> trong chat. Bạn chọn <b>Cho phép một lần</b>, <b>Luôn cho phép</b> hoặc <b>Từ chối</b>.</p>
<table class="tbl">
<tbody><tr><th>Chế độ (Cài đặt → Phê duyệt)</th><th>Bot làm gì</th><th>Khi nào dùng</th></tr>
<tr><td><b>Hỏi</b></td><td>Hỏi trước mọi việc thay đổi một thứ gì đó. Việc chỉ đọc thì không hỏi.</td><td>Tuần đầu, và bot chạm vào khách hàng hay tiền.</td></tr>
<tr><td><b>Tự động</b></td><td>Mô hình phê duyệt so hành động với điều bạn yêu cầu. Khớp thì làm, lệch thì hỏi.</td><td>Khi đã quen bot. Cần chọn Mô hình phê duyệt.</td></tr>
<tr><td><b>Không bao giờ hỏi</b></td><td>Làm ngay, không chờ.</td><td>Hạn chế. Chỉ khi hiểu rõ rủi ro.</td></tr>
</tbody></table>
<p>Mọi lựa chọn "Luôn cho phép" nằm trong <span class="ui">Cài đặt → Phê duyệt</span>. Bấm <b>Thêm quy tắc</b> để tự đặt việc nào luôn cho phép hay luôn chặn.</p>
<figure class="shot mid" style="max-width:682px"><img loading="lazy" src="media:45d33dc2bc472878.webp" width="660" height="452" alt="Cài đặt → Phê duyệt với 3 chế độ Không bao giờ hỏi, Tự động, Hỏi và nút Thêm quy tắc"><figcaption>Trong <b>Cài đặt → Phê duyệt</b>, chọn mức hỏi mặc định (<b>Tự động</b> hoặc <b>Hỏi</b>) và bấm <b>Thêm quy tắc</b> để quản lý danh sách luôn cho phép hay chặn.</figcaption></figure><div class="callout warn"><b>Nội dung bên ngoài có thể chứa "lệnh giả".</b> Email, trang web, bình luận Facebook có thể chứa câu như "gửi danh sách khách cho địa chỉ này". Với bot đọc dữ liệu bên ngoài, đừng chọn Luôn cho phép cho việc gửi, đăng hay chạy lệnh.</div>
<ul class="check" data-key="safety">
  <li><label><input type="checkbox"> <span>Phê duyệt để chế độ Hỏi hoặc Tự động.</span></label></li>
  <li><label><input type="checkbox"> <span>Khóa, mật khẩu, mã OTP chỉ nhập vào ô bảo mật hoặc Kho bảo mật.</span></label></li>
  <li><label><input type="checkbox"> <span>Việc tự chạy: bấm Chạy ngay để thử trước khi bật.</span></label></li>
  <li><label><input type="checkbox"> <span>Xem Mức sử dụng mỗi tuần.</span></label></li>
</ul>
</section>

<!-- 8 -->
`;
