// Builds the published handbook: `node build.mjs` writes out/worker.js (needs Node 24 and rustc).
import { readFileSync, writeFileSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import pages from "./content/pages.mjs";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const OUT = `${HERE}out`;
const OUT_WORKER = `${OUT}/worker.js`;
const OUT_HTML = `${OUT}/handbook.html`;
const OUT_MD = `${OUT}/handbook.md`;
rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });

// 1. The published files this handbook grew from, with pictures and fonts put back inline.
const media = (name) => readFileSync(`${HERE}content/media/${name}`).toString("base64");
const inline = (text) =>
  text.replace(/media:([0-9a-f]{16}\.(webp|woff2))/g, (_, name, ext) => `data:${ext === "webp" ? "image" : "font"}/${ext};base64,${media(name)}`);
const live = Object.fromEntries(pages.map(([key, value]) => [key, typeof value === "string" ? inline(value) : media(value.media)]));

const oldSoTay = live["/help/so-tay/index.html"];
if (!oldSoTay || !oldSoTay.includes("Sổ tay VNBot")) {
  throw new Error("Old Sổ tay HTML not found at /help/so-tay/index.html in backup");
}

// 2. Define 10 brand-new VNBot 0.7.0 chapters in exact Sổ tay visual language
const NEW_TOC_HTML = `<h4>Phần 6 · Tính năng mới (VNBot 0.7.0)</h4>
<a href="#chi-va-hoi"><b>22</b><span class="t">Chỉ và hỏi trên màn hình</span><i class="dot mid" title="Dùng hằng ngày"></i></a>
<a href="#dieu-khien-truc-tiep"><b>23</b><span class="t">Điều khiển trực tiếp bằng giọng nói (Live)</span><i class="dot mid" title="Dùng hằng ngày"></i></a>
<a href="#plugin-ky-nang"><b>24</b><span class="t">Plugin và kỹ năng từ GitHub</span><i class="dot mid" title="Dùng hằng ngày"></i></a>
<a href="#cuoc-hop"><b>25</b><span class="t">Cho bot tham gia cuộc họp</span><i class="dot mid" title="Dùng hằng ngày"></i></a>
<a href="#antigravity"><b>26</b><span class="t">Cài và dùng Antigravity trong app</span><i class="dot mid" title="Dùng hằng ngày"></i></a>
<a href="#trang-va-tep"><b>27</b><span class="t">Chia sẻ trang, biểu đồ, hộp thư và tệp 50 MiB</span><i class="dot mid" title="Dùng hằng ngày"></i></a>
<a href="#khoa-api"><b>28</b><span class="t">Khóa API theo bot hoặc Không gian</span><i class="dot adv" title="Nâng cao"></i></a>
<a href="#may-bot-docker"><b>29</b><span class="t">Cài Docker cho Máy bot &amp; tự phục hồi</span><i class="dot adv" title="Nâng cao"></i></a>
<a href="#quan-tri-may-chu"><b>30</b><span class="t">Quản trị máy chủ, nâng cấp &amp; OAuth MCP</span><i class="dot adv" title="Nâng cao"></i></a>
<a href="#co-gi-moi"><b>31</b><span class="t">Có gì mới trong 0.7.0 &amp; chẩn đoán lỗi</span><i class="dot all" title="Mọi cấp độ"></i></a>`;

