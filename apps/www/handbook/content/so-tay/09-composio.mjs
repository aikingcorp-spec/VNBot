export default `<section class="ch" id="composio" data-level="mid"><div class="chhead"><span class="chnum">8</span><div><h2>Lấy khóa Composio (bắt buộc để nối ứng dụng)</h2><span class="lv lv-mid">Dùng hằng ngày</span> <span class="muted">Làm một lần, khoảng 5 phút. Composio miễn phí để bắt đầu.</span></div></div>
<p class="lead">Danh mục ứng dụng của VNBot (Gmail, Google Drive, Sheet, Calendar, Facebook, X, Notion, Slack và hàng trăm ứng dụng khác) chạy qua dịch vụ Composio. Người cài VNBot nhập <b>một khóa dự án Composio</b> một lần. Sau đó mỗi người tự nối tài khoản ứng dụng của mình.</p>

<div class="callout warn"><b>Người mới hay nhầm loại khóa.</b> Composio có 2 khu vực:
<ul>
  <li><b>PLATFORM</b> (khi chọn "Build an Agent with Composio SDK"): có <b>khóa dự án bắt đầu bằng <code>ak_</code></b>. <b>VNBot cần khóa này.</b></li>
  <li><b>FOR YOU</b> (khi chọn "Use with my Claude, Codex, Cursor"): khóa bắt đầu bằng <code>ck_</code>, dùng cho ứng dụng khác. VNBot sẽ báo lỗi nếu dán khóa này.</li>
</ul></div>

<ol class="steps">
  <li><b>Trong VNBot: mở Kết nối ứng dụng, chọn "Kết nối bằng khóa Composio của bạn", bấm "Lấy khóa dự án"</b><p>Nút <b>Kết nối ứng dụng</b> ở góc dưới trái thanh bên mở hộp <b>Tích hợp</b>. Liên kết <b>Lấy khóa dự án</b> mở trang dashboard.composio.dev trong trình duyệt.</p>
    <figure class="shot"><img src="media:94db893c839175a5.webp" alt="Hộp Tích hợp: lựa chọn Kết nối bằng khóa Composio của bạn, liên kết Lấy khóa dự án, ô Khóa API Composio của bạn và nút Kiểm tra và lưu" width="1120" height="330"><figcaption>Ba chỗ cần dùng: kiểu kết nối, Lấy khóa dự án, Kiểm tra và lưu.</figcaption></figure></li>
  <li><b>Đăng nhập Composio</b><p>Đăng nhập bằng Google hoặc email. Chưa có tài khoản thì tạo mới, miễn phí.</p></li>
  <li><b>Composio hỏi "How do you want to use Composio?": chọn "Build an Agent with Composio SDK"</b><p>Đây là chỗ hay chọn nhầm. <b>Không</b> chọn ô trên "Use with my Claude, Codex, Cursor etc.".</p>
    <figure class="shot mid" style="max-width:602px"><img src="media:c04ffe317a8e2ef8.webp" alt="Composio hỏi How do you want to use Composio, hai lựa chọn: Use with my Claude Codex Cursor và Build an Agent with Composio SDK (khoanh đỏ)" width="580" height="625"><figcaption>Chọn ô dưới: <b>Build an Agent with Composio SDK</b>.</figcaption></figure></li>
  <li><b>Kiểm tra góc trên trái ghi PLATFORM</b><p>Nếu góc trên trái ghi <b>FOR YOU</b> và trang có tiêu đề "Connect Agents" là bạn đang ở sai khu vực. Bấm <b>Switch</b> cạnh đó, chọn <b>Platform</b>.</p>
    <div class="shots">
      <figure class="shot"><img src="media:8d2686ef33cefc60.webp" alt="Composio khu vực FOR YOU, trang Connect Agents, nút Switch" width="1060" height="420"><figcaption>Ghi <b>FOR YOU</b>: bấm <b>Switch</b> để đổi.</figcaption></figure>
      <figure class="shot"><img src="media:dd544318d423025a.webp" alt="Composio khu vực PLATFORM, trang Getting Started có nút Create API key, menu trái có API Keys" width="1200" height="397"><figcaption>Ghi <b>PLATFORM</b>, menu trái có <b>API Keys</b>.</figcaption></figure>
    </div></li>
  <li><b>Vào API Keys, bấm Create API Key</b><p>Ở menu trái chọn <b>API Keys</b> (hoặc ở Getting Started bấm <b>Create API key</b>).</p>
    <figure class="shot"><img src="media:d15706c803912a8f.webp" alt="Trang API Keys của Composio với nút Create API Key" width="1200" height="550"><figcaption>Trang API Keys khi chưa có khóa nào.</figcaption></figure></li>
  <li><b>Đặt tên, để nguyên quyền, bấm Create</b><p>Gõ tên dễ nhớ, ví dụ <b>VNBot</b>. Để nguyên <b>Read All</b> và <b>Write All</b> được tích. Bấm <b>Create</b>, rồi bấm sao chép khóa vừa hiện. Khóa bắt đầu bằng <code>ak_</code> và <b>chỉ hiện đủ một lần</b>.</p>
    <figure class="shot mid"><img src="media:de9bf17346b100ef.webp" alt="Hộp Create API key: ô Name, Read All và Write All đã tích, nút Create" width="1008" height="745"><figcaption>Ô Name và nút Create được khoanh đỏ.</figcaption></figure></li>
  <li><b>Dán khóa vào VNBot, bấm "Kiểm tra và lưu"</b><p>Dán vào ô <b>Khóa API Composio của bạn</b>. Thành công thì dòng trên cùng đổi thành <b>Đã kết nối Composio</b> và danh sách ứng dụng hiện ra.</p>
    <figure class="shot"><img src="media:3607c18c16d00362.webp" alt="Hộp Tích hợp: khóa đã dán (ẩn bằng dấu chấm), nút Kiểm tra và lưu, danh sách Gmail, Google Calendar, Google Drive, Slack, Notion" width="1200" height="543"><figcaption>Khóa đã dán hiện dạng dấu chấm. Bấm <b>Kiểm tra và lưu</b>.</figcaption></figure></li>
</ol>
<div class="callout note">Đổi khóa: dán khóa mới vào ô <b>Dán khóa thay thế</b>. Gỡ khóa: bấm <b>Gỡ khóa</b>. Người được mời vào máy không phải nhập lại khóa, chỉ nối tài khoản ứng dụng của mình.</div>
</section>

<!-- 9 -->
`;
