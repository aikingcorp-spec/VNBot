# Có gì mới trong VNBot

Các thay đổi người dùng thấy được, theo từng bản phát hành. Bộ cài và mã SHA-256 nằm ở
[trang phát hành](https://github.com/aikingcorp-spec/VNBot/releases); bản tóm tắt dễ đọc có tại
[vnbot.run/co-gi-moi](https://vnbot.run/co-gi-moi/).

## [Unreleased]

## [0.7.2] - 2026-12-27

### Bảo mật

- Người nhắn trong kênh chung (Slack, nhóm chat) mà không phải chủ bot chỉ dùng được một nhóm công cụ an toàn; không chạm tới máy tính, ứng dụng đã kết nối hay trang riêng của chủ bot.
- Chat Telegram Business chỉ người nhận được thấy, và không chạy trên máy dùng chung với thành viên khác.
- Đăng nhập, đăng ký, đặt lại mật khẩu và mã gửi qua email bị giới hạn số lần theo từng địa chỉ email.
- Nội dung trò chuyện riêng không thể được bot gửi sang bot hoặc chat dùng chung khác.
- Khi chủ bot đổi người, danh sách người nhận email đã duyệt của chủ cũ bị xóa.

### Mới

- **Phê duyệt gọn hơn:** ba chế độ Hỏi, Tự động, Không hỏi, cùng quy tắc Chặn, Hỏi, Luôn cho phép. Thanh toán vẫn luôn hỏi ở Hỏi và Tự động.
- **Bảng công việc chuyển sang Bộ sưu tập:** thẻ việc, bình luận và trạng thái đã lưu trữ được chép sang tự động; bảng riêng vẫn riêng.
- **Quy trình theo sự kiện ứng dụng:** chạy quy trình khi có thư Gmail mới, mã đẩy lên GitHub và sự kiện của các ứng dụng đã kết nối.
- **Xóa sạch máy của bot** trong menu máy tính, giữ nguyên bot và các cuộc trò chuyện.
- **Hiện trò chuyện** bên cạnh màn hình máy của bot khi mở toàn màn hình.
- Giữ máy của bot thức trong 1, 4, 8 hoặc 24 giờ khi đang làm việc cùng.
- Dòng trạng thái khi bot làm việc hiện bằng tiếng Việt cho mọi công cụ.
- Bot làm tiếp đúng bước bị ngắt, không chạy lại công cụ đã xong.
- Trên điện thoại: xem tệp CSV, TSV dạng bảng; ghi âm cuộc họp trực tiếp.

### Thay đổi

- Thanh ứng dụng bên trái chỉ hiện khi không gian đã có Bộ sưu tập.
- Bot hỏi lại theo cách rõ hơn khi muốn chạy lệnh hoặc dùng ứng dụng trên máy của bạn.
- Sao lưu máy của bot nhanh hơn và báo rõ cần dọn bao nhiêu khi đầy.
- Thoát hoặc cập nhật ứng dụng máy tính chỉ xong khi mọi phần chạy ngầm đã dừng.

## [0.7.1] - 2026-12-24

### Bảo mật

- VNBot không gửi khóa giọng nói sang địa chỉ khác khi máy chủ chuyển hướng, và chỉ nhận địa chỉ WhatsApp dùng HTTPS.
- Bước tìm địa chỉ đăng nhập không đi theo chuyển hướng sang máy chủ khác.
- Cập nhật các thư viện có lỗ hổng đã công bố.

### Mới

- **Hội thoại phụ:** gõ `/btw` để hỏi riêng bot một câu mà không làm gián đoạn cuộc trò chuyện chính. Chỉ người hỏi xem được.
- **Tiếp tục câu trả lời dở:** khi model hết hạn mức và có báo giờ dùng lại, bot tự làm tiếp đúng lúc đó. Trong trò chuyện riêng, bạn có thể đổi model để làm tiếp ngay.
- **Điều khiển trực tiếp (Live) trên Windows và Mac:** mở từ menu VNBot hoặc bằng phím tắt. Có thể cho phép điều khiển rảnh tay; gửi tin, mua hàng, xóa và nhập mật khẩu vẫn được bảo vệ.
- Nhắn thẳng cho trợ lý phụ đang làm việc để chỉnh yêu cầu giữa chừng.
- Bot nghe và xem được tệp âm thanh, video trong trò chuyện riêng nếu model hỗ trợ.
- Chia sẻ một câu trả lời hoặc biểu đồ thành trang riêng, không cần mở cả cuộc trò chuyện cho người khác.
- Ghim trang trong cuộc trò chuyện, trên thanh bên hoặc cả hai. Trích dẫn nhiều đoạn của một trang trong cùng một tin nhắn.
- Nhắc tên người hoặc bot bằng @ trong nhóm.
- Chạy quy trình ngay từ danh sách và nhận câu trả lời trong ứng dụng nhắn tin đã liên kết.
- Bot gửi được email có bảng và tiêu đề, gửi tệp vào luồng Slack và chạy được kỹ năng có kèm tập lệnh.
- Thẻ so sánh khách sạn trong cuộc trò chuyện. Bot vẫn hỏi trước khi đặt hoặc thanh toán.
- Chọn và xóa nhiều **Tệp đã tạo** cùng lúc.
- Chọn Space nào được dùng máy chủ MCP chung của tổ chức.
- Thêm Claude Opus 5.6, Claude Sonnet 5.6, Mistral 5 Nano và Mistral 5 Flash. Người quản trị có thể đặt máy chủ model riêng làm mặc định.
- Ba linh vật mới: Sương, Lồng đèn và Tre.

### Thay đổi

- Liên kết trong cuộc trò chuyện mở thẳng, không hỏi trước. Muốn được hỏi thì tắt **Mở liên kết mà không hỏi** trong Cài đặt. Liên kết có chữ ghi một nơi nhưng dẫn đến nơi khác vẫn được hỏi.
- Quy trình mới tự gửi thêm câu trả lời tới ứng dụng nhắn tin đã liên kết. Quy trình cũ giữ nguyên; có thể tắt trong phần Nâng cao.
- Trên điện thoại, Cài đặt mở toàn màn hình theo danh sách, và nút của tin nhắn chỉ hiện khi chạm vào tin đó.
- Bảng trong cuộc trò chuyện thoáng hơn và hiện đủ mọi dòng.
- Bot báo giờ địa phương trong lịch, lời nhắc và quy trình.
- Tạm tắt rồi bật lại quyền dùng máy tính không còn phải duyệt lại từng ứng dụng.

### Đã sửa

- Máy tắt ngang lúc VNBot đang cập nhật dữ liệu thì lần mở sau VNBot tự khôi phục và cập nhật lại.
- Nội dung đang nhập không còn bị mất khi chuyển trang hoặc khi hai lần lưu trùng nhau.
- Tin nhắn vẫn hiện khi mất mạng rồi kết nối lại, và bot không trả lời lặp một tin.
- Sửa một tin nhắn Slack để nhắc thêm tên bot thì bot nhận được tin đó.
- Tên bot có màu nhạt giờ đọc rõ trên nền sáng.
- Video được tạo đúng độ dài yêu cầu; nếu model không hỗ trợ, VNBot báo trước khi tính tiền.
- Tên, emoji và chữ có dấu không còn bị cắt đôi khi rút gọn.
- Liên kết tải VNBot và kho plugin trong email mở đúng trang.
- Người dùng máy chủ của người khác thấy nút **Bot mới** thay vì màn hình trống.

### Khi nâng cấp

- Lần mở đầu tiên lâu hơn bình thường vì VNBot cập nhật dữ liệu. Trên VNBot Desktop, VNBot tạm giữ một bản sao dữ liệu trong lúc cập nhật nên cần đủ ổ đĩa trống; nếu thiếu, VNBot dừng lại và báo bạn giải phóng ổ đĩa.
- Slack đã kết nối từ trước có thể cần cấp thêm quyền tải tệp lên thì bot mới gửi tệp được.
- Bản sao lưu tài khoản không gồm hội thoại phụ.
- Tự cài máy chủ, cả nâng cấp lẫn cài mới: sau khi bản cũ đã dừng hẳn, chạy `content-encryption migrate` một lần. Chưa chạy thì tin nhắn qua ứng dụng nhắn tin và Slack vẫn lưu ở dạng đọc được. Sao lưu dữ liệu và `ENCRYPTION_KEY` trước. Xem [cách chạy](https://github.com/aikingcorp-spec/VNBot/blob/main/docs/self-host-storage.md#encrypt-messaging-text).
- Tự cài máy chủ: có thể đặt `EMAIL_FALLBACK_RESEND_API_KEY` và `EMAIL_FALLBACK_SMTP_URL` để gửi mail qua đường dự phòng. Để trống thì mail gửi như trước.
- Tự cài máy chủ: tài khoản tạo từ liên kết thiết lập đầu tiên có ngay quyền quản trị.

## [0.7.0] - 2026-12-19

- Tìm và cài plugin trong danh mục chung, nhập plugin từ GitHub.
- Cài và đăng nhập Antigravity ngay trong VNBot trên Windows, macOS và Linux, không cần mở Terminal. Máy đã có sẵn Antigravity thì VNBot dùng luôn bản đó.
- Chia sẻ trang cho Space khác trong cùng tổ chức với quyền Xem hoặc Tương tác. Chủ trang có thể thu hồi quyền.
- Tạo và thu hồi khóa API theo bot hoặc Space trong Cài đặt.
- Bot đính kèm thành phẩm đến 50 MiB theo cấu hình mặc định. Video lớn hơn 10 MiB chỉ tải khi bấm phát.
- Xem lại thông tin chẩn đoán khi gặp lỗi trong cuộc trò chuyện.
- Thử mở lại trình duyệt hoặc sao chép liên kết nếu đăng nhập qua trình duyệt bị gián đoạn.
- Chỉ và hỏi hiển thị lý do khi chưa thể gọi Live.

## [0.6.1]

- 22 mẫu bot tiếng Việt trong Kho bot miễn phí trên VNBot Desktop.
- Bộ cài cho Windows (.exe, .msi), macOS Universal (.dmg) và Linux (.AppImage, .deb).

[Unreleased]: https://github.com/aikingcorp-spec/VNBot/compare/v0.7.2...main
[0.7.2]: https://github.com/aikingcorp-spec/VNBot/releases/tag/v0.7.2
[0.7.1]: https://github.com/aikingcorp-spec/VNBot/releases/tag/v0.7.1
[0.7.0]: https://github.com/aikingcorp-spec/VNBot/releases/tag/v0.7.0
