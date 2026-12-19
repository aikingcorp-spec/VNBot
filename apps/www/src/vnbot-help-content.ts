export const VNBOT_HELP_CHAPTERS: Readonly<Record<string, string>> = {
  "chat-may-chu": `# Kết nối ứng dụng trò chuyện cho máy chủ

Người dùng có thể nhờ người vận hành chuyển tiếp các bước dưới đây. Bạn cần quyền quản trị máy chủ VNBot và quyền quản lý bot Telegram hoặc ứng dụng Slack tương ứng.

<h2 id="telegram-va-slack">Thiết lập Telegram và Slack</h2>

Mở **Cài đặt** → **Nhắn tin**. Trong **Ứng dụng trò chuyện của máy chủ**, chọn **Thiết lập** ở hàng cần nối. Nếu không thấy nút, kiểm tra quyền quản trị viên máy chủ hoặc nhờ người vận hành cấu hình. Với thông tin đã có, mở menu của hàng đó rồi chọn **Sửa thông tin đăng nhập**.

### Telegram

1. Tạo bot bằng lệnh \`/newbot\` trong cuộc trò chuyện với BotFather. Điền mã BotFather trả về vào trường \`Bot token\`.
2. Tạo một chuỗi bí mật riêng từ chữ, số, gạch ngang hoặc gạch dưới. Điền chuỗi đó vào \`Webhook secret\` rồi chọn **Lưu**. Với máy chủ đơn lẻ chưa đăng ký webhook, API có thể nhận tin bằng cách thăm dò Telegram.
3. Nếu dùng webhook, sao chép **URL webhook** VNBot hiển thị và đăng ký URL HTTPS đó bằng phương thức \`setWebhook\` của Telegram Bot API. Đặt \`secret_token\` trùng với chuỗi vừa lưu. Máy chạy nhiều bản API cần đăng ký webhook trước khi chạy song song. Giữ riêng mã bot và chuỗi bí mật.
4. Trong **Nhắn tin**, mở kết nối Telegram và làm theo chỉ dẫn ghép nối. Gửi một tin nhắn thử trực tiếp cho bot.

### Slack

1. Tạo ứng dụng Slack cho workspace của bạn và cài vào workspace. Lấy bot token cùng signing secret của ứng dụng.
2. Điền vào \`Bot token\` và \`Signing secret\` ở hàng Slack rồi chọn **Lưu**. Trong phần sự kiện của ứng dụng Slack, dùng **URL webhook** VNBot hiển thị làm địa chỉ nhận sự kiện. Bật sự kiện \`app_mention\` và \`message.im\`. Cấp các quyền tương ứng để đọc lượt nhắc, nhận tin nhắn riêng và gửi phản hồi. Cài lại ứng dụng Slack khi đổi quyền.
3. Mời bot vào kênh được phép, nhắc tên bot để thử, hoặc dùng chỉ dẫn ghép nối trong **Nhắn tin** để thử nhắn riêng.

Cách trên cấu hình một workspace Slack. Nếu muốn nhiều workspace tự cài qua OAuth, người vận hành đặt \`SLACK_CLIENT_ID\`, \`SLACK_CLIENT_SECRET\` và \`SLACK_SIGNING_SECRET\` trên API và worker. Đăng ký đường dẫn \`/api/v1/messaging/install/slack/callback\` trên địa chỉ API công khai làm địa chỉ chuyển hướng. Địa chỉ nhận sự kiện vẫn là \`/api/v1/messaging/webhook/slack\`. Khi chuyển từ mã bot tĩnh sang OAuth, ghép nối lại các tài khoản và cuộc trò chuyện Slack đang dùng.
`,
  "co-gi-moi": `# Có gì mới trong VNBot

<h2 id="v0-7-0">VNBot 0.7.0</h2>

Tính năng mới:

- Tạo và thu hồi khóa API theo bot hoặc Space trong phần Cài đặt.
- Chia sẻ trang cho Space khác trong cùng tổ chức với quyền Xem hoặc Tương tác. Chủ trang có thể thu hồi quyền.
- Bot có thể đính kèm thành phẩm đến 50 MiB theo cấu hình mặc định. Video lớn hơn 10 MiB chỉ tải khi bạn bấm phát.
- Tìm plugin trong danh mục chung, nhập plugin từ GitHub và tạo kỹ năng cho bot. Xem [plugin và kỹ năng](/help/plugin-va-ky-nang/#nhap-plugin).
- Cài và đăng nhập Antigravity ngay trong VNBot trên Windows, macOS và Linux, không cần mở Terminal. Nếu máy đã có sẵn Antigravity, VNBot dùng luôn bản đó.
- Chỉ và hỏi cho biết lý do khi chưa thể gọi Live.
- Xem lại thông tin chẩn đoán khi gặp lỗi trong cuộc trò chuyện. Nếu đăng nhập qua trình duyệt bị gián đoạn, bạn có thể mở lại trình duyệt hoặc sao chép liên kết.
- Bot dùng năm linh vật VNBot. Ảnh đại diện bạn tự tải lên được giữ nguyên.

Sửa lỗi và ổn định:

- Trên Windows, VNBot giữ đúng cửa sổ bạn chọn khi chia sẻ màn hình. Khi chỉ và hỏi hai vùng ảnh cùng nhãn, VNBot phân biệt hai vùng theo vị trí bạn đã chọn.
- Khi desktop kết nối tới máy chủ từ xa, đăng nhập Antigravity diễn ra qua trình duyệt bạn mở. Sau khi đăng nhập Google, quay lại VNBot để tiếp tục.
- Khi bot chạy nhiều thao tác Composio cùng lúc, VNBot kiểm tra quyền của từng thao tác. Các kỹ năng từ tiện ích cá nhân tuân theo quyền của từng thành viên trong Space.
- VNBot giữ lại công việc chưa lưu khi máy tính của bot gặp lỗi lúc tạo bản lưu.
- Bộ cài .deb đi kèm PostgreSQL cần Ubuntu 24.04 trở lên. Xem [cách nâng cấp và giữ dữ liệu](/help/nang-cap/#may-chu) nếu VNBot đang chạy trên máy chủ của bạn.
`,
  "cuoc-hop": `# Cho bot tham gia cuộc họp

Xin phép người tham gia trước khi để bot ghi âm hoặc chép lời. Thành viên trong Space có thể đọc bản chép lời được chia sẻ tại đó.

<h2 id="noi-nha-cung-cap">Nối nhà cung cấp cuộc họp trên máy chủ</h2>

Người vận hành chuẩn bị một workspace Recall.ai. Trong cấu hình của API và worker, đặt \`MEETING_PROVIDER=recall\`, \`MEETING_API_KEY\`, \`MEETING_REGION\` cùng \`MEETING_WEBHOOK_SECRET\` của workspace. Dùng \`MEETING_WEBHOOK_SIGNATURE=svix\` nếu workspace dùng chữ ký Svix. Kiểm tra gói và phí ghi âm, chép lời của nhà cung cấp.

Trong workspace của nhà cung cấp, đặt địa chỉ nhận sự kiện thành \`/api/meetings/events\` trên địa chỉ API HTTPS công khai. Đăng ký các sự kiện trạng thái bot cùng \`recording.done\`, \`recording.failed\`, \`transcript.done\` và \`transcript.failed\`. Nạp cấu hình mới cho hai dịch vụ, rồi bật cho Space cần dùng.

<h2 id="bat-cho-space">Bật tính năng cho một Space</h2>

1. Nhờ người vận hành thêm ID của Space vào \`MEETING_SPACE_IDS\` trên API và worker rồi nạp lại cấu hình. Tách nhiều ID bằng dấu phẩy. Giá trị \`*\` bật cho mọi Space, kể cả Space tạo sau.
2. Mở cuộc trò chuyện với bot trong Space đã bật, chọn **Cuộc họp** rồi dùng **Tham gia bằng liên kết**. Dán liên kết người tham dự của cuộc gọi Google Meet, Zoom hoặc Microsoft Teams.
3. Nếu phòng họp có phòng chờ, chấp nhận bot và cấp quyền ghi theo yêu cầu của nền tảng. Mở lại **Cuộc họp** để kiểm tra kết quả.

<h2 id="noi-lich">Kết nối Google Calendar với bot</h2>

1. Người vận hành tạo OAuth client web trong Google và bật Google Calendar API. Đăng ký \`/api/meetings/calendar/oauth/callback\` trên địa chỉ web HTTPS của VNBot. Quyền cần cấp là đọc sự kiện lịch và đọc email tài khoản.
2. Điền \`MEETING_CALENDAR_CLIENT_ID\`, \`MEETING_CALENDAR_CLIENT_SECRET\` và cùng một \`MEETING_SIGNING_KEY\` chuyên dùng trên API và worker. Đăng ký \`calendar.update\` và \`calendar.sync_events\` vào \`/api/meetings/calendar/webhook\` trên địa chỉ API công khai của VNBot. Nếu dùng khóa ký riêng cho địa chỉ lịch, đặt \`MEETING_CALENDAR_WEBHOOK_SECRET\`.
3. Sau khi người vận hành nạp cấu hình, mở **Cuộc họp** của bot. Trong **Tự động tham gia cuộc họp trong lịch**, bấm **Kết nối lịch**, đăng nhập và chọn một cuộc họp hoặc cả chuỗi lặp. Trên desktop, đăng nhập mở trong trình duyệt và cần địa chỉ web HTTPS công khai. Quay lại VNBot sau khi cấp quyền.
4. Kiểm tra sự kiện hiện **Đã lên lịch**. Khi tổ chức cuộc gọi, cho bot vào phòng chờ và cấp quyền ghi nếu được hỏi.
`,
  "gui-plugin": `# Gửi và xét duyệt tiện ích mở rộng

Chuẩn bị một tiện ích mở rộng chạy được trong VNBot và chỉ dùng dữ liệu mẫu khi kiểm thử.

<h2 id="xet-duyet">Xét duyệt đề xuất và yêu cầu nhận trang</h2>

Trong danh sách xét duyệt của máy chủ, mở thẻ **Đang chờ**. Đối chiếu tên, địa chỉ kho mã, trang web và hướng dẫn kiểm thử với thông tin trong đề xuất. Với yêu cầu liên quan đến một trang tích hợp, dùng mã định danh hiện trong đề xuất để đối chiếu hồ sơ. Nếu thiếu thông tin để xác minh, có thể để lại đề xuất chờ xử lý.

Bấm **Phê duyệt** hoặc **Từ chối** đối với đề xuất tiện ích. Với yêu cầu nhận trang, dùng **Duyệt yêu cầu nhận** hoặc **Từ chối yêu cầu nhận**. Khi từ chối, nêu lý do cụ thể để người gửi biết cần sửa gì.

<h2 id="gui-xet-duyet">Gửi tiện ích cho kho VNBot</h2>

[Nhập và thử tiện ích trong VNBot](/help/plugin-va-ky-nang/#nhap-plugin) trước. Chuẩn bị địa chỉ kho GitHub công khai, địa chỉ logo, mô tả việc tiện ích giải quyết và cách kiểm thử. Sau khi điền biểu mẫu, xác nhận đã thử và gửi xét duyệt. Kết quả xét duyệt được gửi qua email.
`,
  "may-tinh-docker": `# Cài Docker cho máy tính của bot

<h2 id="cai-docker">Khi VNBot báo chưa cài Docker</h2>

Máy tính riêng của bot cần Docker chạy trên máy đặt VNBot. Nếu bạn đang dùng VNBot từ xa, nhờ người vận hành máy đó kiểm tra.

1. Trên Windows hoặc macOS, [tải Docker Desktop từ Docker](https://www.docker.com/products/docker-desktop/) rồi mở Docker Desktop. Trên Ubuntu hoặc Debian, mở cửa sổ dòng lệnh và chạy lệnh VNBot hiển thị.

   \`\`\`sh
   sudo apt update && sudo apt install docker.io
   \`\`\`

2. Nếu VNBot báo tài khoản Linux chưa có quyền dùng Docker, nhờ người quản trị máy cấp quyền cho tài khoản đang chạy VNBot. Đăng xuất khỏi hệ điều hành rồi đăng nhập lại để quyền mới có hiệu lực. Chỉ cấp quyền Docker cho tài khoản bạn tin cậy.
3. Quay lại VNBot và bấm **Khởi động lại và thử lại** nếu nút này đang hiển thị.
`,
  "nang-cap": `# Nâng cấp VNBot và giữ dữ liệu

Cập nhật trên máy đang giữ bot, cuộc trò chuyện và tệp. Nếu bạn đang nối tới máy khác, người vận hành máy đó cần thực hiện các bước dành cho máy chủ.

<h2 id="tu-van-hanh">Bắt đầu chạy VNBot trên máy của bạn</h2>

1. Mở [Tải VNBot](https://app.vnbot.run/tai-app) và chọn bộ cài theo hệ điều hành của máy sẽ giữ dữ liệu.
2. Mở VNBot trên máy đó, đăng nhập rồi tạo bot trong Space. Máy này giữ bot, cuộc trò chuyện và tệp của bạn.
3. Nếu trước đây dùng VNBot Cloud, xem [cách mang cấu hình bot về máy](#chuyen-tu-cloud). Nếu đã cài máy chủ và muốn lên bản mới, xem [cách nâng cấp](#may-chu).

<h2 id="chuyen-tu-cloud">Mang cấu hình bot từ Cloud về máy của bạn</h2>

1. Trong màn hình thông báo hết hạn mức máy Cloud, mở nút xuất bot và lưu tệp \`vnbot.bot.json\` cho từng bot cần giữ. Tải riêng những tệp làm việc cần lưu trước khi mất quyền truy cập.
2. [Cài VNBot trên máy của bạn](#tu-van-hanh). Khi tạo bot trên máy mới, dùng tệp đã tải để xem lại tên, hướng dẫn và cấu hình. Kết nối lại các dịch vụ mà bot cần.
3. Kiểm tra bot mới với dữ liệu mẫu. Cuộc trò chuyện, tệp làm việc và trí nhớ vẫn lưu ở máy cũ.

<h2 id="may-chu">Nâng cấp máy chủ đang chạy</h2>

Lên lịch lúc ít người dùng. Sao lưu cơ sở dữ liệu, tệp dữ liệu, cấu hình cùng các khóa mã hóa đang dùng. Giữ lại bản cài hoặc thẻ ảnh đang chạy và kiểm tra rằng có thể đọc bản sao lưu trước khi cập nhật.

### Ubuntu với bộ cài .deb

VNBot 0.7.0 cần Ubuntu 24.04 trở lên khi dùng gói .deb của VNBot. Trên máy Linux có giao diện, phần cập nhật cho bản .deb có nút **Tải bộ cài .deb**. Với VPS, lấy bộ cài .deb mới nhất từ [Tải VNBot](https://app.vnbot.run/tai-app) rồi chuyển tệp lên máy đang chạy VNBot.

Cài đè gói trên cùng máy, với cùng tài khoản chạy VNBot. Thay tên tệp ví dụ dưới đây bằng tên bộ cài đã tải.

\`\`\`sh
sudo apt install ./VNBot-moi.deb
\`\`\`

Nếu bản cài chạy qua dịch vụ \`vnbot\`, kiểm tra \`systemctl is-active vnbot\` và khởi động lại dịch vụ nếu còn chạy bản cũ. Với ứng dụng có cửa sổ, thoát hẳn rồi mở lại. Mở địa chỉ VNBot đang dùng, kiểm tra phiên bản, đăng nhập bằng tài khoản cũ rồi mở lại một cuộc trò chuyện và một tệp đã có.

### Docker Compose

1. Dùng đúng thư mục dự án, tệp \`.env\`, danh sách tệp Compose và tên dự án hiện tại để giữ nguyên các ổ dữ liệu. Xem ghi chú của bản mới trước nếu bản cũ dùng một phiên bản chính PostgreSQL khác.
2. Với bản cài dùng ảnh phát hành, sửa dòng có \`IMAGE_TAG=\` trong tệp \`.env\` của bản cài thành thẻ đầy đủ của bản muốn cài. Ví dụ dưới đây dùng tệp từ trình cài ảnh. Thêm lại mọi tệp ghi đè của bản cài khi chạy. Với bản tự dựng ảnh \`local\`, dùng mã nguồn của bản định cài và chạy \`up\` với \`--build\` thay cho bước \`pull\`.
3. Đợi API báo khỏe. Kiểm tra bằng tài khoản đang dùng như ở bước dành cho .deb.

\`\`\`sh
docker compose --env-file .env -f docker-compose.images.yml pull api worker web
docker compose --env-file .env -f docker-compose.images.yml up -d --wait --pull never api worker web
\`\`\`

Giữ các ổ dữ liệu Compose. Tránh \`docker compose down -v\` vì lệnh đó có thể xóa chúng. Nếu di chuyển dữ liệu thất bại, kiểm tra trạng thái trước khi thử lại. Bật lại ảnh cũ không hoàn tác thay đổi cơ sở dữ liệu. Dùng bản sao lưu tương ứng nếu cần phục hồi về trước lần nâng cấp.

Nếu người vận hành đã bật bộ cập nhật Compose và trang quản trị hiện **Cập nhật máy chủ**, dùng nút đó sau khi sao lưu. VNBot sẽ kiểm tra bản phát hành và báo kết quả trên trang quản trị.
`,
  "oauth-mcp": `# Đăng nhập một máy chủ MCP bằng OAuth

OAuth cho phép bạn đăng nhập vào dịch vụ MCP bằng tài khoản của mình. Một số dịch vụ yêu cầu tạo OAuth client và đăng ký trước địa chỉ mà VNBot nhận kết quả đăng nhập.

<h2 id="loi-dia-chi-chuyen-huong">Sửa lỗi địa chỉ chuyển hướng</h2>

1. Mở VNBot tại địa chỉ web chính thức mà người vận hành máy chủ cung cấp. Nếu bạn vào qua IP, địa chỉ nội bộ hoặc tên miền khác, hãy thử lại từ địa chỉ chính thức.
2. Nếu dùng máy chủ tự vận hành, kiểm tra \`WEB_ORIGIN\` của API đúng giao thức, tên miền và cổng mà bạn dùng. VNBot đăng ký đường dẫn \`/mcp/oauth/callback\` trên địa chỉ web đó. Sau khi sửa cấu hình, nạp lại API. Giữ nguyên các địa chỉ truy cập hợp lệ của hệ thống khi đổi cấu hình proxy.
3. Nếu nhà cung cấp từ chối địa chỉ, vào màn hình thiết lập OAuth của kết nối MCP. Sao chép giá trị **URI chuyển hướng** và thêm nguyên giá trị đó vào danh sách địa chỉ được phép của đúng OAuth client. Kiểm tra cả \`https://\`, cổng và đường dẫn. Quay lại VNBot, mở một lượt đăng nhập mới.

<h2 id="tao-oauth-client">Tạo OAuth client khi dịch vụ MCP yêu cầu</h2>

1. Trong biểu mẫu thiết lập kết nối MCP, lấy **URI chuyển hướng** đang hiển thị. Nút **Sao chép Redirect URI** sao chép cả địa chỉ.
2. Dùng liên kết mở trang của nhà cung cấp ngay trong biểu mẫu nếu có. Tạo OAuth client cho ứng dụng web theo yêu cầu nhà cung cấp và đăng ký địa chỉ vừa sao chép. Nếu dịch vụ yêu cầu phê duyệt ứng dụng hoặc chỉ cho tài khoản thử nghiệm đăng nhập, hoàn tất bước đó ở phía nhà cung cấp.
3. Trở lại VNBot, điền **Client ID** và **Client secret** nếu biểu mẫu yêu cầu. Nếu trường là **Client secret (tuỳ chọn)**, làm theo yêu cầu của nhà cung cấp. Chỉ nhập mã bí mật vào trường dành cho nó.
4. Bấm **Lưu và đăng nhập**, chọn tài khoản được cấp quyền ở nhà cung cấp, rồi quay lại VNBot. Nếu hủy đăng nhập, có thể thử lại với client vừa lưu.
`,
  "plugin-va-ky-nang": `# Tiện ích mở rộng và kỹ năng

Kỹ năng là hướng dẫn bot có thể dùng lại. Tiện ích mở rộng là gói có thể chứa một hoặc nhiều kỹ năng hoặc kết nối MCP.

<h2 id="nhap-plugin">Tạo và nhập tiện ích mở rộng từ GitHub</h2>

1. Tạo kho GitHub công khai. Đặt \`plugin.json\` trong một thư mục \`.claude-plugin\`, \`.codex-plugin\`, \`.cursor-plugin\` hoặc \`.grok-plugin\` theo định dạng bạn dùng. Ví dụ tối giản cho một gói kỹ năng là \`.claude-plugin/plugin.json\` với nội dung \`{"name":"kiem-tra-don-hang","description":"Hướng dẫn kiểm tra đơn hàng"}\`.
2. Đặt nội dung hướng dẫn trong \`skills/<ten-ky-nang>/SKILL.md\`. Nếu thêm MCP, dùng tệp cấu hình MCP đúng theo định dạng của gói. Đọc lại toàn bộ kho trước khi công khai và bỏ khóa bí mật, mật khẩu và dữ liệu khách hàng.
3. Trong màn hình tiện ích mở rộng của VNBot, mở **Nâng cao** nếu menu nhập chưa hiện, bấm **Thêm tùy chỉnh** rồi chọn **Từ GitHub**. Dán địa chỉ HTTPS của kho công khai vào **URL GitHub của tiện ích mở rộng**. Nếu tiện ích nằm trong thư mục con, dán địa chỉ GitHub của thư mục đó.
4. Bấm **Xem trước**. Kiểm tra tiện ích và kỹ năng hiện đúng, rồi bấm **Thêm** cho gói kỹ năng hoặc **Kết nối** cho tiện ích có kết nối. Thử với một bot và dữ liệu mẫu.

<h2 id="tao-ky-nang">Tạo kỹ năng của riêng bạn</h2>

1. Trong **Kỹ năng**, bấm **Thêm**, rồi chọn **Viết thủ công** hoặc **Kỹ năng mới**, tùy menu đang hiển thị.
2. Sửa mẫu \`SKILL.md\`. Dùng tên ngắn dễ nhận biết, mô tả khi nào nên dùng kỹ năng và viết từng bước bot cần làm.
3. Bấm **Lưu**, rồi nhờ bot trong Space hiện tại thử làm đúng việc đó. Nếu menu có **Tạo trong trò chuyện**, bạn cũng có thể mô tả việc cần làm và nhờ bot soạn kỹ năng cùng bạn.

<h2 id="nhap-ky-nang">Nhập gói kỹ năng có sẵn từ GitHub</h2>

Trong **Kỹ năng**, chọn **Thêm** → **Từ GitHub**. Dán địa chỉ HTTPS của kho công khai hoặc thư mục chứa gói có \`plugin.json\` hay các tệp \`SKILL.md\`. Bấm **Xem trước** để kiểm tra nội dung, rồi bấm **Thêm**. Nếu bạn tự viết gói, xem [cách sắp xếp tệp](#nhap-plugin).
`,
  "tai-khoan-may-chu": `# Tài khoản trên máy chủ của bạn

Nếu màn hình đăng nhập yêu cầu liên kết thiết lập hoặc không gửi được email đặt lại mật khẩu, hãy nhờ người vận hành máy chủ làm theo mục tương ứng.

<h2 id="lay-lien-ket">Lấy liên kết tạo tài khoản đầu tiên</h2>

1. Trên máy chủ chưa có tài khoản đăng nhập, người vận hành đặt \`VNBOT_FIRST_ACCOUNT_SETUP=true\` và \`SIGNUPS_ENABLED=false\` trong cấu hình API. Giữ đăng nhập bằng mật khẩu bật. Địa chỉ web công khai phải dùng HTTPS. Khởi động lại API với cấu hình mới.
2. Nếu đã cài bằng \`install-images.sh\`, chạy \`bash install-images.sh --setup-link\` trong thư mục cài đặt. Với Compose tự quản lý, chạy \`node dist/cli/first-account-link.js\` trong container \`api\` của bản cài đang chạy.
3. Mở liên kết vừa nhận trên đúng máy chủ. Điền email, đặt mật khẩu ít nhất 16 ký tự rồi chọn **Tạo tài khoản**. Liên kết chỉ dùng một lần, hết hạn sau 15 phút. Tạo liên kết mới sẽ làm liên kết cũ hết hiệu lực. Chỉ gửi riêng cho người tạo tài khoản.

Tài khoản đầu tiên vẫn cần được cấp quyền riêng nếu người đó sẽ quản trị máy chủ.

<h2 id="cap-quyen-quan-tri">Cấp quyền quản trị máy chủ</h2>

1. Sau khi đăng nhập, vào **Cài đặt** → **Tài khoản** và tìm **Quản trị viên máy chủ**. Nếu app yêu cầu xác minh email, làm bước đó trước.
2. Bấm **Thiết lập quản trị viên** hoặc **Cách nhận quyền truy cập**, rồi bấm **Sao chép lệnh**. Gửi lệnh cho người vận hành máy chủ để họ chạy trong container \`api\`. Với bản cài có trình nạp cấu hình, giữ nguyên cả phần đầu của lệnh đã sao chép.
3. Tải lại **Cài đặt**. Nút **Mở trang quản trị** xuất hiện khi tài khoản đã có quyền và email đã được xác minh.

<h2 id="gui-email">Gửi email xác minh và đặt lại mật khẩu</h2>

Người vận hành chuẩn bị địa chỉ gửi đã được nhà cung cấp email xác minh. Trong cấu hình của API, chọn một trong hai cách.

- SMTP dùng \`EMAIL_PROVIDER=smtp\`, \`SMTP_URL\` và \`EMAIL_FROM\`. Lấy máy chủ, cổng và thông tin đăng nhập SMTP từ nhà cung cấp. Dùng TLS.
- Resend dùng \`EMAIL_PROVIDER=resend\`, \`EMAIL_API_KEY\` và \`EMAIL_FROM\`. Chọn khóa chỉ có quyền gửi từ tên miền đã xác minh.

Lưu cấu hình trong tệp riêng của bản cài. Với Compose, tạo lại dịch vụ \`api\` để nạp cấu hình mới. Mở đúng địa chỉ VNBot của máy chủ. Chọn **Quên mật khẩu?**, nhập email tài khoản rồi chọn **Gửi link đặt lại**. Kiểm tra hộp thư rác và nhật ký gửi của nhà cung cấp nếu thư chưa tới.

Nếu không thể bật gửi email, người vận hành cần xác minh người yêu cầu trước, rồi dùng lệnh sau trong container \`api\`. Lệnh hỏi mật khẩu mới qua lời nhắc ẩn và thu hồi các phiên đã đăng nhập.

\`\`\`sh
node dist/cli/admin.js account password-reset nguoidung@example.com
\`\`\`

Nếu bản cài dùng trình nạp cấu hình, chạy lệnh bằng cùng trình nạp với lệnh ở mục cấp quyền quản trị. Đăng nhập lại bằng email và mật khẩu mới.
`,
};