const NEW_SECTIONS_HTML = `
<section class="ch" id="chi-va-hoi" data-level="mid"><div class="chhead"><span class="chnum">22</span><div><h2>Chỉ và hỏi trên màn hình (Point and Ask)</h2><span class="lv lv-mid">Mới từ 0.7.0</span> <span class="muted">Chỉ thẳng vào bất kỳ vùng nào ở ứng dụng khác để hỏi bot, không cần chụp màn hình gửi tay.</span></div></div>
<p class="lead">Khi bạn đang mở Excel, Zalo, trình duyệt hay phần mềm kế toán và gặp bảng số liệu, thông báo lỗi hoặc đoạn chữ khó hiểu, bạn dùng <b>Chỉ và hỏi</b> để bấm chọn đúng mục đó hoặc kéo khoanh một vùng trên màn hình rồi hỏi bot ngay tại chỗ.</p>

<h3>Hai cách mở Chỉ và hỏi</h3>
<div class="tblwrap"><table class="tbl">
<tbody><tr><th>Hệ điều hành</th><th>Phím tắt nhanh</th><th>Mở bằng chuột</th></tr>
<tr><td><b>Windows / Linux</b></td><td><kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>Space</kbd></td><td>Bấm biểu tượng VNBot ở khay hệ thống rồi chọn <span class="ui">Chỉ và hỏi</span></td></tr>
<tr><td><b>macOS</b></td><td><kbd>Option</kbd>+<kbd>Space</kbd></td><td>Bấm biểu tượng VNBot cạnh đồng hồ rồi chọn <span class="ui">Chỉ và hỏi</span></td></tr>
</tbody></table></div>

<h3>Cách dùng trong 3 bước</h3>
<ol class="steps">
  <li><b>Đưa cửa sổ ứng dụng cần hỏi lên trước</b><p><b>Chỉ và hỏi</b> hoạt động trên các ứng dụng khác. Nếu cửa sổ VNBot đang che mất màn hình, hãy di chuyển cửa sổ VNBot sang một bên.</p></li>
  <li><b>Nhấp chọn một mục hoặc kéo khoanh vùng</b><p>Nhấn phím tắt, sau đó nhấp trực tiếp vào nút/ô chữ muốn hỏi hoặc kéo chuột chọn một vùng màn hình. Bạn có thể chọn nhiều vùng liên tiếp; từ VNBot 0.7.0, khi bạn chọn hai vùng ảnh có cùng nhãn, VNBot phân biệt đúng từng vùng theo vị trí bạn đã chọn. Nếu chỉ muốn hỏi nhanh không cần chọn vùng, nhấn <kbd>Enter</kbd>.</p></li>
  <li><b>Nhập câu hỏi hoặc gọi Live</b><p>Gõ điều bạn cần hỏi (ví dụ: <i>"Giải thích lỗi này và chỉ cách sửa"</i> hoặc <i>"Tóm tắt bảng này thành 3 ý"</i>). Từ 0.7.0, nếu máy chưa đủ điều kiện gọi Live trực tiếp từ bảng Chỉ và hỏi, VNBot sẽ hiển thị rõ lý do thay vì im lặng.</p></li>
</ol>

<h3>Cấp quyền trên macOS và lưu ý bảo mật</h3>
<ul>
  <li><b>macOS — chọn mục trên màn hình:</b> mở <span class="ui">Cài đặt hệ thống → Quyền riêng tư &amp; Bảo mật → Trợ năng (Accessibility)</span>, kéo VNBot vào danh sách và bật lên.</li>
  <li><b>macOS — kéo khoanh vùng màn hình:</b> mở <span class="ui">Cài đặt hệ thống → Quyền riêng tư &amp; Bảo mật → Ghi màn hình (Screen Recording)</span>, bật cho VNBot rồi khởi động lại app.</li>
  <li><b>Windows:</b> VNBot giữ đúng cửa sổ bạn đã chọn khi chia sẻ màn hình, kể cả khi bạn chuyển qua lại giữa nhiều cửa sổ.</li>
</ul>
<div class="callout tip">VNBot tự động bảo vệ dữ liệu nhạy cảm: không cho chọn <b>ô mật khẩu</b>, nội dung có dạng <b>mật khẩu hoặc khóa API</b>, và <b>cửa sổ ở chế độ riêng tư/ẩn danh</b>.</div>
</section>

<section class="ch" id="dieu-khien-truc-tiep" data-level="mid"><div class="chhead"><span class="chnum">23</span><div><h2>Điều khiển trực tiếp bằng giọng nói (Live)</h2><span class="lv lv-mid">Mới từ 0.7.0</span> <span class="muted">Nói bằng giọng của bạn để bot đọc cửa sổ và thao tác trên ứng dụng đang mở.</span></div></div>
<p class="lead">Ngoài gọi điện trò chuyện thông thường, <b>Điều khiển trực tiếp (Live)</b> cho phép bạn vừa nói vừa để nhà cung cấp giọng nói đọc nội dung và điều khiển trực tiếp ứng dụng trên máy của bạn mà không cần mở cửa sổ chat bot trước.</p>

<ol class="steps">
  <li><b>Bắt đầu phiên Điều khiển trực tiếp</b><p>Mở từ nút Live trong <span class="ui">Chỉ và hỏi</span> hoặc từ mục <span class="ui">Điều khiển trực tiếp</span>, rồi nhấp vào ứng dụng bạn muốn điều khiển bằng giọng nói.</p></li>
  <li><b>Xem kỹ thẻ xin phép trước khi chạy</b><p>VNBot luôn hỏi rõ trước khi bắt đầu: nhà cung cấp dịch vụ giọng nói sẽ nhận âm thanh (hoặc văn bản lệnh) cùng văn bản và hình ảnh cửa sổ ứng dụng được chọn. Bấm <span class="ui">Cho phép và bắt đầu Điều khiển trực tiếp</span> để chạy.</p></li>
  <li><b>Theo dõi thẻ phê duyệt và thu hồi bất cứ lúc nào</b><p>Khi có thao tác nhạy cảm trong lúc gọi, thẻ phê duyệt hiện ngay trong phiên gọi để bạn đồng ý hoặc từ chối. Bạn có thể thu hồi quyền bất cứ lúc nào trong <span class="ui">Cài đặt → Điều khiển trực tiếp</span>.</p></li>
</ol>

<div class="callout warn"><b>Lưu ý chế độ rảnh tay (Hands-free Live):</b> khi bật chế độ rảnh tay, Điều khiển trực tiếp có thể tự chuyển ứng dụng, nhấp chuột và điền vào ô trống mà không hỏi trước. Giọng nói xung quanh hoặc nội dung gây hiểu lầm trên màn hình có thể kích hoạt thao tác — chỉ nên bật ở nơi yên tĩnh và tin cậy. Trên macOS, bạn có thể giữ chế độ chuyển giọng nói thành văn bản ngay trên máy để âm thanh không rời khỏi máy Mac.</div>
</section>

<section class="ch" id="plugin-ky-nang" data-level="mid"><div class="chhead"><span class="chnum">24</span><div><h2>Tiện ích mở rộng (Plugin) và kỹ năng từ GitHub</h2><span class="lv lv-mid">Mới từ 0.7.0</span> <span class="muted">Cài plugin từ danh mục chung, nhập gói từ GitHub hoặc tự viết kỹ năng riêng cho bot.</span></div></div>
<p class="lead"><b>Kỹ năng</b> (tệp <code>SKILL.md</code>) là quy trình hướng dẫn bot làm đi làm lại cho đúng chuẩn. <b>Tiện ích mở rộng (Plugin)</b> là gói đóng sẵn một hoặc nhiều kỹ năng kèm kết nối MCP để bạn cài một lần dùng ngay.</p>

<h3>1. Tìm và cài plugin trong danh mục chung</h3>
<p>Mở mục <span class="ui">Tiện ích mở rộng (Plugins)</span> trong VNBot để tìm kiếm trong danh mục chung, xem trước các kỹ năng/kết nối đi kèm rồi bấm cài. Các kỹ năng từ tiện ích cá nhân luôn tuân theo quyền của từng thành viên trong Không gian (Space).</p>

<h3>2. Tự tạo kỹ năng mới ngay trong VNBot</h3>
<ol class="steps">
  <li><b>Mở mục Kỹ năng</b><p>Vào <span class="ui">Kỹ năng</span>, bấm <span class="ui">Thêm</span> rồi chọn <span class="ui">Viết thủ công</span> (hoặc <span class="ui">Kỹ năng mới</span>). Nếu thấy mục <span class="ui">Tạo trong trò chuyện</span>, bạn có thể mô tả công việc bằng lời để bot cùng soạn thảo.</p></li>
  <li><b>Điền mẫu <code>SKILL.md</code></b><p>Đặt tên ngắn dễ nhận biết, mô tả rõ khi nào bot nên dùng kỹ năng này, rồi viết từng bước cụ thể và các việc không được làm.</p></li>
  <li><b>Lưu và thử ngay</b><p>Bấm <span class="ui">Lưu</span> rồi giao đúng việc đó cho bot trong Space hiện tại để kiểm tra kết quả.</p></li>
</ol>

<h3>3. Nhập plugin hoặc gói kỹ năng từ GitHub</h3>
<ol class="steps">
  <li><b>Chuẩn bị kho GitHub công khai</b><p>Đặt tệp <code>plugin.json</code> trong thư mục <code>.claude-plugin</code>, <code>.codex-plugin</code>, <code>.cursor-plugin</code> hoặc <code>.grok-plugin</code> (ví dụ tối giản: <code>{"name":"kiem-tra-don-hang","description":"Hướng dẫn kiểm tra đơn hàng"}</code>), và đặt nội dung hướng dẫn tại <code>skills/&lt;ten-ky-nang&gt;/SKILL.md</code>. Kiểm tra kỹ để không đưa khóa bí mật, mật khẩu hay dữ liệu khách hàng lên kho công khai.</p></li>
  <li><b>Dán địa chỉ vào VNBot và Xem trước</b><p>Trong màn hình Tiện ích mở rộng, mở <span class="ui">Nâng cao → Thêm tùy chỉnh → Từ GitHub</span> (hoặc trong Kỹ năng chọn <span class="ui">Thêm → Từ GitHub</span>). Dán địa chỉ HTTPS của kho hoặc thư mục con rồi bấm <span class="ui">Xem trước</span>.</p></li>
  <li><b>Kiểm tra rồi cài đặt</b><p>Xác nhận danh sách kỹ năng/kết nối hiện đúng, bấm <span class="ui">Thêm</span> (hoặc <span class="ui">Kết nối</span> nếu có MCP), rồi thử trước với một bot và dữ liệu mẫu.</p></li>
</ol>

<h3>4. Gửi tiện ích lên kho VNBot</h3>
<p>Sau khi đã nhập và chạy thử ổn định bằng dữ liệu mẫu, bạn có thể gửi đề xuất kèm địa chỉ kho GitHub công khai, logo, mô tả bài toán và hướng dẫn kiểm thử để đội ngũ xét duyệt đưa vào danh mục chung. Xem hướng dẫn chi tiết cho người duyệt tại <a href="/help/gui-plugin/">Gửi và xét duyệt tiện ích mở rộng</a>.</p>
</section>

<section class="ch" id="cuoc-hop" data-level="mid"><div class="chhead"><span class="chnum">25</span><div><h2>Cho bot tham gia cuộc họp</h2><span class="lv lv-mid">Mới từ 0.7.0</span> <span class="muted">Bot vào Google Meet, Zoom, Microsoft Teams để ghi chép lời và tóm tắt biên bản trong Space.</span></div></div>
<p class="lead">Bot có thể tham gia phòng họp trực tuyến như một người ghi biên bản, lưu lại bản chép lời (transcript) và gửi tóm tắt hành động cho cả nhóm trong Không gian (Space).</p>

<div class="callout warn"><b>Quy tắc minh bạch:</b> luôn xin phép những người tham gia trước khi để bot ghi âm hoặc chép lời cuộc họp. Mọi thành viên trong Space đó đều có thể đọc bản chép lời được chia sẻ tại đó.</div>

<h3>Cách cho bot vào phòng họp</h3>
<ol class="steps">
  <li><b>Mời bot bằng liên kết cuộc họp</b><p>Mở cuộc trò chuyện với bot trong Space đã bật tính năng họp, bấm <span class="ui">Cuộc họp → Tham gia bằng liên kết</span> rồi dán link người tham dự của Google Meet, Zoom hoặc Microsoft Teams.</p></li>
  <li><b>Duyệt bot ở phòng chờ (nếu có)</b><p>Chấp nhận bot vào phòng và cấp quyền ghi theo yêu cầu của nền tảng họp. Xong cuộc họp, mở lại mục <span class="ui">Cuộc họp</span> để xem bản ghi và bản chép lời.</p></li>
  <li><b>Hoặc nối Google Calendar để tự động vào họp</b><p>Trong mục <span class="ui">Cuộc họp → Tự động tham gia cuộc họp trong lịch</span>, bấm kết nối tài khoản Google Calendar để bot tự nhận lịch họp sắp tới và tham gia đúng giờ.</p></li>
</ol>

<details><summary>Dành cho quản trị máy chủ: bật tính năng Cuộc họp (Recall.ai &amp; Google Calendar)</summary>
<p>Người vận hành chuẩn bị một workspace Recall.ai, cấu hình <code>MEETING_PROVIDER=recall</code>, <code>MEETING_API_KEY</code>, <code>MEETING_REGION</code>, <code>MEETING_WEBHOOK_SECRET</code> (thêm <code>MEETING_WEBHOOK_SIGNATURE=svix</code> nếu dùng chữ ký Svix) trên cả API và worker, rồi trỏ webhook về <code>/api/meetings/events</code> (các sự kiện trạng thái bot, <code>recording.done</code>, <code>recording.failed</code>, <code>transcript.done</code>, <code>transcript.failed</code>). Bật cho từng Space qua <code>MEETING_SPACE_IDS</code> (hoặc <code>*</code>). Chi tiết đầy đủ ở trang <a href="/help/cuoc-hop/">Cho bot tham gia cuộc họp</a>.</p>
</details>
</section>

<section class="ch" id="antigravity" data-level="mid"><div class="chhead"><span class="chnum">26</span><div><h2>Cài và đăng nhập Antigravity ngay trong VNBot</h2><span class="lv lv-mid">Mới từ 0.7.0</span> <span class="muted">Không cần mở Terminal trên Windows, macOS và Linux.</span></div></div>
<p class="lead">Từ VNBot 0.7.0, bạn có thể cài và đăng nhập <b>Antigravity</b> trực tiếp trong màn hình Cài đặt Mô hình trên cả Windows, macOS và Linux mà không cần gõ dòng lệnh.</p>

<ol class="steps">
  <li><b>Mở phần nối mô hình</b><p>Vào <span class="ui">Cài đặt → Mô hình</span>, chọn <b>Antigravity</b> rồi bấm kết nối. Nếu trên máy bạn đã cài sẵn Antigravity, VNBot sẽ tự nhận và dùng luôn bản đó.</p></li>
  <li><b>Xác nhận cài và đăng nhập Google</b><p>VNBot hỏi xác nhận cài Antigravity CLI nếu cần và mở trình duyệt để bạn đăng nhập tài khoản Google. Đăng nhập xong, quay lại cửa sổ VNBot để tiếp tục.</p></li>
  <li><b>Trường hợp đăng nhập bị gián đoạn</b><p>Nếu trình duyệt không tự mở hoặc bị ngắt giữa chừng, từ 0.7.0 bạn có ngay nút <b>Mở lại trình duyệt</b> hoặc <b>Sao chép liên kết</b> để hoàn tất đăng nhập.</p></li>
</ol>

<div class="callout tip">Khi app máy tính của bạn đang kết nối tới <b>Máy Team / máy chủ từ xa</b>, bước đăng nhập Antigravity vẫn diễn ra ngay trên trình duyệt máy bạn. Lưu ý rằng các bot trên máy chủ đó có thể dùng tài khoản Google và hạn mức đi kèm của bạn.</div>
</section>

<section class="ch" id="trang-va-tep" data-level="mid"><div class="chhead"><span class="chnum">27</span><div><h2>Chia sẻ trang báo cáo, biểu đồ, hộp thư và tệp lớn 50 MiB</h2><span class="lv lv-mid">Mới từ 0.7.0</span> <span class="muted">Biến câu trả lời của bot thành trang đẹp để chia sẻ giữa các Space và gửi tệp nặng mượt mà hơn.</span></div></div>

<h3>1. Tạo và chia sẻ trang (Pages) cùng biểu đồ</h3>
<ul>
  <li>Từ một câu trả lời dài hoặc có biểu đồ của bot, bạn có thể tạo thành <b>Trang (Page)</b> riêng gọn gàng để cả nhóm đọc lại như một báo cáo.</li>
  <li>Chia sẻ trang đó cho các <b>Không gian (Space) khác trong cùng tổ chức</b> với một trong hai quyền: <b>Xem</b> (chỉ đọc) hoặc <b>Tương tác</b>.</li>
  <li>Chủ trang có thể <b>thu hồi quyền chia sẻ</b> bất cứ lúc nào.</li>
</ul>
<div class="callout warn"><b>Lưu ý dữ liệu biểu đồ:</b> chỉ văn bản và biểu đồ của câu trả lời đó được sao chép sang trang chia sẻ; tuy nhiên ai được chia sẻ trang đều có thể xem toàn bộ dữ liệu phía sau biểu đồ, kể cả các cột đang ẩn. Kiểm tra kỹ số liệu trước khi chia sẻ sang Space khác.</div>

<h3>2. Tệp thành phẩm lớn đến 50 MiB &amp; phát video thông minh</h3>
<ul>
  <li>Bot có thể đính kèm tệp thành phẩm dung lượng đến <b>50 MiB</b> theo cấu hình mặc định (báo cáo PDF, Excel lớn, ảnh độ phân giải cao, video...).</li>
  <li><b>Video lớn hơn 10 MiB</b> không tự tải ngốn mạng — trình duyệt chỉ tải xuống khi bạn bấm phát.</li>
</ul>

<h3>3. Hộp thư &amp; địa chỉ email riêng của bot</h3>
<p>Khi máy chủ bật tính năng <b>Địa chỉ email của bot</b>, mỗi bot có thể nhận và xử lý email trong mục <span class="ui">Hộp thư đến</span> ngay trong Space (phù hợp gom đơn hàng, hóa đơn, phản hồi khách hàng mà không cần chia sẻ hộp thư cá nhân). Nếu mục này báo chưa bật, hãy nhờ người quản trị cấu hình email đến trên máy chủ.</p>
</section>

<section class="ch" id="khoa-api" data-level="adv"><div class="chhead"><span class="chnum">28</span><div><h2>Khóa API theo bot hoặc Không gian (Space)</h2><span class="lv lv-adv">Nâng cao</span> <span class="muted">Tạo và thu hồi khóa API ngay trong Cài đặt để nối VNBot với phần mềm khác.</span></div></div>
<p class="lead">Từ 0.7.0, bạn có thể tạo <b>Khóa API</b> giới hạn riêng cho một bot hoặc một Không gian (Space) để gọi từ hệ thống nội bộ, webhook hay công cụ tự động hóa bên ngoài.</p>

<ol class="steps">
  <li><b>Tạo khóa mới</b><p>Vào <span class="ui">Cài đặt → Khóa API</span>, chọn tạo <span class="ui">Khóa API mới</span>, đặt tên gợi nhớ và chọn phạm vi áp dụng (theo một bot cụ thể hoặc theo Space).</p></li>
  <li><b>Lưu khóa an toàn một lần duy nhất</b><p>Sao chép khóa ngay khi VNBot hiển thị và cất vào nơi quản lý mật khẩu; không dán khóa vào chat chung, tài liệu công khai hay kho mã nguồn.</p></li>
  <li><b>Thu hồi khi không còn dùng</b><p>Vào lại đúng danh sách Khóa API và bấm <b>Thu hồi</b> bất cứ khi nào cần ngắt kết nối hoặc nghi ngờ lộ khóa.</p></li>
</ol>
</section>

<section class="ch" id="may-bot-docker" data-level="adv"><div class="chhead"><span class="chnum">29</span><div><h2>Cài Docker cho Máy bot &amp; tự phục hồi dữ liệu</h2><span class="lv lv-adv">Nâng cao</span> <span class="muted">Chuẩn bị Docker cho Chế độ Bảo mật dữ liệu và hiểu cơ chế bảo vệ dữ liệu trên 0.7.0.</span></div></div>
<p class="lead">Khi bạn chọn <b>Chế độ Bảo mật dữ liệu</b>, mỗi bot làm việc trong một <b>Máy bot riêng</b> tách biệt với tệp cá nhân trên máy của bạn — chế độ này cần Docker chạy trên máy giữ dữ liệu.</p>

<ol class="steps">
  <li><b>Cài Docker theo hệ điều hành</b><p><b>Windows hoặc macOS:</b> tải và cài <a href="https://www.docker.com/products/docker-desktop/" target="_blank" rel="noopener">Docker Desktop</a>, sau đó mở Docker Desktop lên một lần để máy ảo khởi chạy.<br><b>Ubuntu hoặc Debian:</b> mở cửa sổ dòng lệnh và chạy:</p>
  <pre><code>sudo apt update &amp;&amp; sudo apt install docker.io</code></pre></li>
  <li><b>Cấp quyền trên Linux (nếu được báo)</b><p>Nếu VNBot báo tài khoản Linux chưa có quyền dùng Docker, nhờ quản trị máy cấp quyền cho đúng tài khoản chạy VNBot rồi đăng xuất, đăng nhập lại hệ điều hành.</p></li>
  <li><b>Khởi động lại Máy bot trong VNBot</b><p>Quay lại VNBot và bấm <span class="ui">Khởi động lại và thử lại</span>. Nếu bạn đang dùng VNBot qua Cổng điều khiển từ xa, người quản trị máy chủ giữ dữ liệu sẽ kiểm tra bước này.</p></li>
</ol>

<div class="callout tip"><b>An toàn dữ liệu từ 0.7.0:</b> nếu Máy bot gặp lỗi giữa lúc tạo bản lưu, VNBot vẫn <b>giữ lại công việc chưa lưu</b> thay vì làm mất. Ngoài ra, nếu máy bị tắt ngang lúc VNBot đang cập nhật cơ sở dữ liệu, lần mở sau VNBot tự phục hồi và chạy cập nhật lại an toàn.</div>
</section>

<section class="ch" id="quan-tri-may-chu" data-level="adv"><div class="chhead"><span class="chnum">30</span><div><h2>Quản trị máy chủ, nâng cấp giữ dữ liệu &amp; OAuth MCP</h2><span class="lv lv-adv">Nâng cao</span> <span class="muted">Dành cho quản trị Máy Team hoặc máy chủ tự vận hành bằng .deb / Docker Compose.</span></div></div>
<p class="lead">Phần này gom gọn 4 thao tác quan trọng nhất cho người vận hành máy chủ VNBot (Máy Team / VPS). Mỗi mục đều có trang chi tiết riêng nếu cần gửi nhanh cho kỹ thuật.</p>

<h3>1. Tạo tài khoản đầu tiên &amp; cấp quyền quản trị máy chủ</h3>
<ul>
  <li>Khi dựng máy chủ mới chưa có tài khoản, đặt <code>VNBOT_FIRST_ACCOUNT_SETUP=true</code> và <code>SIGNUPS_ENABLED=false</code> (trên địa chỉ HTTPS), rồi lấy liên kết tạo tài khoản một lần (hết hạn sau 15 phút) bằng <code>bash install-images.sh --setup-link</code> hoặc <code>node dist/cli/first-account-link.js</code> trong container <code>api</code>.</li>
  <li>Cấp quyền quản trị viên: đăng nhập xong vào <span class="ui">Cài đặt → Tài khoản → Quản trị viên máy chủ</span>, bấm <span class="ui">Sao chép lệnh</span> và chạy trong container <code>api</code>.</li>
  <li>Gửi email xác minh/đặt lại mật khẩu: cấu hình SMTP (<code>EMAIL_PROVIDER=smtp</code>) hoặc Resend (<code>EMAIL_PROVIDER=resend</code>). Nếu chưa bật email, đặt lại mật khẩu thủ công qua <code>node dist/cli/admin.js account password-reset nguoidung@example.com</code>. Xem chi tiết: <a href="/help/tai-khoan-may-chu/">Tài khoản trên máy chủ của bạn</a>.</li>
</ul>

<h3>2. Nâng cấp VNBot và giữ nguyên dữ liệu</h3>
<ul>
  <li><b>Luôn sao lưu trước khi nâng cấp:</b> sao lưu cơ sở dữ liệu, tệp dữ liệu, tệp <code>.env</code> và khóa mã hóa, và kiểm tra đọc được bản sao lưu.</li>
  <li><b>Ubuntu (.deb):</b> từ VNBot 0.7.0, gói <code>.deb</code> đi kèm PostgreSQL yêu cầu <b>Ubuntu 24.04 trở lên</b>. Cài đè trên cùng máy và cùng tài khoản bằng <code>sudo apt install ./VNBot-moi.deb</code>.</li>
  <li><b>Docker Compose:</b> giữ đúng thư mục dự án, tệp <code>.env</code> và tên project; đổi <code>IMAGE_TAG=</code> sang bản mới rồi chạy <code>docker compose --env-file .env -f docker-compose.images.yml pull api worker web</code> và <code>up -d --wait --pull never api worker web</code>. <b>Tuyệt đối tránh</b> <code>docker compose down -v</code> vì sẽ xóa ổ dữ liệu.</li>
  <li><b>Mang cấu hình bot từ Cloud về máy:</b> tải tệp <code>vnbot.bot.json</code> của từng bot cùng tệp làm việc cần giữ trước khi chuyển sang máy cá nhân. Xem chi tiết: <a href="/help/nang-cap/">Nâng cấp VNBot và giữ dữ liệu</a>.</li>
</ul>

<h3>3. Kết nối Telegram &amp; Slack ở cấp máy chủ</h3>
<p>Vào <span class="ui">Cài đặt → Nhắn tin → Ứng dụng trò chuyện của máy chủ</span> → <span class="ui">Thiết lập</span> để nhập Bot token / Webhook secret (Telegram) hoặc Bot token / Signing secret / OAuth (Slack). Xem đầy đủ từng bước tại <a href="/help/chat-may-chu/">Kết nối ứng dụng trò chuyện cho máy chủ</a>.</p>

<h3>4. Sửa lỗi địa chỉ chuyển hướng &amp; tạo OAuth client cho máy chủ MCP</h3>
<p>Nếu nhà cung cấp MCP từ chối đăng nhập OAuth, hãy mở VNBot bằng đúng địa chỉ web chính thức (kiểm tra <code>WEB_ORIGIN</code> khớp giao thức, tên miền, cổng; đường dẫn callback là <code>/mcp/oauth/callback</code>), bấm <span class="ui">Sao chép Redirect URI</span> trong biểu mẫu MCP rồi dán nguyên văn vào OAuth client phía nhà cung cấp. Xem thêm: <a href="/help/oauth-mcp/">Đăng nhập một máy chủ MCP bằng OAuth</a>.</p>
</section>

<section class="ch" id="co-gi-moi" data-level="all"><div class="chhead"><span class="chnum">31</span><div><h2>Có gì mới trong VNBot 0.7.0 &amp; chẩn đoán lỗi</h2><span class="lv lv-all">Mọi cấp độ</span> <span class="muted">Tóm tắt đầy đủ các nâng cấp lớn của bản 0.7.0.</span></div></div>

<h3>Điểm mới nổi bật</h3>
<ul>
  <li><b>Chỉ và hỏi (Point and Ask) &amp; Điều khiển trực tiếp (Live):</b> nhấp hoặc kéo khoanh vùng trên ứng dụng khác để hỏi ngay; phân biệt nhiều vùng ảnh cùng nhãn; báo rõ lý do khi chưa gọi được Live; giữ đúng cửa sổ chia sẻ trên Windows.</li>
  <li><b>Tiện ích mở rộng (Plugin) và Kỹ năng:</b> tìm cài plugin từ danh mục chung, nhập plugin và gói <code>SKILL.md</code> từ GitHub, tự viết hoặc nhờ bot soạn kỹ năng, gửi tiện ích lên kho xét duyệt.</li>
  <li><b>Cho bot tham gia cuộc họp:</b> vào Google Meet, Zoom, Microsoft Teams qua liên kết hoặc tự động theo Google Calendar.</li>
  <li><b>Cài và đăng nhập Antigravity ngay trong app:</b> hỗ trợ Windows, macOS và Linux không cần Terminal; hỗ trợ đăng nhập qua trình duyệt khi nối máy chủ từ xa.</li>
  <li><b>Chia sẻ trang &amp; tệp lớn:</b> chia sẻ trang báo cáo/biểu đồ cho Space khác với quyền Xem hoặc Tương tác; gửi tệp thành phẩm đến 50 MiB, video trên 10 MiB tải khi bấm phát.</li>
  <li><b>Khóa API theo bot hoặc Space:</b> tạo và thu hồi khóa API ngay trong Cài đặt.</li>
  <li><b>5 linh vật VNBot thống nhất:</b> mọi bot mặc định dùng bộ 5 linh vật VNBot (Nón, Bánh chưng, Áo dài, Khăn rằn, Hoa sen); ảnh đại diện bạn tự tải lên vẫn được giữ nguyên.</li>
</ul>

<h3>Chẩn đoán lỗi nhanh ngay trong cuộc trò chuyện</h3>
<ul>
  <li>Khi gặp lỗi trong cuộc trò chuyện, bạn có thể bấm mở <b>Thông tin chẩn đoán</b> để xem đúng bước bị kẹt (thiếu khóa AI, hết hạn mức, mất mạng hay lỗi quyền) và gửi thẳng cho đội hỗ trợ mà không lộ mật khẩu.</li>
  <li>Nếu bước đăng nhập qua trình duyệt bị ngắt giữa chừng, dùng nút <b>Mở lại trình duyệt</b> hoặc <b>Sao chép liên kết</b> ngay trên màn hình chờ.</li>
  <li>Khi bot chạy nhiều thao tác Composio song song, VNBot kiểm tra quyền từng thao tác độc lập để tránh lỗi dây chuyền.</li>
</ul>
</section>
`;

