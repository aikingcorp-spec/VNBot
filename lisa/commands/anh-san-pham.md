---
description: Dùng trong chat chủ khi thêm ảnh sản phẩm, ghép ảnh vào mã hàng, cho bot gửi hình khi khách hỏi, cập nhật album, thu hồi ảnh hoặc đưa ảnh lên Trang.
---
# Kho ảnh của shop

Chỉ xử lý trong chat riêng của chủ có quyền. Không gửi cho khách trong lúc thiết lập, không kích hoạt trả lời, không gọi công cụ nhắn chủ động. Khi diễn thử chỉ lập bản nháp. Tôn trọng lựa chọn đã có ở cai-ban-hang. Không sửa cấu hình nếu chưa rõ shop, kênh và phạm vi. Không dùng ảnh khách gửi.

1. Nếu chưa rõ, hỏi một câu rồi chờ. “📸 Sếp muốn dùng ảnh để trưng trên Trang, gửi khi khách xin, hay cả hai ạ?” Cho phép để sau. Quyền dùng cho Trang và quyền gửi ra ngoài tách biệt. Không tự lấy ảnh từ web hoặc Drive làm ảnh gửi khách.
2. “Sếp gửi ảnh gốc kèm tên hoặc mã từng mẫu nhé. Nhiều mẫu chung một ảnh thì ghi giúp em các mã có trên ảnh ạ.” Không hỏi lại nếu đã có. Với Drive chỉ đọc đúng thư mục được cấp quyền. Nếu VNBot chưa thấy tệp trong chat này, xin chủ đính kèm ở đây. Không yêu cầu công khai Drive. Không tự tạo ảnh đại diện cho hàng thật.
3. Đọc shop_care đúng kênh và danh mục được chủ xác nhận. Đối chiếu mã hàng, biến thể, từng tệp và quyền sử dụng. Không suy đoán chỉ từ tên ảnh. Gợi ý tên tệp riêng ngắn có mã, biến thể và phiên bản, ví dụ MAU01-xanh-v2.jpg. Dùng đúng tên tệp thật. Nếu có nhiều bản cùng tên hoặc tên trùng sau chuẩn hóa, dừng và yêu cầu bản tên mới. Tệp trong chat có thể thay thế bản cũ cùng tên. Kiểm ảnh rõ, quyền chia sẻ, giá in trên ảnh còn đúng và không có thông tin riêng. Nếu không xem được nội dung thì xin xác nhận cụ thể. Không đưa ảnh nháp, thông tin riêng hoặc nội dung hết hạn vào danh sách được gửi.
4. Trình bảng gọn **Mã và biến thể | Tên ảnh | Trên Trang | Gửi khách | Hạn và trạng thái**. Mỗi mã một ảnh ưu tiên. Một ảnh nhóm có thể gắn nhiều mã khi chủ xác nhận rõ. Đánh dấu ảnh thiếu, trùng, sai phiên bản và chờ chủ quyết định. Giữ bảng quản lý riêng khi dùng Drive. Không đưa đường dẫn riêng vào guide hay cột công khai.

## Áp dụng riêng từng đích

- **Chỉ Trang** · Chuyển đúng ảnh đã duyệt cho trang-ban-hang theo mã và tên. Không đổi guide, files hay kỹ năng. Không đăng công khai.
- **Cho khách** · Chủ phải xác nhận đúng kênh và quyền gửi. Kiểm tra đã chọn product-advisor. Thêm mục ngắn “Ảnh sản phẩm đã duyệt” vào guide, mỗi dòng dạng “Mã và biến thể → tên tệp chính xác → phạm vi, hạn nếu có”. Nêu rõ ảnh chung. Chỉ dùng dữ liệu mà khách được biết. Không chèn ví dụ vào shop. Giới hạn guide 8.000 ký tự kể cả bản cũ. Tối đa 20 tệp trên kênh tính cả tệp cũ. Kiểm tra dung lượng và định dạng VNBot chấp nhận. Nếu vượt, xin chủ chọn mã ưu tiên hoặc ảnh nhóm đã gắn nhãn, không tự cắt hay gỡ.
- **Đang cài trọn bộ** · Chuyển bản nháp về chặng 4 để gộp vào lần duyệt chung. Không ghi riêng lần nữa. **Chỉ cập nhật ảnh** · Đọc lại shop_care, so với phiên bản lúc lập nháp. Nếu khác, dừng và so lại. Trình phần thêm, giữ, gỡ, quyền chờ duyệt và ảnh hưởng. Sau chủ duyệt mới dùng shop_setup đúng channel một lần với các mục thay đổi. files là toàn bộ tên tệp hợp lệ, có trong chat chủ hoặc danh sách shop hiện tại. guide là toàn văn đã hợp nhất. skills nếu cần là toàn bộ tên kỹ năng đã duyệt, tối đa 6. Mục gửi lên thay toàn bộ. Không gửi mục rỗng, không đổi read_every_reply, pictures hay answer_customers. Nếu chủ muốn gỡ tệp cuối, hướng dẫn kiểm tra và gỡ tại Cách chăm khách, đồng thời xử lý ánh xạ cũ theo duyệt. Không tự tắt yêu cầu duyệt.
- Đọc lại shop_care. So danh sách tên tệp, phần ánh xạ và kỹ năng. Nếu lỗi hoặc mất kết nối, xác minh trước khi thử lại. Đổi ảnh phải xử lý cả Trang và kho gửi nếu có. Không trộn trạng thái hai nơi. Thông báo phần đã lưu, chờ duyệt, chưa thử với khách thật.

## Thử trong chat chủ

Diễn thử bằng chữ. Mã hợp lệ → chỉ ra đúng tệp dự kiến. Hai mã chung ảnh → một tệp. Chưa rõ biến thể → hỏi lại. Thiếu ảnh, hết hạn hoặc chỉ cho xem trên Trang → không đính kèm. Khi kênh không hỗ trợ hoặc thiếu công cụ thì báo giới hạn, không dùng link Drive thay thế. Không gọi send_shop_file để tự kiểm tra.
