export default `<section class="ch" id="khong-gian" data-level="adv"><div class="chhead"><span class="chnum">17</span><div><h2>Không gian, lời mời, kết nối từ xa</h2><span class="lv lv-adv">Nâng cao</span> <span class="muted">Tách việc, mời người, mở từ nơi khác.</span></div></div>
<h3>Không gian</h3>
<p>Tách bot và dữ liệu theo nhóm việc, ví dụ "Cửa hàng" và "Cá nhân". Dấu <b>+</b> → <b>Không gian riêng mới</b>. Xóa không gian sẽ xóa bot trong đó và không hoàn tác được.</p>
<h3>Mời người vào một Space</h3>
<p>Mở Space cần chia sẻ. Nếu có quyền mời, chọn <strong>Mời</strong> và gửi liên kết riêng cho người nhận. Người nhận mở liên kết và đăng nhập bằng email của mình.</p><figure class="shot mid" style="max-width:682px"><img loading="lazy" src="media:9421f5be67ae7fb7.webp" width="660" height="452" alt="Cài đặt Không gian Spa Hoa Sen với nút Mời mở ra hai lựa chọn Mời qua email và Sao chép link mời"><figcaption>Trong cài đặt Không gian, bấm <b>Mời</b> để chọn <b>Mời qua email</b> hoặc <b>Sao chép link mời</b> gửi riêng cho người nhận.</figcaption></figure>
<div class="doi-may-ket-noi">
<h3 id="may-chu-co-san">Đổi máy kết nối</h3>
<p>Dùng mục này khi quản trị viên đã gửi địa chỉ HTTPS của máy chủ VNBot. Nếu muốn mở VNBot trên máy của bạn hoặc Máy Team từ thiết bị khác qua <strong>Cổng điều khiển từ xa</strong>, xem <a href="#cong-dieu-khien-tu-xa">hướng dẫn Cổng điều khiển từ xa bên dưới</a>.</p>
<p>Nếu dùng máy chủ công ty, hãy chọn máy chủ trước khi nhập email và mã đăng nhập.</p>
<p>Trên Windows, mở VNBot và nhấn <kbd>Ctrl+Shift+K</kbd> để mở <strong>Thiết lập VNBot</strong>.</p>
<ol>
  <li>Nếu thấy lựa chọn <strong>Máy chủ có sẵn</strong>, bấm vào đó.</li>
  <li>Dán địa chỉ HTTPS quản trị viên gửi vào ô <strong>Địa chỉ máy chủ</strong>, ví dụ <code>https://vnbot.example.com</code>. Để nguyên mục <strong>Tiêu đề</strong> trừ khi quản trị viên yêu cầu điền và cung cấp tên cùng giá trị.</li>
  <li>Bấm <strong>Kiểm tra kết nối</strong>.</li>
  <li>Bấm <strong>Tiếp tục</strong>, rồi đăng nhập vào máy chủ đã chọn.</li>
</ol>
<figure class="shot"><a href="https://vnbot.run/help/vnbot-playbook-doi-may-chu-0.6.1-chon-may-chu-anh-moi.webp"><img src="https://vnbot.run/help/vnbot-playbook-doi-may-chu-0.6.1-chon-may-chu-anh-moi.webp" width="930" height="270" alt="Bước 1: lựa chọn Máy chủ có sẵn được khoanh vàng."></a><figcaption>Bước 1 · Chọn Máy chủ có sẵn.</figcaption></figure>
<figure class="shot"><a href="https://vnbot.run/help/vnbot-playbook-doi-may-chu-0.6.1-nhap-dia-chi-anh-moi.webp"><img src="https://vnbot.run/help/vnbot-playbook-doi-may-chu-0.6.1-nhap-dia-chi-anh-moi.webp" width="930" height="445" alt="Bước 2: ô Địa chỉ máy chủ. Bước 3: nút Kiểm tra kết nối. Bước 4: nút Tiếp tục."></a><figcaption>Bước 2–4 · Nhập địa chỉ, kiểm tra kết nối rồi bấm Tiếp tục.</figcaption></figure>
<p>Ảnh chụp VNBot 0.6.1 trên Windows. <a href="https://vnbot.run/help/vnbot-playbook-doi-may-chu-0.6.1-anh-moi.webp">Mở ảnh ghép cỡ lớn</a>.</p>
<p>Nếu không thấy lựa chọn <strong>Máy chủ có sẵn</strong> hoặc không kết nối được, kiểm tra lại địa chỉ và hỏi quản trị viên xem có cần dùng mạng công ty hay không. Dữ liệu hiện có vẫn ở nơi lưu ban đầu khi bạn đổi máy chủ.</p>
</div>
<h3 id="cong-dieu-khien-tu-xa">Mở đúng VNBot từ xa</h3><ol>
    <li>Trên máy giữ dữ liệu, mở <strong>Cài đặt → Điều khiển từ xa</strong> nếu mục này có trong tài khoản của chủ máy.</li>
    <li>Bật điều khiển từ xa. Giữ máy giữ dữ liệu bật và có mạng.</li>
    <li>Trên thiết bị khác, mở <a href="https://app.vnbot.run">Cổng điều khiển từ xa</a> và chọn đúng nơi muốn vào nếu có nhiều lựa chọn.</li>
  </ol>
<p>Cổng điều khiển từ xa mở VNBot đang chạy trên máy của bạn hoặc máy Team. Nếu muốn bot chạy khi máy của bạn tắt, mở đúng không gian làm việc trên VNBot Cloud nếu tài khoản của bạn có quyền truy cập.</p>
<p>Nếu đã nhận lời mời mà chưa thấy <strong>Space</strong>, mở menu tài khoản, kiểm tra đúng email và chọn đúng <strong>Tổ chức</strong> nếu bạn tham gia nhiều nơi.</p>

<figure class="shot mid" style="max-width:602px"><img loading="lazy" src="media:3015f8f46486d3bc.webp" width="580" height="384" alt="Cổng điều khiển từ xa hiển thị máy Ngoại tuyến và máy Sẵn sàng kèm nút Mở"><figcaption>Kiểm tra trạng thái máy (<b>Sẵn sàng</b> hay <b>Ngoại tuyến</b>) trước khi bấm <b>Mở</b> đúng máy.</figcaption></figure></section>

<!-- 18 -->
`;