// 3. Transform anh Khoa's original Sổ tay HTML cleanly -> unified VNBot 0.7.0 Sổ tay
let html = oldSoTay;

// Update version labels (WITHOUT touching .webp image filenames!)
html = html.replace(
  "<title>Sổ tay VNBot 0.6.1</title>",
  "<title>Sổ tay VNBot 0.7.0</title>",
);
html = html.replace(
  'content="Hướng dẫn VNBot 0.6.1 bằng tiếng Việt. Cài đặt, kết nối, làm việc với bot và xử lý lỗi thường gặp."',
  'content="Hướng dẫn đầy đủ VNBot 0.7.0 bằng tiếng Việt: cài đặt, nối AI, Composio, Chỉ và hỏi, Live giọng nói, Plugin & kỹ năng, Cuộc họp, Antigravity, chia sẻ trang, khóa API và quản trị máy chủ."',
);
html = html.replace(
  "· Sổ tay VNBot 0.6.1</footer>",
  "· Sổ tay VNBot 0.7.0</footer>",
);

// Add Point and Ask shortcut + new terms into Section 21 (Phím tắt và từ điển nhanh)
html = html.replace(
  "<tr><td><kbd>Esc</kbd> trong ô nhắn</td><td>Dừng câu trả lời của bot</td></tr>",
  "<tr><td><kbd>Esc</kbd> trong ô nhắn</td><td>Dừng câu trả lời của bot</td></tr>\n<tr><td><kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>Space</kbd> (Mac: <kbd>Option</kbd>+<kbd>Space</kbd>)</td><td>Mở <b>Chỉ và hỏi</b> trên ứng dụng khác</td></tr>",
);
html = html.replace(
  "<dt>Thẻ duyệt</dt><dd>Ô bot đăng trong chat để xin phép trước khi làm.</dd>",
  "<dt>Thẻ duyệt</dt><dd>Ô bot đăng trong chat để xin phép trước khi làm.</dd>\n  <dt>Chỉ và hỏi</dt><dd>Chọn mục hoặc kéo khoanh vùng trên ứng dụng khác để hỏi bot ngay mà không cần chụp màn hình gửi tay.</dd>\n  <dt>Điều khiển trực tiếp (Live)</dt><dd>Nói bằng giọng của bạn để bot đọc cửa sổ và thao tác trực tiếp trên ứng dụng đang mở.</dd>\n  <dt>Plugin (Tiện ích mở rộng)</dt><dd>Gói gồm một hoặc nhiều kỹ năng (<code>SKILL.md</code>) và/hoặc kết nối MCP, cài từ danh mục chung hoặc GitHub.</dd>\n  <dt>Trang chia sẻ (Pages)</dt><dd>Trang báo cáo/biểu đồ tạo từ câu trả lời của bot, chia sẻ sang Space khác với quyền Xem hoặc Tương tác.</dd>",
);

