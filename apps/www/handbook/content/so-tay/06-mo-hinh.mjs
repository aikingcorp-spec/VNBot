export default `<section class="ch" id="mo-hinh" data-level="basic"><div class="chhead"><span class="chnum">5</span><div><h2>Nối mô hình AI (bộ não)</h2><span class="lv lv-basic">Cơ bản</span> <span class="muted">Gói ChatGPT, gói Claude hoặc khóa API.</span></div></div>
<p class="lead">Đăng nhập xong, VNBot hiện màn hình <b>Kết nối mô hình</b>. Bấm ô <b>Nhà cung cấp</b> để chọn. Sau này đổi hoặc thêm ở <span class="ui">Cài đặt → Mô hình</span>.</p>
<figure class="shot mid" style="max-width:652px"><img src="media:3417d7c9eb09fd99.webp" alt="Danh sách nhà cung cấp: Gói đăng ký ChatGPT, Gói đăng ký Claude, OpenAI API, Anthropic API, OpenRouter, Google..." width="630" height="790"><figcaption>Sáu dòng đầu là lựa chọn phổ biến.</figcaption></figure>
<table class="tbl">
<tbody><tr><th>Bạn đang có</th><th>Chọn</th><th>Cách kết nối</th></tr>
<tr><td>Gói ChatGPT (Plus, Pro, Business)</td><td><b>Gói đăng ký ChatGPT</b></td><td>Đăng nhập và xác minh bằng mã thiết bị khi được yêu cầu.</td></tr>
<tr><td>Gói Claude (Pro, Max)</td><td><b>Gói đăng ký Claude</b></td><td>Dùng hạn mức của gói. Đăng nhập trên trang Claude rồi dán mã về VNBot.</td></tr>
<tr><td>Gói Grok</td><td><b>xAI</b></td><td>Đăng nhập Grok. Kết nối này còn dùng lại được cho giọng nói (<a href="#giong-noi">chương 14</a>).</td></tr>
<tr><td>Khóa API</td><td><b>OpenAI API</b>, <b>Anthropic API</b>, <b>Google</b>, <b>OpenRouter</b>...</td><td>Dán khóa API của nhà cung cấp trong Cài đặt → Mô hình.</td></tr>
<tr><td>Mô hình tự chạy (Ollama, LM Studio)</td><td><b>OpenAI-compatible</b></td><td>Dán URL máy chủ, bấm <b>Tìm mô hình</b>. Dành cho người rành kỹ thuật.</td></tr>
</tbody></table>

<h3 id="chatgpt">Nối gói ChatGPT, từng bước</h3>
<ol class="steps">
  <li><b>Bật đăng nhập bằng mã thiết bị trong ChatGPT</b> <span class="lv lv-mid">Làm một lần</span><p>Mở <a href="https://chatgpt.com/settings/security" target="_blank" rel="noopener">chatgpt.com → Cài đặt → Bảo mật và đăng nhập</a>, kéo xuống cuối, bật <b>Bật đăng nhập bằng mã thiết bị cho Codex, Excel, PowerPoint và Word</b>. Bỏ qua bước này thì bước 4 sẽ lỗi.</p>
    <figure class="shot mid"><img src="media:44486ae2f92ed6d5.webp" alt="Cài đặt bảo mật ChatGPT: công tắc Bật đăng nhập bằng mã thiết bị cho Codex đã bật" width="830" height="300"><figcaption>Công tắc chuyển xanh là đã bật.</figcaption></figure></li>
  <li><b>Trong VNBot chọn Gói đăng ký ChatGPT, bấm đăng nhập</b><p>VNBot mở tab <code>auth.openai.com/codex/device</code> trong trình duyệt và hiện một mã 9 ký tự kèm nút <b>Sao chép</b>. Cửa sổ VNBot đứng chờ, đừng tắt.</p>
    <figure class="shot mid" style="max-width:632px"><img src="media:76bf7852cebe9292.webp" alt="VNBot hiện mã thiết bị 9 ký tự và nút Sao chép" width="610" height="400"><figcaption>Mã hết hạn sau khoảng 15 phút.</figcaption></figure></li>
  <li><b>Đăng nhập ChatGPT trong tab vừa mở</b><p>Dùng đúng tài khoản đang có gói trả phí.</p></li>
  <li><b>Dán mã, bấm Tiếp tục, cho phép</b><p>Khi thấy <b>Đã đăng nhập vào Codex</b>, quay lại VNBot.</p>
    <figure class="shot narrow"><img src="media:0824df832a110877.webp" alt="Trang OpenAI: nhập mã 9 ký tự, cảnh báo bảo mật và nút Tiếp tục" width="500" height="660"><figcaption>Chỉ nhập mã do VNBot của bạn hiện ra.</figcaption></figure></li>
  <li><b>VNBot tự nhận kết nối</b><p>Chọn mô hình nếu được hỏi, bấm <b>Tiếp tục</b>. Khung chat với bot Chief mở ra.</p></li>
</ol>
<div class="callout warn"><b>Trang ChatGPT báo chữ đỏ "Bật tính năng đăng nhập bằng mã thiết bị..."</b>: bạn chưa làm bước 1. Bật công tắc đó, trong VNBot bấm Hủy rồi đăng nhập lại để lấy mã mới.
<figure class="shot narrow" style="margin-bottom:0"><img src="media:c83b83b0f4df1e62.webp" alt="Lỗi trên trang OpenAI: Bật tính năng đăng nhập bằng mã thiết bị cho Codex" width="500" height="340"><figcaption>Thông báo lỗi khi chưa bật mã thiết bị.</figcaption></figure></div>

<h3>Mô hình chính, dự phòng, phê duyệt, điều khiển máy tính</h3>
<ul>
  <li><b>Mô hình chính</b>: mọi bot dùng nếu bạn không chọn khác.</li>
  <li><b>Thêm mô hình dự phòng</b>: dùng khi mô hình chính lỗi hoặc hết hạn mức, ví dụ gói ChatGPT hết lượt thì chuyển sang khóa OpenRouter.</li>
  <li><b>Mô hình phê duyệt</b>: mô hình nhanh, rẻ để duyệt hành động khi Phê duyệt ở chế độ Tự động.</li>
  <li><b>Mô hình điều khiển máy tính</b>: mô hình nhìn được màn hình, dùng khi bot thao tác trên trình duyệt.</li>
</ul>
<div class="callout warn">Chỉ dán khóa vào ô khóa API hoặc Kho bảo mật. Không bao giờ dán khóa vào khung chat.</div>
<h3>Tạo ảnh</h3><p>Đã nối <b>Gói đăng ký ChatGPT</b> là tạo ảnh được ngay. Bạn cũng có thể dùng khóa API OpenAI, OpenRouter hoặc <a href="#grok-cli">Grok CLI</a>. Nếu bot báo chưa có nguồn tạo ảnh, mở <strong>Cài đặt → Mô hình</strong> để kiểm tra hoặc thêm kết nối.</p></section>

<!-- 6 -->
`;
