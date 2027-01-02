# Có gì mới trong VNBot

Các thay đổi người dùng thấy được, theo từng bản phát hành. Bộ cài và mã SHA-256 nằm ở
[trang phát hành](https://github.com/aikingcorp-spec/VNBot/releases); bản tóm tắt dễ đọc có tại
[vnbot.run/co-gi-moi](https://vnbot.run/co-gi-moi/).

## [Unreleased]

### Sửa lỗi

- **Kết nối ứng dụng khi mở từ xa:** mở VNBot qua app.vnbot.run, hoặc qua địa chỉ phụ mà người tự cài đã khai báo, thì bấm **Kết nối OAuth** đăng nhập được. Trước đây bị từ chối với dòng "The sign-in address does not match".
- **Live làm ngay khi bạn đang nói:** câu như "mở Chrome rồi vào Facebook" thì Chrome mở trước khi bạn nói hết. Việc cần AI nhìn màn hình cũng được chuẩn bị sớm, và chuột, bàn phím chạy nhanh hơn giữa các bước.
- **Live cho biết đang dùng AI nào** và lần vừa rồi mất bao lâu.
- **Live điều khiển cả màn hình trên máy Mac**, nhanh như trên Windows. VNBot hỏi riêng quyền này trước lần dùng đầu.
- **Lần đầu mở VNBot:** xem một đội bot của cửa hàng trả lời khách, hỏi bạn một lần rồi làm tiếp, chưa cần nối AI. Vào chat, một lần bấm là Chief đề xuất đội bot hợp với việc của bạn.
- **Câu báo lỗi bằng tiếng Việt:** hơn 600 câu từ máy chủ trước đây hiện tiếng Anh, nay có bản tiếng Việt.
- **Hướng dẫn người mới chỉ chạy một lần:** xem xong hoặc bỏ qua rồi thì mở bằng máy khác cũng không hiện lại trong chat riêng.
- **Lần đầu trên điện thoại:** thẻ hướng dẫn không còn đè lên gợi ý khi nội dung vừa dài ra. Trước đó gợi ý cuối có lúc bị che.
- **Kết nối ứng dụng dễ hơn:** ứng dụng đã biết sẵn, như Intercom hay Stripe, chỉ cần bấm đăng nhập. Địa chỉ và kiểu xác thực nằm trong **Nâng cao**. Trước đó bấm vào là ra ngay form máy chủ MCP.
- **Tích hợp bằng tiếng Việt:** gần 60 ứng dụng có thêm dòng mô tả tiếng Việt, cả khi tìm kiếm.
- **Không gian đầu tiên** hiện tên Cá nhân thay vì Personal.
- **Xóa tài khoản** gỡ luôn địa chỉ mở từ xa và quyền vào máy người khác đã chia sẻ.
- **Rời Không gian** thì liên kết xem màn hình bot đang mở cũng tắt theo.
- Cập nhật ba thư viện có lỗi bảo mật mức cao.
- **Chief tạo được bot:** với tài khoản mới, nhờ Chief tạo bot, lập nhóm hay chỉnh bot khác thì Chief làm được. Trước đó Chief không có công cụ này nên chỉ trả lời suông.
- **Ứng dụng máy tính:** bấm **Đổi máy chủ** rồi đổi ý thì có nút **Quay lại** (hoặc phím Esc) để về máy chủ đang dùng. Trước đây chỗ đó chỉ có nút Thoát, bấm là tắt cả VNBot.
- **Ứng dụng máy tính:** màn Đổi máy chủ có thêm **VNBot Cloud**, chọn là vào, không phải gõ địa chỉ. Nút chuyển sang VNBot Cloud ở chỗ khác cũng mở đúng cloud.vnbot.run.

## [0.8.0] - 2026-12-30

### Trước khi nâng cấp bản tự cài đặt

- Sao lưu trước. Sau khi chạy 0.8.0, muốn quay về bản cũ thì khôi phục từ bản sao lưu, đừng chỉ cài lại ứng dụng bản cũ.

### Bảo mật

- Khi bạn rút lại việc cho phép chia sẻ dữ liệu với một AI, các yêu cầu đang chờ duyệt vì quyết định đó cũng bị hủy trên mọi thiết bị.
- Bot chỉ thấy và dùng được ứng dụng mà bạn cho nó dùng, kể cả trong quy trình tự chạy và sự kiện ứng dụng.

### Mới

- **Bot dẫn bạn đi một vòng:** bot của bạn mở từng chỗ, khoanh đúng cái nút và nói nó để làm gì. Có vòng Cơ bản, Nâng cao và Cửa hàng, bỏ qua lúc nào cũng được. Muốn đi lại thì bấm tên bạn, chọn **VNBot làm được gì**.
- **Tích hợp có trang mới:** chia theo việc của cửa hàng, tìm bằng tiếng Việt có dấu hay không dấu. Mỗi ứng dụng có trang riêng, nói rõ dùng để làm gì và cách kết nối.
- **Bot nào được dùng:** với từng ứng dụng, chọn cho mọi bot hoặc chỉ vài bot dùng.
- **Zalo:** bot trả lời khách nhắn vào Zalo Bot, Zalo OA hoặc một số Zalo cá nhân. Telegram Business cũng vào chung chỗ này. Khách nhắn liền mấy tin thì bot đọc hết rồi trả lời một lần. Hỏi bot trong VNBot thì bot biết mình đang nối Zalo và xem lại được khách đã nói gì. Kết nối số cá nhân là plugin cộng đồng, có thể khiến Zalo khóa số, nên hãy dùng số riêng của cửa hàng. Mặc định bot không đọc, không lưu và không trả lời bạn bè, người thân của số đó; trong nhóm, bot chỉ trả lời khi bạn bật lên và có người gọi tên nó.
- **Cửa hàng:** nối kênh khách rồi thì có thêm mục Cửa hàng, ai không nối thì không thấy. Trong đó có việc đang chờ bạn, nhật ký bot đã gửi gì cho khách, mọi cuộc trò chuyện với khách và các trang của cửa hàng. Bạn tự trả lời lúc nào cũng được, lúc đó bot đứng yên.
- **Bạn chọn bot được làm gì với khách:** cho biết gì về cửa hàng, gửi tệp nào, tra danh sách hàng nào, trả lời tối đa mấy lần một ngày. Không cần vào Cài đặt: nhắn bot trong chat như dặn một người ("áo xanh giờ còn 200.000 đ") là bot tự đổi rồi báo lại. Lúc bot vừa đọc chữ của người khác, hoặc định ghi một giá, số tài khoản hay tệp bạn chưa nhắc, bot hiện thẻ cho bạn bấm đồng ý trước. Khách không đổi được gì. Giá và ưu đãi bạn chưa cho thì tin nằm chờ bạn. Khách nhắn gì cũng không mở được tệp, trí nhớ, ứng dụng hay máy tính của bạn.
- **Bot trả lời ai:** trả lời ngay khách mới, hoặc để khách mới chờ bạn cho phép từng người. Tắt bot với riêng một khách hay một nhóm lúc nào cũng được. Dặn riêng cho từng khách, ví dụ giá sỉ, thì bot chỉ dùng với đúng người đó.
- **Một công tắc cho cả cửa hàng:** tắt là bot im trên mọi tài khoản, bật lại thì từng tài khoản trả lời như cũ. Nhắn bot "đừng trả lời khách nữa" cũng được.
- **Nhiều tài khoản, một hộp thư:** khách của Zalo cá nhân, Zalo Bot, Zalo OA và Telegram nằm chung một danh sách, có ghi tài khoản nào và lọc được.
- **Nhờ bot gửi cho khách:** "gửi ảnh này cho chị Lan" là bot gửi lời nhắn, ảnh hoặc tệp. Bot chỉ gửi khi bạn bảo. Tự gõ trong Cửa hàng cũng đính kèm được ảnh và tệp.
- **Ảnh AI cho khách:** bật lên thì bot ghép được sản phẩm của bạn vào ảnh khách gửi. Bạn chọn xem trước từng ảnh hay cho bot tự gửi, và mỗi ngày được bao nhiêu ảnh. Mặc định tắt.
- **Nối Zalo ngay trong chat:** nhắn bot "nối Zalo" là có thẻ để bấm.
- **Tệp khách gửi:** bot xem được ảnh, nghe được tin thoại và đọc được Word, Excel, PowerPoint, văn bản. Tệp chạy được, tệp nén, trang web và Office đời cũ bị bỏ qua ngay từ đầu.
- **Kỹ năng khi trả lời khách:** chọn kỹ năng tự viết hoặc gói cài thêm để bot nói chuyện đúng nghề. Kỹ năng chỉ đổi cách nói, không đổi được quyền.
- **Trang của cửa hàng:** nhờ bot làm trang tự cập nhật theo khách và nhật ký cửa hàng. Chia sẻ trang thì người khác vẫn không thấy thông tin khách.
- **Bot sống động hơn:** hình bot lớn hơn, mỗi trạng thái (đang nghĩ, đang làm, chờ bạn, gặp lỗi) có cử động riêng. Máy bật giảm chuyển động thì hình đứng yên.
- **Trang đẹp hơn:** bot làm được bảng điều khiển có ô số liệu, thanh tiến độ, biểu đồ nhỏ và nhãn màu.
- **Bot chính:** chọn một bot riêng làm bot chính ở phần Quyền, và bật gợi ý chủ động nếu muốn. Gợi ý tắt sẵn.
- **Dashboard** trong Labs gom mọi thẻ chờ duyệt, câu hỏi và kết nối của các bot vào một chỗ.
- Phòng chat chung có mục chọn người khác được dùng gì của bot: chỉ trong phòng, thêm kiến thức, hay thêm cả ứng dụng.
- **Live mở nhạc, phim:** nói "mở nhạc Trịnh" hay "bật bài Nối vòng tay lớn" là VNBot tìm trên YouTube rồi mở kết quả đầu tiên. Nói thêm "trên Spotify" hoặc "trên Zing MP3" để đổi chỗ nghe.

### Thay đổi

- **Tải tệp lên tới 50 MB** thay vì 10 MB. Máy chủ tự cài đã đặt `MAX_UPLOAD_SIZE_MB` thì giữ mức đó.
- Mất mạng vẫn nhắn được: tin chờ trên máy, có nhãn đang chờ, và gửi đúng một lần khi có mạng lại.
- Gói ChatGPT hết lượt thì bot chuyển sang AI dự phòng và báo một dòng. AI dự phòng tính tiền thì hỏi bạn trước.
- Lỗi AI nói rõ vì sao, khi nào dùng lại được và ai là người sửa.
- Máy tắt làm lỡ quy trình thì khi mở lại, VNBot hỏi một câu có chạy bù không.
- Mở ứng dụng, đổi cuộc trò chuyện và đánh dấu đã đọc nhanh hơn; bộ cài nhẹ hơn.
- Tài khoản mới bắt đầu với một bot riêng, người khác trong Không gian không thấy. Bot có từ trước giữ nguyên quyền cũ.
- Dùng VNBot Cloud thì mục Cài đặt có nút xóa tài khoản.

### Đã sửa

- **Danh sách tìm dễ hơn:** gõ vài chữ theo thứ tự nào cũng ra, có dấu hay không dấu. Bot trả lời khách cũng tìm theo cách này, và chỉ tìm trong các cột bạn cho khách nghe.
- Cửa hàng có hơn 200 sản phẩm không còn bị giữ lại giá đúng của mình.
- **Zalo nhẹ máy hơn:** Zalo OA luôn chỉ chạy khi có tin, Zalo Bot cũng vậy khi máy chủ có địa chỉ công khai. Zalo cá nhân dùng ít bộ nhớ hơn. Ngắt một Zalo Bot xong là nối được sang chỗ khác ngay.
- **VNBot Cloud:** hết gói hoặc hết dùng thử thì bot ngừng trả lời trên Zalo, gia hạn là tự chạy lại. Gói có thể giới hạn số Zalo cá nhân, và Zalo cá nhân trong gói dùng thử mà lâu không có khách nhắn sẽ được đăng xuất.
- **Zalo lúc máy chủ khởi động lại:** tin khách vừa nhắn được trả lời nốt trước khi dừng, và Zalo cá nhân hỏi lại Zalo những tin tới trong lúc máy chủ tắt. Máy chủ hết chỗ thì trang Zalo nói rõ và tự nối lại khi có chỗ.
- **Zalo Bot:** lúc Zalo tự lỗi, VNBot thử lại thay vì báo sai mã và bắt bạn dán lại.
- **Tin nhắn chờ khi mất mạng lâu** tự gửi khi có mạng lại, không còn phải bấm gửi lại từng tin.
- Trang cập nhật máy chủ không còn báo xong kèm số bản cũ.
- **Thẻ bị mất sau cuộc gọi:** trong lúc gọi, thẻ kết nối ứng dụng, ô nhập khóa, câu hỏi chưa trả lời, tệp, ảnh và trang bot làm ra không còn bị gập mất vào cuộc gọi.
- Khi dải gợi ý hoặc ô nhập tin cao lên, phần cuối câu trả lời không còn bị che.
- **Máy chủ tự cài:** trang Tích hợp và thẻ trong chat nói rõ cần khóa Composio để làm gì và lấy ở đâu.
- **Windows:** ứng dụng không còn tự tắt khi mở lại ngay sau khi thoát hoặc lúc đang cài bản cập nhật.
- **macOS:** bấm **Kiểm tra kết nối** với máy chủ nằm sau cổng bảo vệ không còn làm tắt ứng dụng.
- Bot không còn chép mã trang nội bộ vào câu trả lời sau khi sửa trang.
- Sau cuộc gọi, bot làm việc tiếp theo ngay, không chờ lượt thử lại.
- Câu trả lời nhắc nhiều bot có tên gần giống nhau thì gắn liên kết đúng bot.

## [0.7.2] - 2026-12-28

### Trước khi nâng cấp bản tự cài đặt

- Máy chủ chạy bằng `infra/compose/docker-compose.yml` giờ luôn ở chế độ chính thức, kể cả khi `.env` ghi `NODE_ENV=development`. Nếu `BETTER_AUTH_SECRET`, `SANDBOX_SUPERVISOR_TOKEN` hoặc `SCREEN_PROXY_SECRET` còn là giá trị mẫu, hãy đổi mỗi khóa sang một chuỗi ngẫu nhiên khác nhau (`openssl rand -hex 32`) trước khi khởi động lại, nếu không máy chủ sẽ không chạy. Đổi `BETTER_AUTH_SECRET` thì mọi người phải đăng nhập lại. Giữ nguyên `ENCRYPTION_KEY` đang dùng: đổi khóa này thì dữ liệu đã mã hóa không đọc lại được.
- Nếu bạn đang để **Không hỏi**, quy trình tự chạy và tin nhắn từ người khác cũng theo mức này, kể cả khi bot vừa đọc nội dung từ bên ngoài. Muốn chặt hơn, vào **Cài đặt → Phê duyệt**, chọn mức riêng ở **Khi bạn vắng mặt**.
- Quy trình có chạy lệnh trên máy của bot: ở mức **Hỏi** hoặc **Tự động**, lệnh làm thay đổi có thể chờ bạn duyệt, và yêu cầu không ai trả lời sẽ hết hạn. Lệnh nào cần tự chạy thì đặt quy tắc **Luôn cho phép**; các lệnh chạy được mọi thứ như `bash`, `python3`, `docker run` không đặt được quy tắc này.
- Bot gửi email cho người bạn chưa duyệt sẽ hỏi bạn trước, trừ khi bạn đã tự tắt mục này.
- Sao lưu trước khi nâng cấp. Sau khi chạy 0.7.2, muốn quay về bản cũ thì khôi phục từ bản sao lưu, đừng chỉ cài lại ứng dụng bản cũ.

### Bảo mật

- Bot chạy lệnh trên máy tính thì VNBot xét từng lệnh: lệnh chỉ đọc chạy luôn trừ khi bạn đặt quy tắc khác, lệnh gây hỏng máy luôn bị chặn, còn lại theo mức phê duyệt bạn chọn. Kịch bản trong trình duyệt cũng được xét trước khi chạy. Nhiều lệnh nối nhau được xét từng lệnh. Máy dùng tạm (công cụ sandbox) nằm ngoài quy tắc theo lệnh; muốn chặn thì đặt quy tắc cho cả công cụ.
- Liên kết ứng dụng nhắn tin từ một cuộc trò chuyện chưa liên kết phải trả lời xác nhận ngay trong cuộc trò chuyện đó.
- Trên máy tính dùng chung của đội, chỉ chủ Không gian được điều khiển màn hình, đặt lại máy hoặc khôi phục bản cũ. Thành viên vẫn xem được.
- Chỉ người tạo nhóm hoặc chủ Không gian được xóa nhóm hay lịch sử của nhóm.
- Trang do người đã rời Không gian chia sẻ sẽ ngừng mở với người khác.
- VNBot Desktop không nhận lệnh gỡ lỗi từ bên ngoài và tự kiểm tra phần cài đặt trước khi chạy.
- Người nhắn trong kênh chung (Slack, nhóm chat) mà không phải chủ bot chỉ dùng được một nhóm công cụ an toàn; không chạm tới máy tính, ứng dụng đã kết nối hay trang riêng của chủ bot.
- Chat Telegram Business chỉ người nhận được thấy, và không chạy trên máy dùng chung với thành viên khác.
- Đăng nhập, đăng ký, đặt lại mật khẩu và mã gửi qua email bị giới hạn số lần theo từng địa chỉ email.
- Nội dung trò chuyện riêng không thể được bot gửi sang bot hoặc chat dùng chung khác.
- Khi chủ bot đổi người, danh sách người nhận email đã duyệt của chủ cũ bị xóa.

### Mới

- **Khi bạn vắng mặt:** chọn mức phê duyệt riêng, bằng hoặc chặt hơn, cho quy trình tự chạy và tin nhắn từ người khác.
- **Live điều khiển máy kiểu mới trên Windows: nói là làm.** Câu quen như "mở tab Facebook", "cuộn xuống", "bấm nút Lưu", "gõ…", "tìm áo thun trên Shopee" chạy ngay, không chờ AI. Việc nhiều bước thì AI nhìn cả màn hình rồi dùng chuột và bàn phím làm tới đâu chạy tới đó. Con trỏ VNBot lướt tới chỗ bấm cho bạn thấy; chuột của bạn chỉ được mượn trong chốc lát. Live không nói thành tiếng, chỉ hiện chữ khi có câu trả lời hoặc cần hỏi. Dùng được với gói ChatGPT hoặc Gemini. Nói **Dừng lại** để ngừng. Khi bạn không nhắc tới, VNBot hỏi trước khi gửi, mua hoặc xóa.
- **Gọi bằng ChatGPT:** chọn GPT Live 1.2 hoặc 1.1 ngay trong danh sách nhà cung cấp giọng nói, và tự thử lại một lần khi dịch vụ báo lỗi ngay lúc bắt đầu gọi. **Giọng nói tài khoản** vẫn là cách dùng gói ChatGPT để điều khiển màn hình.
- Thêm Gemini 4 Live và Gemini 3.8 Live cho cuộc gọi.
- Sửa email ngay trên thẻ duyệt trước khi bot gửi, có Cc, Bcc và nhiều người nhận.
- Mở một câu trả lời để đọc và nhắn tiếp trong luồng riêng của nó.
- Trong chat riêng có nút chọn model, khi một lượt trả lời lỗi vì model (hết hạn mức, quá tải...), bạn đổi bot sang model dự phòng và chạy lại bằng một nút ngay trên ô nhập tin, nếu bot có model dự phòng dùng được. Bot dùng model đó từ lúc này, kể cả cho việc đang chờ hạn mức.
- Trên web, mục Sử dụng tách phần dùng của mỗi model theo nguồn trả tiền: gói đăng ký, credits hay khóa API.
- **Phê duyệt gọn hơn:** ba chế độ Hỏi, Tự động, Không hỏi, cùng quy tắc Chặn, Hỏi, Luôn cho phép. Thanh toán vẫn luôn hỏi ở Hỏi và Tự động. **Ở Không hỏi, bot mua hàng và dùng máy tính đã ghép đôi mà không hỏi lại**; quy tắc Chặn và hạn mức chi tiêu vẫn có hiệu lực, lệnh gây hỏng máy vẫn bị chặn.
- **Bảng công việc chuyển sang Bộ sưu tập:** thẻ việc, bình luận và trạng thái đã lưu trữ được chép sang tự động; bảng riêng vẫn riêng. Đổi người nhận việc trên thẻ không còn tự gọi bot làm; hãy nhắn bot hoặc tạo quy trình.
- **Quy trình theo sự kiện ứng dụng:** chạy quy trình khi có thư Gmail mới, mã đẩy lên GitHub và sự kiện của các ứng dụng đã kết nối.
- **Xóa sạch máy của bot** trong menu máy tính, giữ nguyên bot và các cuộc trò chuyện.
- **Hiện trò chuyện** bên cạnh màn hình máy của bot khi mở toàn màn hình.
- Giữ máy của bot thức trong 1, 4, 8 hoặc 24 giờ khi đang làm việc cùng.
- Dòng trạng thái khi bot làm việc hiện bằng tiếng Việt cho các công cụ có sẵn của VNBot.
- Sau khi bạn duyệt, trả lời hoặc trả lại màn hình, bot làm tiếp đúng bước đang dở, không chạy lại công cụ đã xong.
- Trên điện thoại: xem tệp CSV, TSV dạng bảng; ghi âm cuộc họp trực tiếp.

### Thay đổi

- Khi bot giao việc cho nhiều trợ lý phụ, bot chờ đủ kết quả rồi trả lời một tin, thay vì báo lại sau mỗi trợ lý. Trợ lý đang chờ bạn duyệt không giữ chân các kết quả khác.
- Trong chat riêng có nút chọn model, bot không còn tự chuyển sang model dự phòng khi trả lời tin của bạn bị lỗi; bạn bấm nút để chuyển.
- Tin nhắn SMS và RCS, kể cả từ số của bạn, theo mức phê duyệt **Khi bạn vắng mặt**, và không dùng để trả lời lời mời hay rời nhóm. Hãy làm việc đó trong ứng dụng hoặc kênh đã xác minh.
- Ở chế độ tự động, mục Bộ sưu tập trên thanh ứng dụng bên trái chỉ hiện khi không gian đã có Bộ sưu tập.
- Bot hỏi lại theo cách rõ hơn khi muốn chạy lệnh hoặc dùng ứng dụng trên máy của bạn.
- Sao lưu máy của bot nhanh hơn và báo rõ cần dọn bao nhiêu khi đầy.
- Thoát hoặc cập nhật ứng dụng máy tính chỉ xong khi máy chủ, cơ sở dữ liệu và bot chạy trong ứng dụng đã dừng. Bản chạy bằng Docker vẫn chạy tiếp.

### Đã sửa

- Trang Tích hợp mở lại nhanh hơn khi bạn dùng khóa Composio của mình: danh sách ứng dụng không còn phải tải lại từ đầu mỗi lần.
- Quy trình theo thư Gmail và ứng dụng: thư đến dồn dập không làm quy trình đứng lại, một kết nối lỗi không kéo theo kết nối khác, một lần đẩy mã lên GitHub chỉ chạy quy trình một lần. Khi có thể còn sót thư, quy trình ghi rõ khoảng thời gian cần xem lại và có nút **Đã kiểm tra**.
- **Mời thành viên vào tổ chức:** máy đang bật truy cập từ xa tạo link mời bằng địa chỉ từ xa của máy, nên người được mời mở được từ nơi khác. Máy có tên miền riêng dùng tên miền đó; máy cá nhân không có cả hai giữ link nội bộ như trước.
- Trong quy trình, bạn kết nối thêm tài khoản, kết nối lại hoặc ngắt tài khoản cũ được ngay tại chỗ.
- Trên điện thoại, đổi mức phê duyệt chính không còn làm mất mức **Khi bạn vắng mặt** bạn đã chọn trên web, và bạn thêm được quy tắc đầu tiên trong Cài đặt.
- Tin nhắn, tệp chờ gửi và bản ghi trên điện thoại không mất khi một phần dữ liệu bị hỏng; phần còn lại vẫn mở được.
- Cuộc gọi, máy tính, phê duyệt và tiện ích đồng bộ trình duyệt báo lỗi bằng tiếng Việt và chỉ bước làm tiếp.
- Khi không đọc được cookie của một trang, tiện ích đồng bộ trình duyệt giữ nguyên lần đăng nhập đã lưu.
- Trước khi gửi âm thanh đi, VNBot nói rõ dịch vụ nào nhận và dùng để làm gì.
- Khi dịch vụ giọng nói đi kèm từ chối một lượt đọc hoặc ghi âm, lượt đó không còn giữ chỗ trong hạn mức của Không gian.
- Địa chỉ email sai trong thẻ duyệt được chỉ ra ngay tại ô đó.
- Thu hồi quyền dùng ứng dụng Mac vẫn có hiệu lực sau khi mở lại VNBot.
- Trên điện thoại, trang Mức sử dụng, bản ghi trong Bộ sưu tập, chat cạnh máy của bot và tên việc của trợ lý phụ hiện đầy đủ, không bị cắt.
- Sửa bảng cũ trong lúc nâng cấp không làm mất nội dung ở Bộ sưu tập; chỗ hai bên khác nhau được giữ lại trong bình luận. Bản xuất tài khoản nêu tên bảng nào còn thiếu dữ liệu.

## [0.7.1] - 2026-12-27

### Bảo mật

- VNBot không gửi khóa giọng nói sang địa chỉ khác khi máy chủ chuyển hướng, và chỉ nhận địa chỉ WhatsApp dùng HTTPS.
- Bước tìm địa chỉ đăng nhập không đi theo chuyển hướng sang máy chủ khác.
- Cập nhật các thư viện có lỗ hổng đã công bố.
- Bot không còn nhận khóa hay mật khẩu của máy chủ MCP qua cuộc trò chuyện. Bạn tự nhập khóa trong biểu mẫu mà bot mở sẵn.
- Khi vào Space của người khác với tư cách khách, bạn luôn được hỏi trước các việc cần duyệt, kể cả những việc đã cho phép sẵn trong tài khoản riêng.
- Khi bot chuyển sang chỉ dành cho một số người, ứng dụng nhắn tin mà người khác đã liên kết với bot cũng ngừng hoạt động.
- Xóa trang, cuộc trò chuyện, bot, Space hoặc tài khoản thì tệp kèm theo cũng được xóa.

### Mới

- **Ngày đầu với bot:** trả lời ba câu hỏi ngắn, có thể bỏ qua. Nếu bạn đồng ý, bot tìm hiểu thông tin công khai về cửa hàng hoặc công ty của bạn một lần rồi gửi báo cáo có nguồn. Bot không đăng nhập hay nhắn tin cho ai.
- **Hướng dẫn theo chủ đề:** từ cơ bản đến nâng cao, chọn mục nào xem mục đó, mở lại được từ menu tài khoản.
- **Gợi ý nhắn tiếp:** hai hoặc ba câu ngắn phía trên ô nhập tin, soạn bằng tài khoản AI của bạn. Tắt được trong phần **Chung** của Cài đặt.
- **Chỉ đúng chỗ trong Cài đặt:** khi câu trả lời nhắc tới một cài đặt, bot kèm nút mở thẳng tới mục đó.
- **Hội thoại phụ:** gõ `/btw` để hỏi riêng bot một câu mà không làm gián đoạn cuộc trò chuyện chính. Chỉ người hỏi xem được.
- **Tiếp tục câu trả lời dở:** khi model hết hạn mức và có báo giờ dùng lại, bot tự làm tiếp đúng lúc đó. Trong trò chuyện riêng, bạn có thể đổi model để làm tiếp ngay.
- **Điều khiển trực tiếp (Live) trên Windows và Mac:** mở từ menu VNBot hoặc bằng phím tắt. Có thể cho phép điều khiển rảnh tay; gửi tin, mua hàng, xóa và nhập mật khẩu vẫn được bảo vệ. Dùng được với Gemini hoặc gói ChatGPT; nếu chưa mở được, VNBot nói rõ lý do và kèm nút mở đúng cài đặt.
- **Chỉ và hỏi bằng giọng nói:** nói câu hỏi rồi thả ra là gửi, và nghe bot đọc câu trả lời. Dùng được với mọi nhà cung cấp giọng nói hỗ trợ cả nghe lẫn đọc.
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

- Bot trả lời một câu ngay trước khi bắt tay vào việc, để bạn biết bot đã nhận yêu cầu.
- Dung lượng lưu trữ chỉ tính tệp, không tính phần dữ liệu máy tính của bot tự lưu.
- Liên kết trong cuộc trò chuyện mở thẳng, không hỏi trước. Muốn được hỏi thì tắt **Mở liên kết mà không hỏi** trong Cài đặt. Liên kết có chữ ghi một nơi nhưng dẫn đến nơi khác vẫn được hỏi.
- Quy trình mới tự gửi thêm câu trả lời tới ứng dụng nhắn tin đã liên kết. Quy trình cũ giữ nguyên; có thể tắt trong phần Nâng cao.
- Trên điện thoại, Cài đặt mở toàn màn hình theo danh sách, và nút của tin nhắn chỉ hiện khi chạm vào tin đó.
- Bảng trong cuộc trò chuyện thoáng hơn và hiện đủ mọi dòng.
- Bot báo giờ địa phương trong lịch, lời nhắc và quy trình.
- Tạm tắt rồi bật lại quyền dùng máy tính không còn phải duyệt lại từng ứng dụng.

### Đã sửa

- Thoát hoặc cập nhật VNBot Desktop thì cơ sở dữ liệu, máy chủ và bot đều dừng hẳn trước. Nếu có phần chưa dừng được, VNBot mở lại và giữ bản cập nhật để bạn thử lại.
- **Chỉ và hỏi** đọc được màn hình trên các máy Windows trước đây báo không đọc được.
- Điều khiển trực tiếp tìm và bấm nút trên trang dài ổn định hơn.
- VNBot không còn hỏi đổi sang giờ Bangkok khi tài khoản đang đặt giờ Việt Nam.
- Khi không gửi được mã đăng nhập, VNBot nói rõ là chưa gửi được.
- Câu hỏi nhanh từ biểu tượng VNBot tự đóng Cài đặt để bạn gõ được ngay.
- Trên điện thoại, nút đóng luôn hiện khi đang xem máy tính của bot.
- VNBot Cloud: đổi gói vẫn giữ thời gian đã trả chưa dùng, chuyển khoản đang chờ kiểm tra hiện rõ trạng thái, và lần bật máy tính không thành công thì không trừ credits.
- VNBot Cloud: người mua xóa được thông tin hóa đơn đã lưu.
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

[Unreleased]: https://github.com/aikingcorp-spec/VNBot/compare/v0.8.0...main
[0.8.0]: https://github.com/aikingcorp-spec/VNBot/releases/tag/v0.8.0
[0.7.2]: https://github.com/aikingcorp-spec/VNBot/releases/tag/v0.7.2
[0.7.1]: https://github.com/aikingcorp-spec/VNBot/releases/tag/v0.7.1
[0.7.0]: https://github.com/aikingcorp-spec/VNBot/releases/tag/v0.7.0