// Inject Phần 6 into sidebar TOC right before <p class="toc-note">
const tocNoteMarker = '<p class="toc-note">';
if (!html.includes(tocNoteMarker)) throw new Error("toc-note marker not found");
html = html.replace(tocNoteMarker, `${NEW_TOC_HTML}\n${tocNoteMarker}`);

// Inject Chapters 22-31 right before <p class="empty" id="empty">
const emptyMarker = '<p class="empty" id="empty">';
if (!html.includes(emptyMarker)) throw new Error("empty marker not found");
html = html.replace(emptyMarker, `${NEW_SECTIONS_HTML}\n${emptyMarker}`);

// 3b. Interface (header, search, cover, game entry, styles, assets): Rust, build time only.
const UI_DIR = `${HERE}ui`;
const UI_OUT = `${OUT}/ui`;
mkdirSync(UI_OUT, { recursive: true });
// HANDBOOK_RUSTC_ARGS adds linker flags on machines without a C toolchain.
const rustcArgs = (process.env.HANDBOOK_RUSTC_ARGS ?? "").split(" ").filter(Boolean);
execFileSync(process.env.RUSTC ?? "rustc", ["--edition", "2021", "-O", ...rustcArgs, "-o", `${UI_OUT}/help-ui`, `${UI_DIR}/main.rs`], { stdio: "inherit" });
writeFileSync(`${UI_OUT}/content.html`, html, "utf8");
execFileSync(`${UI_OUT}/help-ui`, [`${UI_OUT}/content.html`, `${UI_DIR}/assets`, UI_OUT], { stdio: "inherit" });
html = readFileSync(`${UI_OUT}/inline.html`, "utf8");
const webHtml = readFileSync(`${UI_OUT}/index.html`, "utf8");
if (/rakazo/i.test(webHtml)) throw new Error("Legacy name found in web HTML!");

