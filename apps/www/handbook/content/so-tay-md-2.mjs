export default `
## 11\\. Việc tự chạy theo lịch (Quy trình)

**Quy trình** là một lời nhắn bot tự chạy theo lịch hoặc khi có thay đổi. Mỗi lần chạy, bot báo kết quả vào khung chat của nó.

### Cách nhanh nhất: nhắn bot

-   "Mỗi ngày làm việc lúc 8 giờ sáng, tóm tắt lịch hẹn và email chưa đọc."
-   "Thứ Hai hằng tuần, xem trang bảng giá của 3 đối thủ và báo chỗ thay đổi."
-   "20 phút nữa nhắc tôi gọi cho chị Hạnh."

### Tự tạo

_(Ảnh: Màn hình Quy trình: công tắc Đang hoạt động, nút Chạy ngay, ô Tên, ô Chỉ dẫn, menu Thêm điều kiện kích hoạt gồm Theo lịch, Tin nhắn Slack, Khi có thay đổi, Sự kiện Git, Webhook)_

Bảng của bot → **Quy trình mới** → **Thêm điều kiện kích hoạt**.

1.  **Bấm tên bot, chọn Quy trình mới**
2.  **Đặt Tên, viết Chỉ dẫn**
    
    Nói rõ lấy dữ liệu ở đâu, kết quả trình bày thế nào, việc gì không được làm.
    
3.  **Thêm điều kiện kích hoạt**
    
    **Theo lịch** (giờ, ngày, tuần...), **Khi có thay đổi** (kiểm tra ngắn nhất 5 phút một lần), **Webhook**, **Sự kiện Git**, **Tin nhắn Slack**.
    
4.  **Bấm Chạy ngay để thử, rồi Lưu**
    
    Xem kết quả trong **Lịch sử chạy**. Tắt **Đang hoạt động** để tạm dừng.
    

**Mỗi lần chạy đều tốn hạn mức.** Chạy mỗi 5 phút là 288 lần một ngày. Chọn tần suất thấp nhất đủ dùng. Lịch chạy theo múi giờ trong Cài đặt → Chung. Máy tắt hoặc ngủ thì lịch không chạy.

### Công thức mẫu

Spa, thẩm mỹ

#### Nhắc lịch hẹn ngày mai

**Cần nối**: Google Calendar. **Chạy**: mỗi ngày 20:00.

\`\`\`
Đọc lịch hẹn ngày mai trong Google Calendar "Lịch spa".
Với mỗi khách: soạn tin nhắc lịch ngắn có giờ, dịch vụ, tên kỹ thuật viên. Không quá 3 câu.
Gửi tôi danh sách tin đã soạn để tôi duyệt. Không tự gửi cho khách.
\`\`\`

Quán ăn

#### Báo cáo doanh thu đầu tuần

**Cần nối**: Google Sheet. **Chạy**: thứ Hai 8:00.

\`\`\`
Mở bảng "Doanh thu 2026". So tuần trước với tuần liền trước.
Viết 5 gạch đầu dòng: tổng, chênh lệch %, 3 món bán chạy, 3 món bán chậm, một đề xuất.
Số tiền ghi dạng đồng Việt Nam. Thiếu số liệu thì ghi rõ, không đoán.
\`\`\`

Marketing

#### Lịch bài đăng fanpage tuần

**Cần nối**: Facebook, Google Sheet. **Chạy**: thứ Sáu 15:00.

\`\`\`
Đọc sheet "Ý tưởng nội dung" tab Tuần tới.
Viết 5 bài đăng Facebook, mỗi bài dưới 120 chữ, giọng thân thiện, kèm gợi ý ảnh.
Gửi tôi bảng: ngày đăng, nội dung, ảnh. Chỉ đăng sau khi tôi duyệt từng bài.
\`\`\`

## 12\\. Trí nhớ và dạy kỹ năng

### Trí nhớ

-   **Trí nhớ dùng chung** (Cài đặt → Trí nhớ, tệp \`MEMORY.md\`): điều mọi bot trong không gian cần biết như tên công ty, giờ mở cửa, cách viết báo cáo.
-   **Trí nhớ của từng bot**: ghi chú bot tự viết khi làm việc.
-   Nói thẳng cũng được: "nhớ là hóa đơn nhà cung cấp lưu vào thư mục Kế toán/2026".

\`\`\`
Tên doanh nghiệp: Spa Hoa Sen, 12 Nguyễn Trãi, Q.1, TP.HCM.
Giờ mở cửa: 9:00 đến 21:00, nghỉ thứ Hai.
Xưng hô với khách: "chị/anh", ký tên "Hoa Sen Spa".
Không bao giờ hứa giảm giá khi chưa hỏi chủ.
\`\`\`

_(Ảnh: Cài đặt → Trí nhớ hiển thị mục Trí nhớ dùng chung (MEMORY.md) và Kết nối nhà cung cấp trí nhớ)_

**Cài đặt → Trí nhớ**: lưu thông tin dùng chung vào \`MEMORY.md\` để mọi bot trong không gian đều biết.

### Dạy kỹ năng: 3 cách

**Kỹ năng** là cách làm một việc viết thành các bước. Bot tự dùng khi gặp việc khớp, hoặc bạn gõ **/** ở đầu tin để gọi.

1.  **Làm cùng bot một lần, rồi nhắn "lưu cách làm này thành kỹ năng"**
    
    Cách dễ nhất. Bot tự viết các bước để lần sau nó và các bot khác làm lại đúng như vậy.
    
2.  **Tự viết: menu tài khoản → Kỹ năng → Kỹ năng mới**
    
    Gồm tên, một dòng mô tả "khi nào dùng", và các bước. Bấm **Lưu**.
    
    _(Ảnh: Hộp Kỹ năng: ô Kỹ năng mới đang viết kỹ năng nhắc lịch hẹn spa với tên, mô tả và 3 bước; bên dưới là mục Duyệt các kỹ năng làm sẵn)_
    
    Viết theo mẫu: \`name\`, \`description\` (khi nào dùng), rồi các bước. Mục **Duyệt** bên dưới có kỹ năng làm sẵn, bấm **Thêm**.
    
3.  **Dạy bằng cách làm mẫu (Dạy một việc)**
    
    Mở máy tính của bot, chọn **Dạy một việc**, mô tả kết quả, bấm **Bắt đầu ghi** rồi tự làm việc đó trên màn hình. Gõ mật khẩu bằng **Nhập liệu được bảo vệ**. Bấm **Dừng dạy bot**: bot gửi **Bản nháp kỹ năng** để bạn sửa và lưu, hoặc **Thêm vào quy trình**.
    

\`\`\`
---
name: nhac-lich-hen-spa
description: Soạn tin nhắc lịch hẹn ngày mai cho khách spa. Dùng khi chủ nhắn "nhắc lịch".
---
1. Đọc lịch ngày mai trong Google Calendar "Lịch spa".
2. Mỗi khách một tin, tối đa 3 câu: giờ, dịch vụ, kỹ thuật viên.
3. Gửi danh sách cho chủ duyệt. Không tự gửi cho khách.
\`\`\`

Kỹ năng thêm **Từ GitHub** chỉ là hướng dẫn, đoạn mã đi kèm không được chạy. Kỹ năng **VNBot** có sẵn giúp bot đọc hướng dẫn tại vnbot.run/help để trả lời bạn cách dùng VNBot.

## 13\\. Nhiều bot làm chung

1.  **Tạo nhóm**
    
    Dấu **+** → **Cuộc trò chuyện nhóm mới**, chọn từ 2 bot trở lên.
    
    _(Ảnh: Bảng Nhóm mới: đặt tên Đội chăm khách Spa, chọn Chăm khách Spa và Bot Lịch hẹn, rồi bấm Tạo nhóm)_
    
    Đặt tên nhóm, tích chọn từ 2 bot trở lên rồi bấm **Tạo nhóm**.
    
2.  **Gọi đúng bot**
    
    **@Tên** gọi một bot, **@everyone** gọi cả nhóm. Không nhắc tên thì bot đầu tiên trả lời.
    
    _(Ảnh: Khung chat nhóm khi gõ @ hiện danh sách gợi ý @Chăm khách Spa, @Bot Lịch hẹn và @Bot Báo cáo)_
    
    Gõ **@** trong khung chat để gọi đúng bot bạn muốn trả lời.
    

Mỗi bot giữ trí nhớ, Chỉ dẫn riêng. Bot tự nhắn hỏi bot khác dựa vào dòng **Cách bot khác nhìn thấy**, nên viết dòng đó rõ ràng.

| Doanh nghiệp | Đội bot gợi ý |
| --- | --- |
| Spa | Bot Lịch hẹn, Bot Chăm khách, Bot Báo cáo |
| Đội marketing | Bot Tìm tin, Bot Viết bài, Bot Đăng fanpage, Bot Tạo ảnh (Grok) |
| Nhà phân phối | Bot Đơn hàng, Bot Tồn kho, Bot Công nợ |

## 14\\. Giọng nói và Telegram

Mở Cài đặt → Giọng nói, chọn **Nhà cung cấp** rồi bấm **Kết nối**. Nếu đã nối **ChatGPT** (hoặc **xAI / SuperGrok**) ở phần Mô hình, bạn dùng được luôn **giọng nói miễn phí theo gói**, không cần khóa API riêng. Ngoài ra còn hỗ trợ ElevenLabs, OpenAI, Cartesia, Fish Audio, xAI, Self-hosted và giọng sẵn trên Mac.

_(Ảnh: Cài đặt Giọng nói, danh sách Nhà cung cấp: ElevenLabs, OpenAI, Cartesia, Fish Audio, xAI, Self-hosted)_

Danh sách nhà cung cấp giọng nói.

### Cách kết nối nhanh

Muốn dùng miễn phí theo gói **ChatGPT** hoặc **xAI (SuperGrok / X Premium)**, chỉ cần nối bộ não ở Cài đặt → Mô hình trước ([chương 5](https://vnbot.run/help/#mo-hinh)), rồi vào Cài đặt → Giọng nói chọn theo bảng dưới:

| Bạn đang có | Cách bật giọng nói |
| --- | --- |
| Đã nối ChatGPT | Dùng miễn phí luôn. Chọn giọng ChatGPT / OpenAI, để trống ô khóa rồi bấm Kết nối. |
| Đã nối xAI (SuperGrok / X Premium) | Dùng miễn phí theo gói. Chọn xAI, để trống ô khóa rồi bấm Kết nối. |
| Khóa API riêng (ElevenLabs, OpenAI, Cartesia, Fish Audio, Self-hosted) | Chọn nhà cung cấp, dán khóa rồi bấm Kết nối. Cartesia chỉ đọc thành tiếng, không chuyển giọng thành chữ. |

Cài xong: giữ nút micro trong ô nhắn để nói thay vì gõ, hoặc bấm nút **Gọi** ở đầu khung chat để trò chuyện với bot. Cho phép quyền micro khi máy hỏi và nghe thử một câu tiếng Việt có dấu trước khi chọn giọng.

### Telegram và ứng dụng chat

Mục Cài đặt → Nhắn tin hiện các kênh máy chủ đã bật. Chọn bot, chọn ứng dụng, gửi mã hiện trên màn hình cho bot trong 10 phút. Không thấy kênh nào nghĩa là máy bạn chưa bật, hỏi người quản trị.

## 15\\. Tính năng và cách mở

| Tính năng | Dùng khi nào | Mở ở đâu |
| --- | --- | --- |
| Bot | Mỗi việc một nhân viên AI có vai trò, trí nhớ riêng. | Dấu + → Bot mới |
| Kho bot | Muốn có ngay bot điểm tin sáng, sắp xếp hộp thư, theo dõi chủ đề. | Kho bot → Chọn mẫu → Tạo bot |
| Nhập bot có sẵn | Chuyển trợ lý cũ (ChatGPT, Claude, OpenClaw...) sang thành bot. | Hộp Bot mới, hoặc Cài đặt → Chung |
| Chỉ dẫn | Đặt vai trò, việc được làm, việc cấm. | Bấm tên bot → Cài đặt → Chỉ dẫn |
| Cuộc trò chuyện nhóm | Nhiều bot cùng làm một việc lớn. | Dấu + → Cuộc trò chuyện nhóm mới |
| Không gian | Tách việc theo khách hàng, chi nhánh, cá nhân. | Dấu + → Không gian riêng mới |
| Tích hợp (Composio) | Đọc, soạn, gửi trong Gmail, Drive, Sheet, Facebook, X, Notion... | Kết nối ứng dụng (góc dưới trái) |
| Máy chủ MCP | Nối công cụ không có trong danh mục. | Kết nối ứng dụng → dấu + |
| Quy trình | Việc tự chạy theo lịch, khi có thay đổi, webhook, sự kiện Git, tin Slack. | Bấm tên bot → Quy trình mới |
| Kỹ năng | Cách làm việc lặp lại, gọi bằng /. | Menu tài khoản → Kỹ năng |
| Dạy một việc | Làm mẫu trên màn hình để bot học thành kỹ năng. | Máy tính của bot → Dạy một việc |
| Trí nhớ | Thông tin cố định mọi bot cần biết. | Cài đặt → Trí nhớ |
| Máy bot | Mở web, xử lý tệp và chạy lệnh ở nơi bot được cấp quyền. | Cài đặt → Máy bot |
| Phê duyệt | Quyết định bot được tự làm đến đâu. | Cài đặt → Phê duyệt |
| Kho bảo mật | Cất khóa, mật khẩu web để bot dùng mà không thấy giá trị. | Cài đặt → Kho bảo mật |
| Mô hình dự phòng | Bot không đứng khi gói chính hết lượt. | Cài đặt → Mô hình |
| Giọng nói, cuộc gọi | Nói thay vì gõ, nghe bot đọc, gọi bot. | Cài đặt → Giọng nói; nút Gọi |
| Nhắn tin | Nhắn bot qua Telegram và kênh chat máy chủ đã bật. | Cài đặt → Nhắn tin |
| Hoạt động | Xem bot nào đang chạy, bot nào chờ bạn duyệt, tiếp quản. | Biểu tượng chuông đầu thanh bên |
| Tệp đã tạo | Tìm lại mọi tệp bot đã gửi. | Menu tài khoản → Tệp đã tạo |
| Mức sử dụng | Xem số lần chạy, token theo bot, theo mô hình. | Cài đặt → Mức sử dụng |
| Bảng việc | Bảng kanban giao việc cho đội bot. | Thanh bên → Bảng việc (Thử nghiệm) |
| Xuất, nhập dữ liệu | Sao lưu, chuyển sang máy khác. | Cài đặt → Chung → Dữ liệu |
| Giao diện, Kiểu bot | Sáng, tối; hình bot bộ VNBot hoặc Cổ điển. | Cài đặt → Chung |
| Điều khiển từ xa và lời mời | Mở VNBot từ nơi khác, mời người vào một Không gian. | Cài đặt → Điều khiển từ xa. Mời thành viên trong Space. |
| Xuất và nhập file bot | Chuyển lời dặn, kỹ năng và quy trình cho người khác. | Bảng bot → ⋯ → Xuất file bot. Người nhận mở Nhập file bot. |

### Bố cục Cài đặt theo nhóm

Mở **Cài đặt** từ menu tài khoản ở góc dưới trái. Mọi tùy chọn được gom thành 5 nhóm: **Tài khoản**, **Bot**, **Máy**, **Gói** và **Nâng cao**.

_(Ảnh: Màn hình Cài đặt VNBot chia 5 nhóm: Tài khoản, Bot, Máy, Gói và Nâng cao)_

Thanh bên **Cài đặt** gom mọi tùy chọn theo 5 nhóm giúp tìm nhanh từng mục.

### Mở Bảng việc

Chọn **Bảng việc** ở thanh bên. Ở chế độ Kanban, xem công việc theo từng cột trạng thái.

_(Ảnh: Bảng việc Kanban với các cột Cần làm, Đang thực hiện, Đang xét duyệt, Đã chặn, Xong, Không làm và các thẻ việc giao cho bot)_

Mở **Bảng việc** (chế độ Kanban) để theo dõi việc đang giao cho từng bot theo cột trạng thái.

## 16\\. Dùng bot hiệu quả trong công việc

### Giao việc rõ: công thức 4 ý

Mỗi lời nhắn quan trọng nên có: **việc gì**, **lấy dữ liệu ở đâu**, **kết quả trông thế nào**, **điều không được làm**.

\`\`\`
Đọc 20 bình luận mới nhất trên fanpage Spa Hoa Sen (việc, nguồn).
Chia 3 nhóm: hỏi giá, đặt lịch, phàn nàn. Mỗi nhóm soạn sẵn câu trả lời (kết quả).
Không tự trả lời công khai, gửi tôi duyệt trước (điều cấm).
\`\`\`

### Lộ trình tuần đầu

| Ngày | Việc |
| --- | --- |
| 1 | Cài, nối bộ não, nối khóa Composio, nối Gmail hoặc Drive. |
| 2 | Tạo bot đầu tiên cho một việc cụ thể, viết Chỉ dẫn 5 phần, ghi Trí nhớ dùng chung. |
| 3 | Làm một việc nhiều bước cùng bot, rồi "lưu thành kỹ năng". |
| 4 | Tạo một Quy trình theo lịch, bấm Chạy ngay xem kết quả rồi mới bật. |
| 5 | Thêm bot thứ hai, lập nhóm, thử gọi @tên. |
| 6–7 | Xem Mức sử dụng, tắt quy trình không ai đọc, thêm mô hình dự phòng. |

### Để bot làm đúng

-   **Mỗi bot một việc.** Bot ôm nhiều việc thì Chỉ dẫn dài, dễ nhầm.
-   **Đưa ví dụ đầu ra.** Dán một báo cáo, một bài đăng mẫu bạn thích, bot làm theo đúng định dạng.
-   **Việc làm lần thứ hai thì lưu thành kỹ năng.**
-   **Thông tin cố định để vào Trí nhớ**, đừng nhắc lại trong từng tin.
-   **Kiểm tra số liệu quan trọng.** Giá, công nợ, hợp đồng luôn cần người xem lại.

### Để tiết kiệm

-   Dùng mô hình rẻ cho quy trình kiểm tra định kỳ (phần Nâng cao của quy trình).
-   Giảm tần suất: mỗi giờ thay vì mỗi 5 phút nếu không gấp.
-   Thêm mô hình dự phòng để bot không đứng khi gói chính hết lượt.

## 17\\. Không gian, lời mời, kết nối từ xa

### Không gian

Tách bot và dữ liệu theo nhóm việc, ví dụ "Cửa hàng" và "Cá nhân". Dấu **+** → **Không gian riêng mới**. Xóa không gian sẽ xóa bot trong đó và không hoàn tác được.

### Mời người vào một Space

Mở Space cần chia sẻ. Nếu có quyền mời, chọn **Mời** và gửi liên kết riêng cho người nhận. Người nhận mở liên kết và đăng nhập bằng email của mình.

_(Ảnh: Cài đặt Không gian Spa Hoa Sen với nút Mời mở ra hai lựa chọn Mời qua email và Sao chép link mời)_

Trong cài đặt Không gian, bấm **Mời** để chọn **Mời qua email** hoặc **Sao chép link mời** gửi riêng cho người nhận.

### Đổi máy kết nối

Dùng mục này khi quản trị viên đã gửi địa chỉ HTTPS của máy chủ VNBot. Nếu muốn mở VNBot trên máy của bạn hoặc Máy Team từ thiết bị khác qua **Cổng điều khiển từ xa**, xem [hướng dẫn Cổng điều khiển từ xa bên dưới](https://vnbot.run/help/#cong-dieu-khien-tu-xa).

Nếu dùng máy chủ công ty, hãy chọn máy chủ trước khi nhập email và mã đăng nhập.

Trên Windows, mở VNBot và nhấn \`Ctrl+Shift+K\` để mở **Thiết lập VNBot**.

1. Nếu thấy lựa chọn **Máy chủ có sẵn**, bấm vào đó.
2. Dán địa chỉ HTTPS quản trị viên gửi vào ô **Địa chỉ máy chủ**, ví dụ \`https://vnbot.example.com\`. Để nguyên mục **Tiêu đề** trừ khi quản trị viên yêu cầu điền và cung cấp tên cùng giá trị.
3. Bấm **Kiểm tra kết nối**.
4. Bấm **Tiếp tục**, rồi đăng nhập vào máy chủ đã chọn.

![Bước 1: lựa chọn Máy chủ có sẵn được khoanh vàng.](https://vnbot.run/help/vnbot-playbook-doi-may-chu-0.6.1-chon-may-chu-anh-moi.webp)

Bước 1 · Chọn Máy chủ có sẵn.

![Bước 2: ô Địa chỉ máy chủ. Bước 3: nút Kiểm tra kết nối. Bước 4: nút Tiếp tục.](https://vnbot.run/help/vnbot-playbook-doi-may-chu-0.6.1-nhap-dia-chi-anh-moi.webp)

Bước 2–4 · Nhập địa chỉ, kiểm tra kết nối rồi bấm Tiếp tục.

Ảnh chụp VNBot 0.6.1 trên Windows. [Mở ảnh ghép cỡ lớn](https://vnbot.run/help/vnbot-playbook-doi-may-chu-0.6.1-anh-moi.webp).

Nếu không thấy lựa chọn **Máy chủ có sẵn** hoặc không kết nối được, kiểm tra lại địa chỉ và hỏi quản trị viên xem có cần dùng mạng công ty hay không. Dữ liệu hiện có vẫn ở nơi lưu ban đầu khi bạn đổi máy chủ.

### Mở đúng VNBot từ xa

1.  Trên máy giữ dữ liệu, mở **Cài đặt → Điều khiển từ xa** nếu mục này có trong tài khoản của chủ máy.
2.  Bật điều khiển từ xa. Giữ máy giữ dữ liệu bật và có mạng.
3.  Trên thiết bị khác, mở [Cổng điều khiển từ xa](https://app.vnbot.run) và chọn đúng nơi muốn vào nếu có nhiều lựa chọn.

Cổng điều khiển từ xa mở VNBot đang chạy trên máy của bạn hoặc máy Team. Nếu muốn bot chạy khi máy của bạn tắt, mở đúng không gian làm việc trên VNBot Cloud nếu tài khoản của bạn có quyền truy cập.

Nếu đã nhận lời mời mà chưa thấy **Space**, mở menu tài khoản, kiểm tra đúng email và chọn đúng **Tổ chức** nếu bạn tham gia nhiều nơi.

_(Ảnh: Cổng điều khiển từ xa hiển thị máy Ngoại tuyến và máy Sẵn sàng kèm nút Mở)_

Kiểm tra trạng thái máy (**Sẵn sàng** hay **Ngoại tuyến**) trước khi bấm **Mở** đúng máy.

## 18\\. Cập nhật, sao lưu, gỡ cài đặt

-   **Cập nhật Windows, Mac**: VNBot tự kiểm tra. Có bản mới thì bấm **Cài bản cập nhật** hoặc **Khởi động lại để cập nhật**. Kiểm tra tay: menu ứng dụng → **Kiểm tra cập nhật…**, hoặc Cài đặt → Cập nhật.
-   **Cập nhật Linux.** Mở [trang chủ VNBot](https://vnbot.run/) và tải bộ cài mới nhất theo cách bạn đã cài VNBot.
-   **Sao lưu**: dữ liệu chỉ nằm trên máy bạn. Trước khi đổi máy hoặc cài lại, Cài đặt → Chung, nhóm Dữ liệu, bấm **Xuất dữ liệu**. Máy mới dùng **Nhập dữ liệu**.

_(Ảnh: Cài đặt → Chung → Dữ liệu với nút Xuất và Nhập để sao lưu dữ liệu VNBot)_

Cuộn xuống mục **Dữ liệu** trong **Cài đặt → Chung** để bấm **Xuất** sao lưu trước khi đổi máy hoặc cài lại.

| Máy | Cách gỡ |
| --- | --- |
| Windows | Cài đặt (Settings) → Ứng dụng → Ứng dụng đã cài → VNBot → Gỡ cài đặt. |
| macOS | Thoát VNBot, mở Applications, kéo VNBot vào Thùng rác. |
| Linux | sudo apt remove vnbot. Bản AppImage: xóa tệp .AppImage. |

Gỡ ứng dụng không phải cách sửa lỗi. Không xóa dữ liệu khi chưa xuất sao lưu.

## 19\\. Xử lý sự cố

### Khi tải và cài

**Trình duyệt chặn tệp tải về**

Tải lại từ [trang chủ VNBot](https://vnbot.run/) và kiểm tra tệp theo [hướng dẫn kiểm tra bộ cài](https://vnbot.run/help/#kiem-tra-tep). Nếu trình duyệt vẫn chặn, hỏi người quản trị máy hoặc bộ phận hỗ trợ.

**Windows: "Windows đã bảo vệ PC của bạn"**

Kiểm tra nguồn và [tính toàn vẹn của bộ cài](https://vnbot.run/help/#kiem-tra-tep). Nếu là máy cơ quan, nhờ quản trị viên kiểm tra quyền cài đặt.

**Mac: "VNBot" Not Opened, hoặc "VNBot is damaged"**

Xác nhận tệp tải từ trang chủ VNBot. Nếu macOS chặn mở, đọc lý do trong **Cài đặt hệ thống → Quyền riêng tư & Bảo mật**. Nếu macOS báo tệp bị hỏng, tải lại từ trang chủ.

_(Ảnh: Hộp cảnh báo macOS VNBot Not Opened với nút Done)_

Bấm **Done** (không bấm Move to Trash).

_(Ảnh: Cài đặt hệ thống macOS mục Privacy & Security có nút Open Anyway cho VNBot)_

Mở **Cài đặt hệ thống → Quyền riêng tư & Bảo mật**, cuộn xuống mục Bảo mật rồi bấm **Open Anyway**.

**Linux: AppImage không mở, hoặc lệnh cài báo "amd64 only"**

Kiểm tra đã tải đúng tệp Linux cho máy. Với AppImage, cho phép chạy tệp trong **Thuộc tính**. Nếu hệ điều hành báo thiếu FUSE, xem hướng dẫn FUSE của bản Linux đang dùng hoặc chọn tệp \`.deb\` trên [trang chủ VNBot](https://vnbot.run/) khi máy hỗ trợ.

### Khi đăng nhập, nối mô hình

**Không nhận được mã 6 số, hoặc nhập mã xong vẫn không vào được**

Kiểm tra lại địa chỉ email đã nhập và xem thư mục Spam hoặc Quảng cáo. Mã dùng trong 10 phút; nếu hết hạn, bấm gửi lại mã mới. Vẫn không vào được, nhắn hỗ trợ trong nhóm Zalo [Cộng đồng VNBot](https://zalo.me/g/qd14ki3pghxb5u3enjxh).

**ChatGPT báo "Bật tính năng đăng nhập bằng mã thiết bị..."**

chatgpt.com → Cài đặt → Bảo mật và đăng nhập, bật **Bật đăng nhập bằng mã thiết bị cho Codex...**. Trong VNBot bấm Hủy rồi đăng nhập lại ([xem ảnh](https://vnbot.run/help/#chatgpt)).

**Bot báo hết hạn mức hoặc lỗi mô hình**

Gói đã hết lượt trong khung giờ. Chờ gói hồi lại, hoặc thêm mô hình dự phòng. Hết thời gian chờ không nhất thiết là khóa sai: kiểm tra mạng trước.

### Khi nối ứng dụng

**Dán khóa Composio bị báo lỗi "For You consumer key (ck_…)"**

Dán khóa Composio bị báo lỗi "For You consumer key (ck\\_…)"

Bạn lấy nhầm khóa ở khu vực FOR YOU. Trên Composio bấm **Switch** sang **Platform**, vào **API Keys**, tạo khóa mới bắt đầu bằng \`ak_\` ([xem ảnh](https://vnbot.run/help/#composio)).

**Dán khóa Composio có chữ COMPOSIO_API_KEY= hoặc dấu ngoặc kép**

Dán khóa Composio có chữ COMPOSIO\\_API\\_KEY= hoặc dấu ngoặc kép

Không sao, VNBot tự bỏ phần thừa. Nếu vẫn lỗi, chỉ dán phần bắt đầu bằng \`ak_\`.

**Kết nối ứng dụng báo chưa có khóa Composio**

Người cài VNBot làm [chương 8](https://vnbot.run/help/#composio). Đổi khóa xong, chờ danh sách tải lại.

**Gmail, Drive, Facebook báo hết hạn đăng nhập**

Mở Kết nối ứng dụng, chọn ứng dụng đó, kết nối lại và đăng nhập lại.

**X (Twitter) không kết nối được**

Kiểm tra lại các mã của app X ở bước 3 đã dán đúng ô trong Auth Config, app đã nối với project, và đã tích "I trust this app" trước khi bấm Authorize. Kiểm tra tài khoản X Developer còn tín dụng (Pay Per Use).

**Bot không mở được trang web hoặc không chạy được Grok CLI**

Mở **Cài đặt → Máy bot** và kiểm tra quyền dùng máy. Nếu dùng Chế độ Tiện lợi, cài Chrome hoặc Edge nếu ứng dụng báo thiếu trình duyệt. Kiểm tra công cụ đã được cài ở nơi bot đang làm việc.

### Khi dùng

**Việc tự chạy không chạy đúng giờ, hoặc chạy mà không làm**

Kiểm tra múi giờ trong Cài đặt → Chung, công tắc Đang hoạt động, máy đang bật. Hành động có thể đang chờ thẻ duyệt hoặc bị Chặn trong Cài đặt → Phê duyệt: mở khung chat của bot để xem.

**Ở Giọng nói không thấy tùy chọn dùng gói đang trả**

Bạn cần nối **ChatGPT** hoặc **xAI (SuperGrok / X Premium)** trước ở Cài đặt → Mô hình, rồi mới vào Cài đặt → Giọng nói, để trống ô khóa và bấm **Kết nối** ([xem bảng](https://vnbot.run/help/#giong-dung-goi)).

### Hỏi trợ giúp đúng cách

\`\`\`
Máy: Windows / Mac / Linux, phiên bản VNBot đang dùng: …
Đang làm gì thì lỗi: ...
Nội dung lỗi: ...
Ảnh chụp màn hình (đã che email, khóa, mật khẩu)
\`\`\`

Không gửi mật khẩu, khóa API, mã đăng nhập cho bất kỳ ai, kể cả người tự nhận là hỗ trợ.

### Cài đặt và máy bot

**Bộ cài không mở được hoặc mã SHA-256 không khớp**

Kiểm tra hệ điều hành và đối chiếu mã SHA-256 của đúng tệp, đúng phiên bản từ trang tải chính thức. Nếu mã khác, tải lại tệp từ trang tải VNBot. Nếu đây là máy cơ quan, nhờ quản trị viên kiểm tra quyền cài đặt.

**Máy bot chưa sẵn sàng**

Nếu đang dùng **Bảo mật dữ liệu**, kiểm tra Docker đã cài, đã chạy và tài khoản có quyền dùng. Chừa khoảng 3 GB ổ trống. Khi đã xử lý nguyên nhân hiển thị trên màn hình, bấm **Khởi động lại và thử lại** nếu thấy nút.

Trên Windows hoặc Mac, mở Docker Desktop. Trên Ubuntu hoặc Debian, làm theo hướng dẫn cài Docker ngay trong hộp thoại. Nếu máy do cơ quan quản lý, nhờ quản trị viên cấp quyền đúng chính sách.

**Bot không điều khiển được máy**

Trong ứng dụng cài trên máy, mở **Cài đặt → Máy bot** và kiểm tra quyền dùng máy. Nếu ứng dụng báo chưa tải được thành phần điều khiển, kiểm tra mạng rồi thử lại. Trên Mac, kiểm tra [Trợ năng và Ghi màn hình](https://vnbot.run/help/#may-tinh).

Trên máy Team, nếu VNBot yêu cầu chủ máy bật **Bảo mật dữ liệu**, gửi thông báo đã che thông tin riêng cho chủ máy để họ thao tác.

**Không thấy tệp sau khi đổi chế độ**

Kiểm tra **Bot làm việc ở** trong **Cài đặt → Chung**. Tệp cũ ở lại nơi bot đã tạo chúng. Mở lại chế độ cũ để lưu bản sao nếu bạn có quyền.

### Dùng thử và lưu trữ

**Máy bot dùng thử chạy chậm hoặc dừng**

Giảm số tab trình duyệt, tách việc thành phần nhỏ rồi chạy từng phần. Nếu VNBot báo hết hạn mức hoặc hết thời gian dùng thử, kiểm tra thông báo trong ứng dụng hoặc hỏi người quản lý tài khoản.

**Khi máy bot dùng thử hết giờ:** Kiểm tra hạn mức đang hiển thị trong VNBot. Nếu đang làm dở, ghi lại bước cần tiếp tục.

**Không nhận được mã xác minh dùng thử qua Zalo**

Kiểm tra số đã nhập và hộp thư Zalo của số đó. Nếu màn hình hiện đếm ngược, chờ hết rồi gửi lại một lần. Mã xác minh chỉ dùng tại màn hình xác minh của VNBot.

**Lưu trữ sắp đầy hoặc chưa sao lưu được**

Lưu bản sao của các tệp cần giữ. Mở **Cài đặt → Máy bot** để đọc cảnh báo và xem phần nào cần giải phóng. Chỉ xóa tệp bạn xác nhận có thể bỏ.

### Mô hình và giọng nói

**Bot gặp lỗi về ảnh hoặc chat quá dài**

Để đọc ảnh, chọn mô hình hỗ trợ ảnh. Để tạo ảnh, kiểm tra [nguồn tạo ảnh](https://vnbot.run/help/#mo-hinh). Nếu cuộc trò chuyện đã quá dài, mở chat mới và gửi lại phần thông tin cần dùng.

**Giọng nói báo kết nối bị từ chối hoặc hết hạn mức**

Mở **Cài đặt → Giọng nói** và kiểm tra kết nối đang chọn. Xác nhận khóa còn hiệu lực và tài khoản nhà cung cấp còn hạn mức hoặc quyền sử dụng.

### Chia sẻ và truy cập

**Không nhập được file bot hoặc không mở được liên kết chia sẻ**

Chọn đúng tệp \`vnbot.bot.json\` từ người gửi. Nếu VNBot báo phiên bản file chưa hỗ trợ, kiểm tra cập nhật ứng dụng. Nếu mở link, kiểm tra email bạn đang dùng rồi nhờ người gửi xác nhận liên kết còn hiệu lực.

**Máy ngoại tuyến hoặc không thấy Space sau khi được mời**

Nhờ chủ máy kiểm tra máy giữ dữ liệu đang bật, có mạng và đã bật điều khiển từ xa. Dùng email nhận lời mời, rồi chọn đúng Tổ chức nếu có nhiều lựa chọn. Mở lại lời mời từ người gửi nếu vẫn chưa thấy Space.

### Liên hệ hỗ trợ

**Cần gửi thông tin cho hỗ trợ**

Gửi tên hệ điều hành, phiên bản VNBot, thao tác ngay trước lỗi và nội dung lỗi. Cắt ảnh quanh phần bị lỗi. Che bằng khối màu đặc hoặc cắt bỏ email, tên người dùng, tên máy, IP, đường dẫn cá nhân, khóa API, mật khẩu, mã đăng nhập, liên kết mời và mã QR trước khi gửi.

## 20\\. Câu hỏi thường gặp

**Có cần cài Docker không?**

Chế độ **Tiện lợi** dùng được khi chưa cài Docker. Chế độ **Bảo mật dữ liệu** cần Docker và khoảng 3 GB ổ trống. [Xem cách chọn nơi bot làm việc.](https://vnbot.run/help/#may-tinh)

**Nên dùng trình duyệt nào?**

Google Chrome, cả để tải VNBot lẫn để bot làm việc. Edge, Brave, Chromium cũng được cho bot. Safari, Firefox bot không dùng được.

**Tôi đang trả ChatGPT Plus, dùng được không?**

Được cả bộ não, tạo ảnh lẫn giọng nói. Nối **Gói đăng ký ChatGPT** ở Cài đặt → Mô hình ([xem ảnh](https://vnbot.run/help/#chatgpt)), sau đó bật giọng ChatGPT miễn phí ở Cài đặt → Giọng nói ([xem cách bật](https://vnbot.run/help/#giong-dung-goi)).

**VNBot khác ChatGPT ở đâu?**

ChatGPT là bộ não. VNBot là nơi bộ não làm việc như nhân viên: nhiều bot, trí nhớ lâu dài, chạy theo lịch, dùng trình duyệt trên máy bạn, nối Gmail, Facebook, và hỏi bạn trước khi làm việc quan trọng ([bảng so sánh](https://vnbot.run/help/#khac-biet)).

**Dữ liệu của tôi nằm ở đâu?**

Với app cài trên máy, dữ liệu ở nơi VNBot đang chạy. Dùng cùng email trên hai máy không tự đồng bộ bot, chat và tệp. VNBot gửi dữ liệu cần xử lý tới mô hình hoặc ứng dụng bạn đã kết nối.

**Tắt máy thì bot có chạy không?**

Nếu bot làm việc trên máy của bạn, máy cần bật và có mạng. Bot dùng máy bot đám mây có thể tiếp tục làm việc khi máy của bạn tắt.

**Nhắn bot qua Zalo được không?**

Chưa có tích hợp chính thức. Có cách thử nghiệm qua cầu nối cộng đồng, có rủi ro khóa tài khoản ([xem](https://vnbot.run/help/#zalo)).

**Có cần biết lập trình không?**

Không, cho hầu hết việc trong sổ tay. X Developer, máy chủ MCP cần cẩn thận hơn, làm đúng từng bước có ảnh.

## 21\\. Phím tắt và từ điển nhanh

Windows và Linux dùng Ctrl, Mac dùng Cmd.

| Phím | Tác dụng |
| --- | --- |
| Ctrl+, | Mở Cài đặt |
| Ctrl+K | Tìm và nhảy tới bot |
| Ctrl+Shift+K | Đổi máy kết nối |
| Esc trong ô nhắn | Dừng câu trả lời của bot |

Mô hình AI (bộ não)

ChatGPT, Claude, Gemini, Grok... thứ giúp bot hiểu và trả lời.

Khóa API

Chuỗi bí mật nhà cung cấp cấp cho bạn, như chìa khóa. Chỉ dán vào ô bảo mật.

Composio

Dịch vụ cung cấp danh mục ứng dụng cho VNBot. Cần khóa dự án bắt đầu bằng \`ak_\`.

Auth Config

Cấu hình đăng nhập của một ứng dụng trong Composio, cần khi dùng app riêng như X.

Mã thiết bị

Mã 9 ký tự VNBot hiện ra để bạn đăng nhập ChatGPT trên trình duyệt.

CLI

Công cụ chạy bằng dòng lệnh, ví dụ Grok CLI. Bot chạy giúp bạn trên máy.

MCP

Chuẩn chung để nối AI với phần mềm khác qua một địa chỉ web.

OAuth

Kiểu đăng nhập "cấp quyền" trên trang của Google, Facebook, X. VNBot không thấy mật khẩu.

SHA-256

Mã kiểm tra tệp tải về có đúng tệp gốc không.

Thẻ duyệt

Ô bot đăng trong chat để xin phép trước khi làm.
`;
