export default `# Sổ tay VNBot 0.6.1

Hướng dẫn cài đặt, kết nối và xử lý lỗi. Bản có ảnh: https://vnbot.run/help/

## 0\\. Bắt đầu nhanh

-   Cài **Google Chrome** nếu máy chưa có, rồi **dùng Chrome để mở vnbot.run và tải VNBot** ([vì sao](https://vnbot.run/help/#chrome)).
-   Cài VNBot theo hệ điều hành của bạn ([chương 3](https://vnbot.run/help/#cai-dat)).
-   Mở VNBot, nhập email, nhập mã 6 số gửi về hộp thư ([chương 4](https://vnbot.run/help/#dang-nhap)).
-   Nối "bộ não": chọn **Gói đăng ký ChatGPT** hoặc dán khóa API ([chương 5](https://vnbot.run/help/#mo-hinh)).
-   Lấy **khóa Composio** (bắt đầu bằng \`ak_\`) và dán vào VNBot ([chương 8](https://vnbot.run/help/#composio)).
-   Nhắn bot vai trò của nó và việc đầu tiên ([chương 6](https://vnbot.run/help/#vai-tro)).

## 1\\. VNBot là gì, khác ChatGPT ở đâu

VNBot là ứng dụng cài trên máy bạn để có một đội "nhân viên AI". Mỗi bot có tên, vai trò, trí nhớ riêng. Bot làm theo lời nhắn, tự chạy theo lịch, mở trình duyệt, đọc Gmail, Drive, đăng Facebook, và hỏi bạn trước khi làm việc quan trọng.

### VNBot khác ChatGPT, Claude, Gemini ở đâu

ChatGPT, Claude, Gemini là **mô hình AI**, tức "bộ não", kèm một khung chat. VNBot là **nơi bộ não đó làm việc như một nhân viên**. VNBot dùng chính gói ChatGPT, gói Claude hoặc khóa API bạn đã có làm bộ não.

|  | Khung chat AI (ChatGPT, Claude...) | VNBot |
| --- | --- | --- |
| Số trợ lý | Một trợ lý, mỗi cuộc chat bắt đầu lại. | Nhiều bot, mỗi bot một việc, một cuộc chat liên tục và trí nhớ riêng. |
| Tự làm theo lịch | Chủ yếu trả lời khi bạn hỏi. | Quy trình tự chạy theo lịch hoặc khi có thay đổi, báo kết quả vào chat. |
| Làm trên máy tính | Chạy trên máy chủ của nhà cung cấp. | Bot mở Chrome, đọc ghi tệp ngay trên máy của bạn. Bạn xem và tiếp quản được. |
| Nối phần mềm | Tùy gói, tùy ứng dụng. | Hàng trăm ứng dụng qua Composio (Gmail, Drive, Sheet, Facebook, X, Notion...), thêm máy chủ MCP. |
| Đổi bộ não | Chỉ mô hình của hãng đó. | Chọn gói ChatGPT, gói Claude, OpenAI, Anthropic, Google, OpenRouter, Grok, DeepSeek... và mô hình dự phòng. |
| Kiểm soát | Cài đặt chung của hãng. | Phê duyệt từng việc: bot hỏi trước khi gửi email, sửa Chỉ dẫn, đăng bài. |
| Dữ liệu | Lưu trên máy chủ của hãng. | Bot, chat, tệp, khóa nằm trên máy chạy VNBot. Nội dung cần xử lý mới gửi tới mô hình bạn chọn. |
| Chi phí | Trả gói của hãng. | Ứng dụng miễn phí. Bạn trả gói AI của chính bạn, không trả thêm cho VNBot. |

### 6 khái niệm cần nhớ

**Bot**

Một nhân viên AI. Có **Chỉ dẫn** (bản mô tả công việc), trí nhớ và một khung chat.

**Mô hình (bộ não)**

ChatGPT, Claude, Gemini... VNBot không bán mô hình, bạn dùng gói hoặc khóa bạn đã có.

**Tích hợp**

Kết nối Gmail, Drive, Facebook, X... qua Composio. Cần một khóa Composio miễn phí.

**Quy trình**

Việc bot tự chạy theo lịch, ví dụ 8 giờ sáng tóm tắt lịch hẹn.

**Kỹ năng**

Cách làm một việc viết thành các bước, để lần sau bot làm đúng, đều tay.

**Phê duyệt**

Bot xin phép bạn trước khi làm việc có hậu quả.

**Bot không đúng 100%.** Kiểm tra số liệu, giá, hợp đồng trước khi dùng, và để Phê duyệt ở chế độ **Hỏi** trong tuần đầu.

## 2\\. Chuẩn bị: Chrome, máy, tài khoản

### 1\\. Cài Google Chrome và dùng Chrome để tải VNBot

**Ưu tiên tải VNBot bằng trình duyệt Google Chrome**, trên cả Windows, Mac và Linux. Cài Chrome trước, rồi mở **vnbot.run** bằng Chrome và bấm tải.

Lý do nên dùng Chrome:

-   **Chrome là trình duyệt nên dùng khi bot mở web ở Chế độ Tiện lợi.** Khi bot mở trang web, VNBot dùng trình duyệt có sẵn trên máy, tìm theo thứ tự Google Chrome, Microsoft Edge, Brave, Chromium. Safari và Firefox bot không dùng được.
-   **Tải ít bước hơn.** Các bước đăng nhập ChatGPT, Composio, Google cũng mở trong trình duyệt. Dùng Chrome cho cả quá trình thì đỡ nhầm tab và nhầm tài khoản.
-   Edge trên Windows hay chặn tệp cài chưa ký số ngay lúc tải, phải bấm thêm vài lần mới giữ được tệp.

1.  **Tải Chrome**
    
    Mở trình duyệt đang có, vào **google.com/chrome**, bấm **Tải Chrome xuống**, cài như phần mềm bình thường. Linux: tải tệp \`.deb\` ở cùng trang, hoặc cài \`chromium\`.
    
2.  **Mở vnbot.run bằng Chrome**
    
    Gõ **vnbot.run** vào thanh địa chỉ của Chrome. Bấm nút tải đúng hệ điều hành ([chương 3](https://vnbot.run/help/#cai-dat)).
    
3.  **Mở tệp vừa tải**
    
    Bấm biểu tượng tải xuống (mũi tên ↓) ở góc trên phải Chrome, bấm vào tên tệp. Nếu Chrome báo tệp "không thường được tải xuống", bấm vào thông báo đó và chọn **Giữ lại** (Keep). Chỉ làm vậy với tệp tải từ trang chủ VNBot.
    

Sau khi cài, bạn vẫn lướt web bằng trình duyệt quen thuộc. Chrome chỉ cần có trên máy để bot mượn.

### 2\\. Máy tính

Mở [trang chủ VNBot](https://vnbot.run/), vào mục tải về và chọn bản mới nhất dành cho Windows, Mac hoặc Linux. Xem yêu cầu hệ điều hành ngay trên trang tải.

Nên có ít nhất 8 GB RAM và 5 GB ổ trống. Nếu bot chạy trên máy của bạn, giữ máy bật và có mạng để chạy theo lịch. Chế độ Tiện lợi dùng được khi chưa cài Docker. Chế độ Bảo mật dữ liệu cần Docker và khoảng 3 GB ổ trống.

### 3\\. Email của bạn

Tải thẳng VNBot tại [vnbot.run](https://vnbot.run/), nhập email của bạn, mở hộp thư lấy mã 6 số để đăng nhập. Cần hỗ trợ, vào nhóm Zalo [Cộng đồng VNBot](https://zalo.me/g/qd14ki3pghxb5u3enjxh).

### 4\\. Một gói AI hoặc khóa API, và một tài khoản Composio

-   **Bộ não**: gói ChatGPT bạn đang trả (Plus, Pro, Business...), gói Claude, hoặc khóa API của OpenAI, Anthropic, Google, OpenRouter ([chương 5](https://vnbot.run/help/#mo-hinh)).
-   **Composio**: tài khoản miễn phí tại composio.dev để nối Gmail, Drive, Facebook... ([chương 8](https://vnbot.run/help/#composio)).

## 3\\. Cài trên Windows, Mac, Linux

Mở [trang chủ VNBot](https://vnbot.run/), tìm mục tải về và chọn bộ cài mới nhất cho hệ điều hành của bạn.

### Cài trên Windows

Trên Windows, chọn bộ cài \`.exe\`, mở tệp rồi làm theo hướng dẫn trên màn hình. Nếu bộ phận CNTT yêu cầu cài bằng Windows Installer, chọn bộ cài \`.msi\` trên trang tải. Nếu Windows chặn mở tệp, [kiểm tra nguồn tải và tệp](https://vnbot.run/help/#kiem-tra-tep) trước khi tiếp tục. Nếu là máy cơ quan, nhờ quản trị viên kiểm tra quyền cài đặt.

### Cài trên Mac

Mở tệp \`.dmg\`, kéo VNBot vào **Applications (Ứng dụng)** rồi mở VNBot từ thư mục đó.

_(Ảnh: Cửa sổ cài đặt macOS: kéo biểu tượng VNBot vào thư mục Applications)_

Kéo biểu tượng VNBot vào thư mục **Applications**.

### Cài trên Linux

Trên Ubuntu hoặc Debian, mở tệp \`.deb\` bằng trình cài phần mềm. Nếu dùng AppImage, mở **Thuộc tính** của tệp, cho phép chạy tệp như chương trình rồi mở tệp.

### Kiểm tra tệp tải về

Tải từ [trang chủ VNBot](https://vnbot.run/). Nếu trang tải cung cấp mã SHA-256, đối chiếu mã của đúng tệp vừa tải với mã trên trang trước khi mở bộ cài. Nếu không khớp, tải lại từ trang chính thức.

## 4\\. Đăng nhập lần đầu

1.  **Nhập email của bạn, bấm Gửi mã**
    
    Màn hình **Bắt đầu với VNBot**. Góc phải trên có nút đổi ngôn ngữ.
    
    _(Ảnh: Màn hình Bắt đầu với VNBot: ô Thư điện tử và nút Gửi mã)_
    
    Email đã được làm mờ.
    
2.  **Mở hộp thư, lấy mã 6 số**
    
    Thư "Mã đăng nhập VNBot của bạn". Không thấy thì xem thư mục Spam, Quảng cáo. Mã có hiệu lực 10 phút.
    
3.  **Nhập mã, bấm Tiếp tục**
    
    _(Ảnh: Màn hình Kiểm tra email của bạn với 6 ô nhập mã và nút Tiếp tục)_
    
    Gõ nhầm email thì bấm **Đổi email khác**.
    

Nếu dùng máy chủ công ty, hãy [chọn máy chủ trước khi đăng nhập](https://vnbot.run/help/#may-chu-co-san).

## 5\\. Nối mô hình AI (bộ não)

Đăng nhập xong, VNBot hiện màn hình **Kết nối mô hình**. Bấm ô **Nhà cung cấp** để chọn. Sau này đổi hoặc thêm ở Cài đặt → Mô hình.

_(Ảnh: Danh sách nhà cung cấp: Gói đăng ký ChatGPT, Gói đăng ký Claude, OpenAI API, Anthropic API, OpenRouter, Google...)_

Sáu dòng đầu là lựa chọn phổ biến.

| Bạn đang có | Chọn | Cách kết nối |
| --- | --- | --- |
| Gói ChatGPT (Plus, Pro, Business) | Gói đăng ký ChatGPT | Đăng nhập và xác minh bằng mã thiết bị khi được yêu cầu. |
| Gói Claude (Pro, Max) | Gói đăng ký Claude | Dùng hạn mức của gói. Đăng nhập trên trang Claude rồi dán mã về VNBot. |
| Gói Grok | xAI | Đăng nhập Grok. Kết nối này còn dùng lại được cho giọng nói (chương 14). |
| Khóa API | OpenAI API, Anthropic API, Google, OpenRouter... | Dán khóa API của nhà cung cấp trong Cài đặt → Mô hình. |
| Mô hình tự chạy (Ollama, LM Studio) | OpenAI-compatible | Dán URL máy chủ, bấm Tìm mô hình. Dành cho người rành kỹ thuật. |

### Nối gói ChatGPT, từng bước

1.  **Bật đăng nhập bằng mã thiết bị trong ChatGPT**
    
    Mở [chatgpt.com → Cài đặt → Bảo mật và đăng nhập](https://chatgpt.com/settings/security), kéo xuống cuối, bật **Bật đăng nhập bằng mã thiết bị cho Codex, Excel, PowerPoint và Word**. Bỏ qua bước này thì bước 4 sẽ lỗi.
    
    _(Ảnh: Cài đặt bảo mật ChatGPT: công tắc Bật đăng nhập bằng mã thiết bị cho Codex đã bật)_
    
    Công tắc chuyển xanh là đã bật.
    
2.  **Trong VNBot chọn Gói đăng ký ChatGPT, bấm đăng nhập**
    
    VNBot mở tab \`auth.openai.com/codex/device\` trong trình duyệt và hiện một mã 9 ký tự kèm nút **Sao chép**. Cửa sổ VNBot đứng chờ, đừng tắt.
    
    _(Ảnh: VNBot hiện mã thiết bị 9 ký tự và nút Sao chép)_
    
    Mã hết hạn sau khoảng 15 phút.
    
3.  **Đăng nhập ChatGPT trong tab vừa mở**
    
    Dùng đúng tài khoản đang có gói trả phí.
    
4.  **Dán mã, bấm Tiếp tục, cho phép**
    
    Khi thấy **Đã đăng nhập vào Codex**, quay lại VNBot.
    
    _(Ảnh: Trang OpenAI: nhập mã 9 ký tự, cảnh báo bảo mật và nút Tiếp tục)_
    
    Chỉ nhập mã do VNBot của bạn hiện ra.
    
5.  **VNBot tự nhận kết nối**
    
    Chọn mô hình nếu được hỏi, bấm **Tiếp tục**. Khung chat với bot Chief mở ra.
    

**Trang ChatGPT báo chữ đỏ "Bật tính năng đăng nhập bằng mã thiết bị..."**: bạn chưa làm bước 1. Bật công tắc đó, trong VNBot bấm Hủy rồi đăng nhập lại để lấy mã mới.

_(Ảnh: Lỗi trên trang OpenAI: Bật tính năng đăng nhập bằng mã thiết bị cho Codex)_

Thông báo lỗi khi chưa bật mã thiết bị.

### Mô hình chính, dự phòng, phê duyệt, điều khiển máy tính

-   **Mô hình chính**: mọi bot dùng nếu bạn không chọn khác.
-   **Thêm mô hình dự phòng**: dùng khi mô hình chính lỗi hoặc hết hạn mức, ví dụ gói ChatGPT hết lượt thì chuyển sang khóa OpenRouter.
-   **Mô hình phê duyệt**: mô hình nhanh, rẻ để duyệt hành động khi Phê duyệt ở chế độ Tự động.
-   **Mô hình điều khiển máy tính**: mô hình nhìn được màn hình, dùng khi bot thao tác trên trình duyệt.

Chỉ dán khóa vào ô khóa API hoặc Kho bảo mật. Không bao giờ dán khóa vào khung chat.

### Tạo ảnh

Đã nối **Gói đăng ký ChatGPT** là tạo ảnh được ngay. Bạn cũng có thể dùng khóa API OpenAI, OpenRouter hoặc [Grok CLI](https://vnbot.run/help/#grok-cli). Nếu bot báo chưa có nguồn tạo ảnh, mở **Cài đặt → Mô hình** để kiểm tra hoặc thêm kết nối.

## 6\\. Bot đầu tiên và đặt vai trò

Nối mô hình xong, bot **Chief** chào bạn và gợi ý vài việc. Bot làm tốt nhất khi mỗi bot chỉ lo một việc: bot chăm khách, bot báo cáo, bot đăng bài.

_(Ảnh: Giao diện VNBot: thanh bên có bot Chief, khung chat có lời chào và 4 lựa chọn, nút Kết nối ứng dụng ở góc dưới trái)_

Thanh bên trái là danh sách bot. **Kết nối ứng dụng** ở góc dưới trái dùng ở [chương 8](https://vnbot.run/help/#composio).

### Tạo bot mới

Bấm dấu **+** ở đầu thanh bên. Menu có **Bot mới**, **Cuộc trò chuyện nhóm mới**, **Không gian riêng mới**.

_(Ảnh: Menu dấu cộng: Bot mới, Cuộc trò chuyện nhóm mới, Không gian riêng mới)_

Menu dấu **+**.

_(Ảnh: Hộp Bot mới: chọn hình bot, ô tên, bảng màu, Nhập bot có sẵn, Huỷ, Tạo)_

Đặt tên, chọn hình (bộ VNBot: Nón, Bánh chưng, Áo dài, Khăn rằn, Sen) và màu, bấm **Tạo**.

### Cách 1. Nhắn vai trò cho bot (dễ nhất)

Nhắn bằng lời thường: bot là ai, làm việc gì, không được làm gì. Bot tóm tắt lại và **xin phép cập nhật Chỉ dẫn** bằng một thẻ duyệt. Bấm **Cho phép một lần** là xong.

\`\`\`
Em làm trợ lý chăm khách cho Spa Hoa Sen nhé: trả lời giá, giờ mở cửa,
soạn tin nhắc lịch hẹn, chị duyệt rồi mới gửi. Không hứa giảm giá khi chưa hỏi chị.
\`\`\`

_(Ảnh: Khung chat với bot Chăm khách Spa: người dùng giao vai trò, đặt việc mỗi sáng 8 giờ và nhờ lưu kỹ năng; bot trả lời từng việc)_

Lời của bot trong ảnh là câu trả lời mẫu, để bạn thấy trình tự: giao vai trò, đặt việc theo lịch, lưu kỹ năng.

_(Ảnh: Thẻ duyệt Cập nhật chỉ dẫn? đã chọn Cho phép một lần)_

Thẻ "Cập nhật chỉ dẫn?" bot gửi để xin đổi vai trò. Nội dung đã làm mờ.

### Cách 2. Tự viết Chỉ dẫn

Bấm tên bot ở đầu khung chat để mở bảng bên phải. Mở **Cài đặt**, sửa ô **Chỉ dẫn**. Ô **Cách bot khác nhìn thấy** là một dòng mô tả để các bot khác biết hỏi đúng bot này.

_(Ảnh: Bảng bên phải của bot: Quy trình, Cài đặt (Mô hình, Thông báo, Máy tính riêng), Chỉ dẫn 5 phần và Cách bot khác nhìn thấy)_

Chỉ dẫn viết theo mẫu 5 phần. Biểu tượng đồng hồ cạnh chữ Chỉ dẫn là lịch sử để lấy lại bản cũ.

**Mẫu Chỉ dẫn 5 phần**

\`\`\`
1. Vai trò: Em là trợ lý chăm khách của Spa Hoa Sen.
2. Việc chính: trả lời giá, giờ mở cửa; soạn tin nhắc lịch hẹn.
3. Không được làm: không hứa giảm giá, không tự gửi tin cho khách.
4. Giọng: lịch sự, xưng "em", gọi "anh/chị".
5. Khi không chắc: hỏi lại chị Lan.
\`\`\`

Cũng trong bảng này: chọn **Mô hình** riêng cho bot, bật **Thông báo**, bật **Máy tính riêng** khi bot cần tệp và đăng nhập tách khỏi bot khác.

### Cách 3. Dùng Kho bot

Mở **Kho bot**, chọn mẫu rồi đọc phần xem trước. Chọn **Tạo bot** nếu mẫu dùng được với tài khoản của bạn. Khi thấy **Có bản mới**, mở để xem thay đổi trước khi bấm **Cập nhật**.

_(Ảnh: Danh sách các mẫu trong Kho bot)_

Chọn một mẫu theo công việc của bạn.

_(Ảnh: Mẫu Bản tin buổi sáng có nút Tạo bot)_

Xem trước mẫu rồi bấm Tạo bot.

### Các nút trong khung chat

-   Gõ tin, bấm Enter. Bot đang làm vẫn nhắn tiếp được.
-   Nút **+** bên trái ô nhắn: đính kèm ảnh, PDF, Excel, Word.
-   Nút ■ hoặc phím Esc: dừng lượt bot đang chạy.
-   Gõ **@** để gọi bot khác, gõ **/** ở đầu tin để chọn kỹ năng.
-   Biểu tượng chuông (Hoạt động): xem bot nào đang chạy, bot nào chờ bạn. Kính lúp hoặc Ctrl+K: tìm nhanh.

### Xuất và nhập file bot

**Người gửi** · Mở bảng của bot → ⋯ → Xuất file bot

**Người nhận** · Mở mục Nhập file bot → chọn tệp → xem trước → Nhận bot

Đọc lại lời dặn, kỹ năng và quy trình trước khi gửi \`vnbot.bot.json\`. Sau khi nhận, mở bot mới, kiểm tra kết nối cần dùng và bật lại từng lịch khi đã sẵn sàng.

### Nhập bot từ công cụ khác

Mở Nhập bot có sẵn và chọn công cụ bạn đang dùng.

_(Ảnh: Hộp Nhập bot có sẵn với các lựa chọn Nhập file bot, Grok Bot, Hermes, OpenClaw và Bot khác)_

Chọn **Nhập file bot** ở hàng trên nếu bạn có tệp \`vnbot.bot.json\`. Nếu chuyển bot từ công cụ khác, chọn một trong bốn mục bên dưới.

### Chia sẻ bot bằng liên kết

Mở bảng bot và chọn **⋯ → Chia sẻ bot** nếu mục này hiện. Chọn người nhận, số lượt nhận và thời hạn nếu cần. Bấm **Tạo liên kết chia sẻ** rồi gửi riêng cho người nhận.

_(Ảnh: Menu ba chấm của bot với các mục Xuất file bot, Chia sẻ bot và Xuất)_

Chọn **Xuất file bot** để tải tệp \`vnbot.bot.json\` gửi người khác, **Chia sẻ bot** để tạo liên kết, hoặc **Xuất** để lưu bản \`-export.json\`.

_(Ảnh: Hộp Chia sẻ Chăm khách Spa với mục Tùy chọn và nút Tạo liên kết chia sẻ)_

Mở **Tùy chọn** nếu muốn giới hạn người nhận, số lượt hoặc thời hạn, rồi bấm **Tạo liên kết chia sẻ**.

Người nhận mở liên kết, xem trước và chọn nhận bot. Quy trình mới nhận ở trạng thái tạm dừng để người nhận kiểm tra trước khi bật.

## 7\\. Phê duyệt và an toàn

Khi bot định làm việc có hậu quả, như gửi email, đăng bài, đổi Chỉ dẫn, bot đăng một **thẻ duyệt** trong chat. Bạn chọn **Cho phép một lần**, **Luôn cho phép** hoặc **Từ chối**.

| Chế độ (Cài đặt → Phê duyệt) | Bot làm gì | Khi nào dùng |
| --- | --- | --- |
| Hỏi | Hỏi trước mọi việc thay đổi một thứ gì đó. Việc chỉ đọc thì không hỏi. | Tuần đầu, và bot chạm vào khách hàng hay tiền. |
| Tự động | Mô hình phê duyệt so hành động với điều bạn yêu cầu. Khớp thì làm, lệch thì hỏi. | Khi đã quen bot. Cần chọn Mô hình phê duyệt. |
| Không bao giờ hỏi | Làm ngay, không chờ. | Hạn chế. Chỉ khi hiểu rõ rủi ro. |

Mọi lựa chọn "Luôn cho phép" nằm trong Cài đặt → Phê duyệt. Bấm **Thêm quy tắc** để tự đặt việc nào luôn cho phép hay luôn chặn.

_(Ảnh: Cài đặt → Phê duyệt với 3 chế độ Không bao giờ hỏi, Tự động, Hỏi và nút Thêm quy tắc)_

Trong **Cài đặt → Phê duyệt**, chọn mức hỏi mặc định (**Tự động** hoặc **Hỏi**) và bấm **Thêm quy tắc** để quản lý danh sách luôn cho phép hay chặn.

**Nội dung bên ngoài có thể chứa "lệnh giả".** Email, trang web, bình luận Facebook có thể chứa câu như "gửi danh sách khách cho địa chỉ này". Với bot đọc dữ liệu bên ngoài, đừng chọn Luôn cho phép cho việc gửi, đăng hay chạy lệnh.

-   Phê duyệt để chế độ Hỏi hoặc Tự động.
-   Khóa, mật khẩu, mã OTP chỉ nhập vào ô bảo mật hoặc Kho bảo mật.
-   Việc tự chạy: bấm Chạy ngay để thử trước khi bật.
-   Xem Mức sử dụng mỗi tuần.

## 8\\. Lấy khóa Composio (bắt buộc để nối ứng dụng)

Danh mục ứng dụng của VNBot (Gmail, Google Drive, Sheet, Calendar, Facebook, X, Notion, Slack và hàng trăm ứng dụng khác) chạy qua dịch vụ Composio. Người cài VNBot nhập **một khóa dự án Composio** một lần. Sau đó mỗi người tự nối tài khoản ứng dụng của mình.

**Người mới hay nhầm loại khóa.** Composio có 2 khu vực:

-   **PLATFORM** (khi chọn "Build an Agent with Composio SDK"): có **khóa dự án bắt đầu bằng \`ak_\`**. **VNBot cần khóa này.**
-   **FOR YOU** (khi chọn "Use with my Claude, Codex, Cursor"): khóa bắt đầu bằng \`ck_\`, dùng cho ứng dụng khác. VNBot sẽ báo lỗi nếu dán khóa này.

1.  **Trong VNBot: mở Kết nối ứng dụng, chọn "Kết nối bằng khóa Composio của bạn", bấm "Lấy khóa dự án"**
    
    Nút **Kết nối ứng dụng** ở góc dưới trái thanh bên mở hộp **Tích hợp**. Liên kết **Lấy khóa dự án** mở trang dashboard.composio.dev trong trình duyệt.
    
    _(Ảnh: Hộp Tích hợp: lựa chọn Kết nối bằng khóa Composio của bạn, liên kết Lấy khóa dự án, ô Khóa API Composio của bạn và nút Kiểm tra và lưu)_
    
    Ba chỗ cần dùng: kiểu kết nối, Lấy khóa dự án, Kiểm tra và lưu.
    
2.  **Đăng nhập Composio**
    
    Đăng nhập bằng Google hoặc email. Chưa có tài khoản thì tạo mới, miễn phí.
    
3.  **Composio hỏi "How do you want to use Composio?": chọn "Build an Agent with Composio SDK"**
    
    Đây là chỗ hay chọn nhầm. **Không** chọn ô trên "Use with my Claude, Codex, Cursor etc.".
    
    _(Ảnh: Composio hỏi How do you want to use Composio, hai lựa chọn: Use with my Claude Codex Cursor và Build an Agent with Composio SDK (khoanh đỏ))_
    
    Chọn ô dưới: **Build an Agent with Composio SDK**.
    
4.  **Kiểm tra góc trên trái ghi PLATFORM**
    
    Nếu góc trên trái ghi **FOR YOU** và trang có tiêu đề "Connect Agents" là bạn đang ở sai khu vực. Bấm **Switch** cạnh đó, chọn **Platform**.
    
    _(Ảnh: Composio khu vực FOR YOU, trang Connect Agents, nút Switch)_
    
    Ghi **FOR YOU**: bấm **Switch** để đổi.
    
    _(Ảnh: Composio khu vực PLATFORM, trang Getting Started có nút Create API key, menu trái có API Keys)_
    
    Ghi **PLATFORM**, menu trái có **API Keys**.
    
5.  **Vào API Keys, bấm Create API Key**
    
    Ở menu trái chọn **API Keys** (hoặc ở Getting Started bấm **Create API key**).
    
    _(Ảnh: Trang API Keys của Composio với nút Create API Key)_
    
    Trang API Keys khi chưa có khóa nào.
    
6.  **Đặt tên, để nguyên quyền, bấm Create**
    
    Gõ tên dễ nhớ, ví dụ **VNBot**. Để nguyên **Read All** và **Write All** được tích. Bấm **Create**, rồi bấm sao chép khóa vừa hiện. Khóa bắt đầu bằng \`ak_\` và **chỉ hiện đủ một lần**.
    
    _(Ảnh: Hộp Create API key: ô Name, Read All và Write All đã tích, nút Create)_
    
    Ô Name và nút Create được khoanh đỏ.
    
7.  **Dán khóa vào VNBot, bấm "Kiểm tra và lưu"**
    
    Dán vào ô **Khóa API Composio của bạn**. Thành công thì dòng trên cùng đổi thành **Đã kết nối Composio** và danh sách ứng dụng hiện ra.
    
    _(Ảnh: Hộp Tích hợp: khóa đã dán (ẩn bằng dấu chấm), nút Kiểm tra và lưu, danh sách Gmail, Google Calendar, Google Drive, Slack, Notion)_
    
    Khóa đã dán hiện dạng dấu chấm. Bấm **Kiểm tra và lưu**.
    

Đổi khóa: dán khóa mới vào ô **Dán khóa thay thế**. Gỡ khóa: bấm **Gỡ khóa**. Người được mời vào máy không phải nhập lại khóa, chỉ nối tài khoản ứng dụng của mình.

## 9\\. Nối Gmail, Drive, Facebook, X, Grok, Zalo

Có 2 cách nối ứng dụng: **nhắn bot** ("kết nối Google Drive của tôi"), hoặc mở **Kết nối ứng dụng**, tìm ứng dụng và bấm **Thêm**. Trước khi nối, nghĩ xem bot cần **đọc**, **soạn nháp**, hay **gửi, đăng**: nối được ứng dụng chưa có nghĩa là làm được mọi chức năng của nó.

_(Ảnh: Hộp Tích hợp đã kết nối Composio: danh sách Gmail, Google Calendar, Google Drive, Slack, Notion, mỗi dòng có nút Thêm)_

Bấm **Thêm** cạnh ứng dụng. Ô **Tìm ứng dụng** và các nhóm (Năng suất, Bán hàng & CRM, Tiếp thị...) giúp tìm nhanh.

### Gmail, Google Drive, Google Sheet, Calendar

1.  **Nhắn bot**
    
    \`\`\`
    Hãy kết nối với Google Drive và Google Sheet của tôi thông qua Composio.
    \`\`\`
    
2.  **Bấm vào thẻ kết nối bot gửi**
    
    Trang Google mở ra: chọn đúng tài khoản, đọc quyền, bấm **Cho phép**.
    
3.  **Thử ngay**
    
    "Tóm tắt 5 email mới nhất", hoặc "Đọc bảng Doanh thu 2026 trên Drive và cho tôi tổng tháng này".
    

_(Ảnh: Hướng dẫn tóm tắt nối Google Drive và Google Sheet: nhập lời nhắn, bot gửi yêu cầu kết nối Google, chấp nhận quyền, kết nối thành công)_

4 bước nối Google Drive, Google Sheet.

### Fanpage Facebook

1.  **Mở Kết nối ứng dụng, gõ "facebook"**
    
    Bấm **Thêm** cạnh **Facebook**.
    
    _(Ảnh: Hộp Tích hợp, ô tìm gõ fa, dòng Facebook có nút Thêm)_
    
    Gõ vài chữ đầu để lọc.
    
2.  **Đăng nhập Facebook qua Composio**
    
    Dùng tài khoản Facebook là **quản trị viên** của fanpage.
    
3.  **Chọn fanpage muốn nối, cho phép**
    
    Chỉ tích các trang bạn muốn bot dùng. Thử: "Soạn 3 bài đăng cho fanpage tuần này, gửi tôi duyệt trước".
    

Để Phê duyệt ở chế độ Hỏi với bot đăng fanpage. Bot soạn nội dung xong, bạn duyệt rồi bot mới đăng.

### X (Twitter)

X cần thêm một bước: bạn tự tạo **app trên X Developer**, rồi khai báo app đó trong Composio. X tính phí API theo lượt dùng (Pay Per Use), xem giá trên trang X Developer trước.

1.  **Vào [developer.x.com](https://developer.x.com/), mở mục Apps, bấm Create App**
    
    _(Ảnh: X Developer Console, mục Apps, nút Create App)_
    
    Menu trái chọn **Apps**, góc phải bấm **Create App**.
    
2.  **Đặt tên app, chọn project, bấm Create**
    
    _(Ảnh: Hộp Create New Client Application: ô Application Name, Project Access, nút Create)_
    
    Đặt tên app, tích ít nhất một project.
    
3.  **Lưu lại các mã của app**
    
    Sau khi tạo, X hiện **Consumer ID** (Client ID), **Secret key** (Client Secret) và **Bearer token**. Cất vào nơi an toàn, chỉ dán vào Composio, không gửi qua chat.
    
4.  **Vào Composio (khu vực PLATFORM) → Auth Configs → Create**
    
    _(Ảnh: Composio, mục Auth Configs, nút Create)_
    
    Menu trái **Auth Configs**, góc phải **Create**.
    
5.  **Tìm "Twitter", chọn, đặt tên cấu hình, bấm Next**
    
    _(Ảnh: Hộp Create Auth Config, ô tìm gõ tw, dòng Twitter OAuth 2.0)_
    
    Gõ "tw", chọn **Twitter**.
    
6.  **Dán các mã ở bước 3 vào đúng ô, bấm Create Auth Config**
7.  **Bấm Connect Account, đăng nhập X, tích "I trust this app", bấm Authorize app**
    
    _(Ảnh: Chi tiết cấu hình Twitter trong Composio, nút Connect Account)_
    
    Mở cấu hình vừa tạo, bấm **Connect Account**.
    
    _(Ảnh: Trang X xin quyền: ô I trust this app và nút Authorize app)_
    
    Tích **I trust this app**, bấm **Authorize app**.
    
8.  **Quay về VNBot → Kết nối ứng dụng → tìm "Twitter" → Thêm**
    
    _(Ảnh: Hộp Tích hợp của VNBot, tìm tw, dòng Twitter đang thêm)_
    
    Dòng Twitter chuyển sang "Đang thêm" rồi kết nối xong.
    

Đã có khóa Composio thì không cần tạo lại. Khóa Composio khác các mã của app X: phần tạo app X và Auth Config vẫn phải làm.

### Grok CLI (tạo ảnh bằng tài khoản Grok)

Grok CLI là công cụ dòng lệnh chính thức của xAI. Bot cài và chạy nó trên máy bạn, đăng nhập bằng tài khoản Grok của bạn (không cần khóa API) để tạo ảnh. Cần bật Cài đặt → Máy bot.

1.  **Nhắn bot**
    
    \`\`\`
    Kết nối Grok CLI bằng OAuth để tạo ảnh nhé, không dùng API key.
    Dùng Grok CLI chính thức: github.com/xai-org/grok-build
    Chạy grok login --device-auth, gửi tôi link và mã xác thực để tôi đăng nhập.
    Sau đó thử tạo ảnh bằng /imagine.
    Nếu thiếu quyền hoặc gặp lỗi thì báo tôi, đừng tự chuyển sang API trả phí.
    \`\`\`
    
2.  **Bấm link bot gửi, nhập mã, đăng nhập tài khoản Grok**
    
    Bot xin phép chạy lệnh qua thẻ duyệt, bấm cho phép.
    
3.  **Thử tạo ảnh**
    
    "Tạo ảnh banner khai trương spa, tông xanh lá, có chữ Hoa Sen Spa".
    

_(Ảnh: Hướng dẫn tóm tắt kết nối Grok CLI: nhập lời nhắn, dùng Grok CLI chính thức, chạy grok login --device-auth, đăng nhập bằng link và mã, tạo ảnh bằng /imagine)_

5 bước nối Grok CLI.

### Zalo cá nhân

**Chưa phải tích hợp chính thức.** Cách này dùng thư viện cộng đồng \`zca-js\` (github.com/RFS-ADRENO/zca-js), không do Zalo cung cấp. Tài khoản Zalo có thể bị hạn chế hoặc khóa. Nên dùng một tài khoản Zalo phụ, không dùng tài khoản đang bán hàng chính. Không gửi cookie, mã OTP cho ai.

1.  **Nhắn bot**
    
    \`\`\`
    Kết nối Zalo cá nhân qua cầu nối zalo bridge zca (github.com/RFS-ADRENO/zca-js).
    \`\`\`
    
2.  **Quét mã QR bot gửi bằng ứng dụng Zalo trên điện thoại**

_(Ảnh: Hướng dẫn tóm tắt kết nối Zalo cá nhân: nhập lời nhắn, dùng zca-js, quét mã đăng nhập Zalo)_

3 bước, chỉ làm khi đã hiểu rủi ro.

### Ứng dụng không có trong danh sách: máy chủ MCP

Trong hộp Tích hợp bấm dấu **+**, chọn **Thêm máy chủ MCP**, nhập tên, địa chỉ HTTPS, cách xác thực, bấm **Xác minh và thêm**. Dành cho người rành kỹ thuật.

Không bao giờ dán mật khẩu, khóa API hay mã OTP vào khung chat. Dùng ô bảo mật hoặc thẻ bảo mật bot gửi. Xem, sửa, xóa trong Cài đặt → Kho bảo mật.

## 10\\. Máy bot và trình duyệt

Khi bot cần mở trình duyệt hoặc chạy lệnh lần đầu, VNBot có thể hỏi **Bot làm việc ở đâu?**

_(Ảnh: Hộp hỏi Bot làm việc ở đâu với Tiện lợi (Khuyên dùng), Bảo mật dữ liệu và VNBot Cloud)_

Chọn nơi bot làm việc khi VNBot hỏi: **Tiện lợi** (Khuyên dùng), **Bảo mật dữ liệu** hoặc **VNBot Cloud**.

-   **Tiện lợi.** Bot dùng tệp và ứng dụng trên máy của bạn với quyền bạn cấp. Chế độ này dùng được mà không cần Docker.
-   **Bảo mật dữ liệu.** Bot làm việc trong máy bot riêng. Cài Docker và chừa khoảng 3 GB ổ trống trước khi dùng.
-   **VNBot Cloud.** Bot làm việc trên máy bot đám mây và có thể tiếp tục khi máy của bạn tắt. Bot và cuộc trò chuyện trên máy của bạn ở lại máy đó.

**Đổi chế độ** · Cài đặt → Chung → Bot làm việc ở → Đổi → Xác nhận

_(Ảnh: Cài đặt → Chung hiển thị mục Bot làm việc ở: Tiện lợi và nút Đổi)_

Trong **Cài đặt → Chung**, bấm **Đổi** để chọn lại nơi bot làm việc.

Chủ máy có thể đổi chế độ. Tệp bot đã tạo vẫn ở chế độ cũ. Nếu cần tệp đó trong chế độ mới, lưu bản sao trước khi đổi.

### Cấp quyền điều khiển ứng dụng trên Mac

Mở **Cài đặt hệ thống → Quyền riêng tư & Bảo mật**. Cho phép VNBot trong cả **Trợ năng** và **Ghi màn hình**, sau đó thoát hẳn và mở lại VNBot.

### Mở trình duyệt hoặc tiếp quản khi bot cần bạn

Ưu tiên Chrome cho Chế độ Tiện lợi. Nếu VNBot báo thiếu trình duyệt, cài Chrome hoặc Edge rồi thử lại. Nếu bản Linux báo chưa hỗ trợ điều khiển ứng dụng trên màn hình, giao việc qua trình duyệt hoặc lệnh Terminal.

Khi VNBot yêu cầu đăng nhập hoặc xác minh trên một trang web, mở màn hình của bot, tiếp quản để tự thao tác, rồi trả quyền để bot tiếp tục.
`;