// Verify zero legacy product name in unified HTML
if (/rakazo/i.test(html)) {
  throw new Error("Legacy name found in unified HTML!");
}

// Verify TOC and section ID parity
const sectionIds = [...html.matchAll(/<section class="ch" id="([^"]+)"/g)].map((m) => m[1]);
const tocHtml = html.match(/<aside class="toc"[\s\S]*?<\/aside>/)?.[0] ?? "";
const chapterLinks = tocHtml.replace(/<div class="toc-quick">[\s\S]*?<\/div>/, "");
const tocIds = [...chapterLinks.matchAll(/href="#([^"]+)"/g)].map((m) => m[1]);
if (sectionIds.length !== 32 || tocIds.length !== 32) {
  throw new Error(`Expected 32 sections & 32 TOC links, got sections=${sectionIds.length}, toc=${tocIds.length}`);
}
for (let i = 0; i < sectionIds.length; i++) {
  if (sectionIds[i] !== tocIds[i]) {
    throw new Error(`TOC/section mismatch at index ${i}: ${tocIds[i]} vs ${sectionIds[i]}`);
  }
}

// 4. Generate clean Markdown for bots & standalone new chapter .md files
// Repeat until stable so removing one tag cannot leave another behind.
function stripTags(text) {
  let previous;
  let result = text;
  do {
    previous = result;
    result = result.replace(/<[^>]+>/g, "");
  } while (result !== previous);
  return result;
}

