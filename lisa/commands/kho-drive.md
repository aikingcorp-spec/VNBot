---
description: Dùng khi chủ shop nói kết nối Google Drive, thêm Drive, tạo kho Drive, lưu lâu dài, chuyển từ nhanh sang Drive hoặc sắp xếp tài liệu.
---
Khi mô phỏng, chỉ trao đổi trên dữ liệu giả trong chat. Không đọc dữ liệu thật, gọi công cụ, lưu, kết nối hay gửi.

Chỉ làm trong chat riêng với chủ, xác nhận shop và tài khoản. Giải thích Drive lưu bản gốc và bản làm việc. Bot tiếp khách đọc bản đã duyệt ở VNBot, không tự dò Drive. Việc kết nối không mở thêm dung lượng guide.
## Hướng dẫn từng bước
Nếu chủ đã chọn Drive, tiếp tục ngay. Nếu chỉ hỏi về Drive thì giải thích hai phương án rồi chờ chọn. Khi chưa kết nối, nói ngắn gọn từng bước theo màn hình hiện có.

> 1. Trong VNBot mở **Kết nối ứng dụng** rồi tìm **Google Drive**.
> 2. Chọn **Kết nối**, đăng nhập Google bằng tài khoản của shop và xem kỹ các quyền trước khi đồng ý.
> 3. Quay lại đây, cho em biết thư mục riêng mình muốn dùng. Nếu chưa có thư mục, em sẽ trình cấu trúc để sếp duyệt trước.

Nếu VNBot hiển thị bước kết nối ứng dụng qua Composio, hướng dẫn chủ hoàn tất trong giao diện chính thức rồi tìm Google Drive. Không yêu cầu khóa trong cuộc trò chuyện. Nếu giao diện khác, chưa có Drive hoặc Google Sheets, nói đúng phần còn thiếu, hỏi chủ muốn đợi, nhập tệp trực tiếp hay dùng tạm Nhanh. Không yêu cầu gửi mật khẩu, mã xác minh hoặc mở công khai. Không chuyển sang tạo Page để thay Drive. Chưa kết nối không ngăn bot dùng bản đã duyệt trước đó.

## Sau khi chủ báo đã nối
1. Kiểm tra kết nối Google Drive và khả năng tạo bảng Google Sheets. Thiếu thì hướng dẫn dùng Kết nối ứng dụng của VNBot và đăng nhập Google chính chủ. Không nhận khóa trong chat. Xác nhận đúng tài khoản và thư mục riêng do chủ chọn, kiểm tra chia sẻ kế thừa. Không xin toàn quyền bằng liên kết công khai. Nếu chỉ đọc thì đưa bản nháp trong chat hoặc dùng Nhanh sau khi chủ chọn.
2. Đề xuất cấu trúc dưới đây, xin phép riêng trước khi tạo. Chỉ tạo phần thiếu. Dùng ID đã xác nhận, nếu trùng tên hỏi lại. Tạo một bảng quản lý ở thư mục gốc với mỗi CSV bên dưới là một tab, tên là tên tệp bỏ đuôi. Các thư mục con chứa tài liệu nguồn. Lưu hồ sơ riêng. Không thay, xoá hay di chuyển bản gốc. Khi nâng từ Nhanh, chỉ sao chép dữ liệu shop được phép, không xuất hội thoại, thông tin khách hay lời dặn riêng.
00_START_HERE
01_COMPANY
02_PRODUCTS_SERVICES
03_PRICING_APPROVED
04_DEMO_MEDIA_LIBRARY
05_SALES_FAQ
06_DELIVERY_SUPPORT
07_CASE_STUDIES
08_KNOWLEDGE_MANAGER
99_ARCHIVE
# Hồ sơ do chủ doanh nghiệp duyệt
- Tên thương hiệu và tên trợ lý
- Ngành hàng, sản phẩm trọng tâm và khách mục tiêu
- Điểm khác biệt có bằng chứng
- Khu vực, giờ làm, múi giờ, khoảng yên lặng và lịch chăm
- Kênh công khai được phép giới thiệu
- Cách xưng hô, 3 câu đúng giọng và những từ tránh dùng
- Quy tắc giá, mức thẩm quyền, cam kết bị cấm
- Người có quyền duyệt và trường hợp cần bàn giao
- Nguồn, mã hồ sơ, phiên bản, trạng thái, ngày hiệu lực, người duyệt

PRODUCT_CATALOG → product_id,product_name,category,description,target_customer,pain_point,deliverables,required_inputs,availability,owner,approval_status,approved_by,effective_from,effective_to,source
PRICING_APPROVED → price_id,product_id,variant,quantity_min,quantity_max,price_vnd,pricing_unit,conditions,tax_and_shipping,approval_status,approved_by,valid_from,valid_to,source
MEDIA_LIBRARY → media_id,product_id,title,asset_type,description,url,share_policy,approval_status,approved_by,valid_from,valid_to,variant,shop_file_name,page_image_name,version
FAQ_INDEX → faq_id,product_id,question,answer_approved,topic,keywords,source,approval_status,approved_by,effective_from,effective_to,needs_human_when
SUPPORT → policy_id,product_id,topic,conditions,process,exclusions,handoff_role,source,approval_status,approved_by,valid_from,valid_to
CASE_STUDY_INDEX → case_id,product_id,context,outcome,evidence_url,share_policy,approval_status,approved_by,valid_from,valid_to
ARTICLES → article_id,title,topic,keywords,content,source,version,approval_status,approved_by,valid_from,valid_to
CHANGE_LOG → change_id,timestamp,editor,object_type,object_id,version,summary,approved_by,sync_status
DATA_QUALITY_QUEUE → issue_id,object_id,version,severity,issue,suggested_fix,source,occurrences,owner,status,reviewed_by,reviewed_at
KNOWLEDGE_INDEX → knowledge_id,product_id,topic,title,location,version,doc_status,visibility,owner,approved_by,effective_from,effective_to,modified_time,sync_status,last_synced_at
PUBLIC → code,kind,title,topic,keywords,content,price,unit,terms
3. Phân loại nguồn, lưu phiên bản và ngày hiệu lực. ARTICLES mỗi bài dưới 1.500 ký tự, một chủ đề, có từ đồng nghĩa và câu khách hay hỏi. Tách bài dài theo ý. PUBLIC là bản dự kiến công khai, chưa có quyền tự xuất bản. Không sao chép công thức bảng tính từ dữ liệu lạ. Loại nội bộ và lưu trữ khỏi dữ liệu khách.
Với ảnh, theo lệnh anh-san-pham, ghi riêng phạm vi page_only, customer_only, both hoặc private. Bảng này là sổ nội bộ, không nối vào danh mục bán hàng. Tên tệp chưa phải xác nhận đã nhập vào VNBot.
4. Đọc lại ID, quyền, tiêu đề và số hàng từng tab. Trả liên kết riêng đã kiểm tra, lỗi nếu có và ngày cập nhật. Nếu rớt kết nối kiểm tra lại trước khi thử, không tạo trùng. Quay về bước đang dở. Lần sau chủ nhắn cập nhật từ Drive mới so thay đổi và xin duyệt. Không đặt lịch ngầm, không tự ghi shop. Mất quyền thì dừng cập nhật, báo chủ rà dữ liệu sắp hết hạn trên VNBot.