function htmlToSimpleMd(fragment) {
  let s = fragment;
  s = s.replace(/<details><summary>([\s\S]*?)<\/summary>([\s\S]*?)<\/details>/gi, "\n\n### $1\n\n$2\n\n");
  s = s.replace(/<div class="chhead"><span class="chnum">([^<]+)<\/span><div><h2>([\s\S]*?)<\/h2>[\s\S]*?<\/div><\/div>/gi, "\n## $1. $2\n\n");
  s = s.replace(/<h3>([\s\S]*?)<\/h3>/gi, "\n### $1\n\n");
  s = s.replace(/<pre><code>([\s\S]*?)<\/code><\/pre>/gi, (_, code) => `\n\`\`\`sh\n${code.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&")}\n\`\`\`\n`);
  s = s.replace(/<table[^>]*>([\s\S]*?)<\/table>/gi, (_, tbl) => {
    const rows = [...tbl.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)].map((r) =>
      [...r[1].matchAll(/<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/gi)].map((c) =>
        stripTags(c[1]).replace(/\s+/g, " ").trim(),
      ),
    );
    if (!rows.length) return "";
    const header = `| ${rows[0].join(" | ")} |`;
    const sep = `| ${rows[0].map(() => "---").join(" | ")} |`;
    const body = rows.slice(1).map((r) => `| ${r.join(" | ")} |`).join("\n");
    return `\n${header}\n${sep}\n${body}\n`;
  });
  s = s.replace(/<li[^>]*>([\s\S]*?)<\/li>/gi, (_, item) => `- ${item.replace(/<p>/gi, " — ").replace(/<\/p>/gi, "").replace(/\s+/g, " ").trim()}\n`);
  s = s.replace(/<div class="callout (tip|warn|danger)">([\s\S]*?)<\/div>/gi, (_, kind, body) => `\n> ${body.replace(/\s+/g, " ").trim()}\n`);
  s = s.replace(/<a[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi, (_, href, text) => {
    const full = href.startsWith("/") ? `https://vnbot.run${href}` : href.startsWith("#") ? `https://vnbot.run/help/${href}` : href;
    return `[${text}](${full})`;
  });
  s = s.replace(/<(?:b|strong)>([\s\S]*?)<\/(?:b|strong)>/gi, "**$1**");
  s = s.replace(/<(?:i|em)>([\s\S]*?)<\/(?:i|em)>/gi, "*$1*");
  s = s.replace(/<(?:code|kbd)>([\s\S]*?)<\/(?:code|kbd)>/gi, "`$1`");
  s = s.replace(/<span class="ui">([\s\S]*?)<\/span>/gi, "**$1**");
  s = s.replace(/<br\s*\/?>/gi, "\n");
  s = s.replace(/<\/p>/gi, "\n\n");
  s = stripTags(s);
  s = s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&");
  return s.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

const newChaptersMd = htmlToSimpleMd(NEW_SECTIONS_HTML);
const oldSoTayMd = (live["/help/so-tay.md"] ?? "")
  .replace(/Sổ tay VNBot 0\.6\.1/g, "Sổ tay VNBot 0.7.0")
  .replace(/VNBot bản 0\.6\.1/g, "VNBot bản 0.7.0")
  .replace(/https:\/\/vnbot\.run\/help\/so-tay\//g, "https://vnbot.run/help/");

const unifiedFullMd = `${oldSoTayMd.trim()}

---

# Phần 6 · Tính năng mới trên VNBot 0.7.0 (Chương 22–31)

${newChaptersMd}
`;

// Dedicated short .md chapters for bots (matches guide-navigation.ts /help/<slug>.md contract!)
const newSingleMdChapters = {};
for (const m of NEW_SECTIONS_HTML.matchAll(/<section class="ch" id="([^"]+)"[^>]*>([\s\S]*?)<\/section>/g)) {
  const id = m[1];
  const mdBody = htmlToSimpleMd(m[0]);
  if (["chi-va-hoi", "dieu-khien-truc-tiep", "antigravity", "trang-va-tep", "khoa-api"].includes(id)) {
    newSingleMdChapters[`/help/${id}.md`] = `# ${mdBody.replace(/^## \d+\.\s*/, "")}\n\nXem bản đầy đủ có mục lục và tìm kiếm tại https://vnbot.run/help/#${id}\n`;
  }
}

// Unified /help.md for bots (NO /help/so-tay/ reference, points straight to unified /help/ + toan-tap.md + all chapters)
const helpMd = `# Hướng dẫn VNBot (0.7.0)

Trang hướng dẫn chính thức (một bản duy nhất, đầy đủ 32 chương từ cài đặt đến tính năng 0.7.0): https://vnbot.run/help/

- [Sổ tay VNBot 0.7.0 toàn tập (Markdown đủ 32 chương)](https://vnbot.run/help/toan-tap.md). Toàn bộ hướng dẫn cài đặt, nối AI, Composio, Máy bot, Chỉ và hỏi, Live giọng nói, Plugin & kỹ năng, Cuộc họp, Antigravity, chia sẻ trang, Khóa API và quản trị máy chủ.
- [Sổ tay kỹ thuật VNBot](https://vnbot.run/help/ky-thuat.md). Hướng dẫn Máy bot, Kho bot, kết nối và xử lý lỗi thường gặp.

## Tính năng mới trên VNBot 0.7.0

- [Chỉ và hỏi trên màn hình (Point and Ask)](https://vnbot.run/help/chi-va-hoi.md). Phím tắt Ctrl+Alt+Space (Mac: Option+Space), chọn mục hoặc kéo khoanh vùng trên ứng dụng khác để hỏi bot ngay.
- [Điều khiển trực tiếp bằng giọng nói (Live)](https://vnbot.run/help/dieu-khien-truc-tiep.md). Nói chuyện trực tiếp để bot đọc cửa sổ và điều khiển ứng dụng đang mở.
- [Tiện ích mở rộng và kỹ năng](https://vnbot.run/help/plugin-va-ky-nang.md). Tìm cài plugin trong danh mục chung, nhập plugin/kỹ năng từ GitHub hoặc tự viết SKILL.md.
- [Gửi và xét duyệt tiện ích mở rộng](https://vnbot.run/help/gui-plugin.md). Đề xuất tiện ích cho kho VNBot và xử lý yêu cầu xét duyệt.
- [Cho bot tham gia cuộc họp](https://vnbot.run/help/cuoc-hop.md). Mời bot vào Google Meet, Zoom, Microsoft Teams hoặc nối Google Calendar.
- [Cài và đăng nhập Antigravity trong VNBot](https://vnbot.run/help/antigravity.md). Cài trực tiếp trong app trên Windows, macOS và Linux không cần Terminal.
- [Chia sẻ trang, biểu đồ, hộp thư và tệp 50 MiB](https://vnbot.run/help/trang-va-tep.md). Chia sẻ trang báo cáo giữa các Space, đính kèm tệp đến 50 MiB và hộp thư riêng của bot.
- [Khóa API theo bot hoặc Không gian](https://vnbot.run/help/khoa-api.md). Tạo và thu hồi khóa API trong Cài đặt.
- [Có gì mới trong VNBot 0.7.0](https://vnbot.run/help/co-gi-moi.md). Tóm tắt tính năng mới và thông tin chẩn đoán lỗi.
- [Cài Docker cho máy tính của bot](https://vnbot.run/help/may-tinh-docker.md). Chuẩn bị Docker khi Chế độ Bảo mật dữ liệu chưa sẵn sàng.

## Người đang dùng (các chương cơ bản)

- [VNBot là gì](https://vnbot.run/help/vnbot-la-gi.md). Website chính thức, cổng web, và dữ liệu nằm trên máy nào.
- [Bắt đầu trong cuộc chat](https://vnbot.run/help/bat-dau.md). Chọn bot, nhắn tin, dừng và duyệt khi bạn đã ở trong ứng dụng.
- [Nối mô hình](https://vnbot.run/help/mo-hinh.md). Nối mô hình trong Cài đặt trước khi nhờ bot dùng mô hình đó.
- [Kết nối ứng dụng](https://vnbot.run/help/ket-noi-ung-dung.md). Chủ máy lưu khóa một lần. Mỗi người nối tài khoản ứng dụng của mình.
- [Telegram](https://vnbot.run/help/telegram.md). Tìm kênh chat và biết khi nào cần người quản trị cấu hình.
- [Máy tính của bot](https://vnbot.run/help/may-tinh.md). Máy của bot khác máy của bạn, và cách tiếp quản khi bot cần người.
- [Đặt việc tự chạy](https://vnbot.run/help/quy-trinh.md). Lịch và kiểm tra định kỳ, ngắn nhất 5 phút.
- [Giọng nói](https://vnbot.run/help/giong-noi.md). Nghe, chép lời, đọc lại và gọi khi máy đang có kết nối đó.
- [Không gian và lời mời](https://vnbot.run/help/space-moi.md). Mời người vào đúng Không gian, không bắt họ dựng máy chủ.
- [Kết nối từ xa](https://vnbot.run/help/ket-noi-tu-xa.md). Bật đường vào từ nơi khác, và phân biệt ngoại tuyến với chưa bật.
- [Tài khoản](https://vnbot.run/help/tai-khoan.md). Đăng xuất, đổi email và chọn ngôn ngữ.
- [Khi gặp lỗi](https://vnbot.run/help/khi-gap-loi.md). Đọc đúng phần bị lỗi. Hết giờ không phải đã xong hay đã sai khóa.

## Người quản trị máy

- [Dành cho người quản trị](https://vnbot.run/help/quan-tri.md). Cài đặt, cập nhật và chỗ dữ liệu trên máy đang chạy VNBot.
- [Tài khoản trên máy chủ của bạn](https://vnbot.run/help/tai-khoan-may-chu.md). Tạo tài khoản đầu tiên, cấp quyền quản trị và thiết lập email.
- [Nâng cấp VNBot và giữ dữ liệu](https://vnbot.run/help/nang-cap.md). Cập nhật bộ cài .deb (Ubuntu 24.04+) hoặc máy chủ chạy Docker Compose.
- [Kết nối ứng dụng trò chuyện cho máy chủ](https://vnbot.run/help/chat-may-chu.md). Bật Telegram hoặc Slack trên máy đặt VNBot.
- [Đăng nhập một máy chủ MCP bằng OAuth](https://vnbot.run/help/oauth-mcp.md). Tạo OAuth client và kiểm tra địa chỉ chuyển hướng.
`;

// 5. Assemble final unified asset map
const assets = { ...live };
// Remove old split /help/so-tay/index.html — we 301 redirect /help/so-tay(/) -> /help/!
delete assets["/help/so-tay/index.html"];

assets["/help/index.html"] = webHtml;
// Pictures and fonts are separate, content-named files (base64, decoded by the handler).
for (const dir of ["img", "font"]) {
  for (const name of readdirSync(`${UI_OUT}/${dir}`)) assets[`/help/${dir}/${name}`] = readFileSync(`${UI_OUT}/${dir}/${name}`).toString("base64");
}
assets["/help/toan-tap.md"] = unifiedFullMd;
delete assets["/help/so-tay.md"]; // served via handler alias to /help/toan-tap.md (no duplicate bytes)
assets["/help.md"] = helpMd;
for (const [k, v] of Object.entries(newSingleMdChapters)) {
  assets[k] = v;
}

// Verify ZERO legacy name in any updated asset
for (const k of ["/help/index.html", "/help/toan-tap.md", "/help.md", ...Object.keys(newSingleMdChapters)]) {
  if (/rakazo/i.test(assets[k])) {
    throw new Error(`Legacy name found in ${k}`);
  }
}

// Clean worker handler:
// - /help -> 308 /help/
// - /help/so-tay or /help/so-tay/ -> 301 /help/ (unified into one place!)
// - /help/so-tay.md -> serves /help/toan-tap.md directly (backwards-compat for cached bot links)
const handler = `
export default { async fetch(request) {
const url=new URL(request.url);
if (!['GET','HEAD'].includes(request.method)) return new Response(null,{status:405,headers:{Allow:'GET, HEAD'}});
if(url.pathname==='/help')return Response.redirect(url.origin+'/help/',308);
if(url.pathname==='/help/so-tay'||url.pathname==='/help/so-tay/')return Response.redirect(url.origin+'/help/',301);
let key=url.pathname==='/help/so-tay.md'?'/help/toan-tap.md':url.pathname;
if(key.endsWith('/')) key+='index.html';
const text=Object.hasOwn(assets,key)?assets[key]:undefined;
if(text===undefined)return new Response('Not found',{status:404});
if(key.endsWith('.webp')||key.endsWith('.woff2'))return new Response(request.method==='HEAD'?null:Uint8Array.from(atob(text),c=>c.charCodeAt(0)),{headers:{'Content-Type':key.endsWith('.webp')?'image/webp':'font/woff2','Cache-Control':/^\\/help\\/(img|font)\\//.test(key)?'public, max-age=31536000, immutable':'public, max-age=86400','X-Content-Type-Options':'nosniff'}});
const type=key.endsWith('.txt')?'text/plain; charset=utf-8':key.endsWith('.md')?'text/markdown; charset=utf-8':key.endsWith('.css')?'text/css; charset=utf-8':'text/html; charset=utf-8';
return new Response(request.method==='HEAD'?null:text,{headers:{'Content-Type':type,'Content-Language':'vi','Cache-Control':'public, max-age=0, must-revalidate','X-Content-Type-Options':'nosniff',Link:'<https://vnbot.run/help.md>; rel="help"; type="text/markdown"'}});
}};
`;

const workerCode = `const assets=${JSON.stringify(assets)};${handler}`;
writeFileSync(OUT_HTML, html, "utf8");
writeFileSync(OUT_MD, unifiedFullMd, "utf8");
writeFileSync(OUT_WORKER, workerCode, "utf8");

// Check every chapter URL listed in /help.md actually exists in assets!
const helpLinks = [...helpMd.matchAll(/https:\/\/vnbot\.run(\/help\/[a-z0-9-]+\.md)/g)].map((m) => m[1]);
const missingLinks = helpLinks.filter((p) => !Object.hasOwn(assets, p));
if (missingLinks.length) {
  throw new Error(`Missing chapter assets referenced in /help.md: ${missingLinks.join(", ")}`);
}

console.log(JSON.stringify({
  status: "BUILT_OK",
  sectionsCount: sectionIds.length,
  newSections: sectionIds.slice(22),
  htmlBytes: Buffer.byteLength(html, "utf8"),
  fullMdBytes: Buffer.byteLength(unifiedFullMd, "utf8"),
  helpMdLinksCount: helpLinks.length,
  missingLinksCount: missingLinks.length,
  totalAssetKeys: Object.keys(assets).length,
  workerBytes: Buffer.byteLength(workerCode, "utf8"),
  
}, null, 2));
