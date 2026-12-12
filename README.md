<div align="center">

<img src="apps/desktop/assets/icon.png" alt="VNBot" width="96" height="96" />

# VNBot

**Trợ lý AI làm việc thật cho người Việt: có máy tính riêng, nhớ việc, tự chạy theo lịch.**

[![License: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-blue.svg)](LICENSE)
[![CI](https://github.com/aikingcorp-spec/VNBot/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/aikingcorp-spec/VNBot/actions/workflows/ci.yml)
![Version](https://img.shields.io/badge/version-0.6.1-brightgreen.svg)
![Platforms](https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-lightgrey.svg)

[Tải về](https://vnbot.run/#tai-ve) · [Hướng dẫn](https://vnbot.run/help) · [Kho bot](https://vnbot.run/kho-bot) · [Báo lỗi](https://github.com/aikingcorp-spec/VNBot/issues) · [English](#english)

</div>

---

VNBot giúp chủ shop, doanh nghiệp nhỏ và người làm việc một mình có những con bot làm việc thật: trả lời khách, đọc mail, làm báo cáo, nhắn Telegram, dùng máy tính thay mình. Giao diện tiếng Việt trước, có English.

Mã nguồn mở theo giấy phép GNU AGPL-3.0. Bạn có thể dùng bản cài sẵn, tự chạy trên máy chủ của mình bằng Docker, hoặc sửa và đóng góp.

## Tính năng

|                              |                                                                                                                                                |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| 🖥️ **Bot có máy tính riêng** | Tìm web, đọc và ghi tệp, mở trình duyệt, chạy lệnh trong máy của bot. Bạn xem màn hình và giành quyền điều khiển bất cứ lúc nào.               |
| 🔌 **Kết nối ứng dụng**      | Gmail, Google Sheets, Notion, Slack… qua Marketplace. Chủ máy dán key một lần, mọi người trên máy dùng chung và tự kết nối tài khoản của mình. |
| 🗣️ **Giọng nói**             | Nghe, chép chữ, đọc lại câu trả lời. Gọi thoại với bot và giao việc ngay trong cuộc gọi.                                                       |
| ⏰ **Việc tự động**          | Chạy theo lịch hoặc khi có thay đổi.                                                                                                           |
| 👥 **Space và mời người**    | Mời nhân viên vào đúng Space, mỗi người dùng tài khoản của chính mình.                                                                         |
| 🌐 **Kết nối từ xa**         | Mở app trên máy tính từ điện thoại hoặc máy khác. Một công tắc trong Cài đặt, mặc định tắt.                                                    |
| 🔐 **Dữ liệu của bạn**       | Chạy trên máy bạn hoặc máy chủ của bạn. Bạn tự chọn model AI (ChatGPT, Claude, Gemini, model chạy local…).                                     |

## Bắt đầu

- **Máy cá nhân**. [Tải VNBot Desktop](https://vnbot.run/#tai-ve). Khi chạy cục bộ, bạn quản lý dữ liệu, khóa và cập nhật trên máy.
- **Đã có máy chủ**. Nếu máy không cho cài ứng dụng, mở địa chỉ HTTPS do quản trị viên cấp trong trình duyệt. Quản trị viên lo SMTP, khóa, dữ liệu và cập nhật máy chủ.
- **Máy chủ Linux riêng**. [Kiểm tra bản Docker Compose](https://vnbot.run/tu-van-hanh/#linux-docker) trước khi thuê VPS. Bạn tự quản lý máy chủ. Không cần Git, gói Cloud hay cổng điều khiển từ xa của AIKING.
- **Sửa hoặc thử mã nguồn**. [Tự build bằng Docker](#tự-build-từ-mã-nguồn) hoặc [chạy môi trường phát triển](#phát-triển).

### Cài VNBot Desktop

Trên [trang tải](https://vnbot.run/#tai-ve), chọn `.exe` cho Windows (`.msi` khi bộ phận IT yêu cầu), `.dmg` cho macOS hoặc `.AppImage` cho Linux. Ubuntu và Debian cũng có gói `.deb`.

Kiểm tra số phiên bản trong tên tệp. Chạy lệnh SHA-256 bên dưới các bộ cài và đối chiếu với dòng cùng tên trong `SHA256SUMS.txt`. Nếu thiếu dòng đó hoặc mã khác nhau, đừng mở tệp.

### Tự vận hành bằng Docker Compose

1. Mở [hướng dẫn Linux](https://vnbot.run/tu-van-hanh/#linux-docker) hoặc [Hostinger Docker Manager](https://vnbot.run/hostinger/install/). Nếu chưa có bản Compose đã xác minh, hãy chờ bản phát hành. Desktop và máy chủ có thể khác phiên bản.
2. Dùng `docker-compose.yml` và `computer-network.sh` cùng phiên bản. Compose tải image VNBot theo mã SHA-256. Chuẩn bị tên miền và bốn biến trong [hướng dẫn máy chủ](docs/self-host.md#vnbot-server-release).
3. Chủ máy cấu hình `SMTP_URL` và `EMAIL_FROM` để nhận mã tại `VNBOT_OWNER_EMAIL`. Thiếu SMTP thì dừng ở bước cấu hình. Bản Compose này tắt đăng nhập bằng mật khẩu.
4. Sau khi khởi động, chạy `docker compose ps`. Đối chiếu image của dịch vụ `api` với mã trong tệp Compose đã tải. Mở tên miền HTTPS và kiểm tra đăng nhập trước khi giao việc.

#### Sao lưu và nâng cấp

- Ghi lại tên dự án, phiên bản trong URL Compose và kết quả `docker compose images`. Tạm dừng lịch và các thao tác ghi. Sao lưu cấu hình, `.env` và toàn bộ volume, gồm dữ liệu PostgreSQL, tệp, `key-seed` và các khóa. Bảo vệ bản sao như thông tin đăng nhập.
- Khôi phục cùng phiên bản và bộ khóa trên máy tách biệt. Chặn tác vụ ra ngoài và dùng SMTP thử nghiệm. Đăng nhập, mở lại một cuộc trò chuyện và tệp đã biết. Thử nâng cấp trên bản sao và kiểm tra lại phiên bản, dữ liệu trước khi cập nhật máy chính.
- Nếu cần quay lại, khôi phục cả dữ liệu và cấu hình cùng thời điểm. Không hạ phiên bản PostgreSQL trên ổ dữ liệu đang dùng. Xem [hướng dẫn nâng cấp PostgreSQL](docs/self-host-upgrading.md#upgrading-to-postgres-18).

### Tự build từ mã nguồn

Dành cho người phát triển có Git và Docker Compose. Dùng thư mục mới và tách dữ liệu thử khỏi máy chủ đang dùng. Thay `TAG` bằng tên trong [danh sách tag](https://github.com/aikingcorp-spec/VNBot/tags).

```bash
git clone --branch TAG --single-branch https://github.com/aikingcorp-spec/VNBot.git vnbot
cd vnbot
git describe --tags --exact-match
git rev-parse HEAD
cp .env.example .env
```

Đối chiếu tag và mã commit trước khi build. Số phiên bản trong `apps/desktop/package.json` chỉ áp dụng cho Desktop.

Chỉ tạo khóa cho lần cài mới. Trên macOS hoặc Linux, chạy lệnh sau.

```bash
for name in POSTGRES_PASSWORD POSTGRES_APP_PASSWORD BETTER_AUTH_SECRET ENCRYPTION_KEY SANDBOX_SUPERVISOR_TOKEN SCREEN_PROXY_SECRET; do
  sed -i.bak "s|^$name=.*|$name=$(openssl rand -hex 32)|" .env
done && rm -f .env.bak
```

Trên Windows, dùng PowerShell.

```powershell
function New-Secret { "$([guid]::NewGuid().ToString('N'))$([guid]::NewGuid().ToString('N'))" }
$lines = Get-Content .env
foreach ($name in 'POSTGRES_PASSWORD','POSTGRES_APP_PASSWORD','BETTER_AUTH_SECRET','ENCRYPTION_KEY','SANDBOX_SUPERVISOR_TOKEN','SCREEN_PROXY_SECRET') {
  $lines = $lines -replace "^$name=.*", "$name=$(New-Secret)"
}
Set-Content .env $lines
```

Giữ file `.env` này cẩn thận. Đổi `ENCRYPTION_KEY` sau khi đã dùng sẽ làm mất các key đã lưu.

Nếu cần nhận mã qua email, cấu hình `SMTP_URL` và `EMAIL_FROM` trong `.env`. Với cấu hình mã nguồn mặc định, bạn có thể dùng mật khẩu khi chưa có SMTP. Nếu máy chủ đã đổi chính sách đăng nhập, xem [cấu hình tài khoản](docs/self-host-accounts.md).

```bash
docker compose --env-file .env -f infra/compose/docker-compose.yml up -d --build
```

Mở [http://127.0.0.1:5173](http://127.0.0.1:5173). Để dừng, chạy `docker compose --env-file .env -f infra/compose/docker-compose.yml down`. Không thêm `-v` vì tùy chọn này xóa volume dữ liệu.

## Phát triển

Cần Node.js 24 (từ 24.15.0) và pnpm 12.

```bash
pnpm install
pnpm dev        # chạy API, worker và web ở chế độ phát triển
pnpm test       # unit test
pnpm checks     # kiểm tra quy ước của repo
pnpm format     # định dạng bằng Biome
```

### Cấu trúc repo

| Thư mục        | Nội dung                                                                                                                |
| -------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `apps/api`     | Máy chủ API (Hono, oRPC, Better Auth)                                                                                   |
| `apps/worker`  | Tiến trình chạy bot, lịch và việc nền (Graphile Worker)                                                                 |
| `apps/web`     | Giao diện web, cũng là giao diện của app desktop (React, Vite)                                                          |
| `apps/desktop` | App desktop Windows, macOS, Linux (Electron)                                                                            |
| `apps/mobile`  | App điện thoại (Expo)                                                                                                   |
| `apps/www`     | Trang giới thiệu vnbot.run                                                                                              |
| `packages/*`   | Phần dùng chung: hợp đồng API, cơ sở dữ liệu (Prisma, PostgreSQL), xác thực, adapter cho model AI, máy tính và tích hợp |
| `infra/`       | Docker Compose, ảnh máy bot, cấu hình tự cài đặt                                                                        |

Quy ước code nằm trong [AGENTS.md](AGENTS.md) và [CONTRIBUTING.md](CONTRIBUTING.md).

## Đóng góp

Mọi đóng góp đều được hoan nghênh: báo lỗi, đề xuất, dịch, sửa tài liệu hay gửi pull request.

1. Mở [issue](https://github.com/aikingcorp-spec/VNBot/issues) để mô tả lỗi hoặc ý tưởng trước khi làm thay đổi lớn.
2. Fork repo, tạo nhánh, mỗi pull request chỉ làm một việc.
3. Chạy `pnpm test` và `pnpm checks` trước khi gửi. Mô tả PR theo mẫu What / Why / Changes / Tested.

Lỗi bảo mật xin **không** mở issue công khai; báo riêng theo [SECURITY.md](SECURITY.md).

## Nguồn gốc và giấy phép

VNBot được xây dựng trên [Rakazo](https://github.com/elie222/rakazo), dự án mã nguồn mở theo giấy phép Apache 2.0. Cảm ơn các tác giả Rakazo. VNBot bổ sung giao diện tiếng Việt, kho bot, bản desktop cài sẵn và các tính năng cho người dùng Việt Nam.

VNBot phát hành theo [GNU Affero General Public License v3.0](LICENSE) (AGPL-3.0-only). Nói gọn: bạn được dùng, sửa và phân phối lại; nếu phân phối bản đã sửa, hoặc cho người khác dùng bản đã sửa qua mạng, bạn phải công khai mã nguồn của bản đó theo cùng giấy phép.

Phần mã lấy từ Rakazo vẫn giữ giấy phép Apache 2.0 gốc ([LICENSE-APACHE](LICENSE-APACHE)). Chi tiết ghi công ở [NOTICE](NOTICE).

---

## English

**VNBot** gives small businesses and solo workers AI teammates that do real work: answer customers, read email, build reports, message on Telegram, and use a computer on your behalf. Vietnamese-first UI, with English available.

- **Install the app** for Windows, macOS or Linux from [VNBot Desktop](https://vnbot.run/en/#tai-ve). Choose the Windows EXE unless IT requests the MSI. If installation is blocked, open the HTTPS address your administrator gave you.
- **Self-host** with the [Linux Compose release](https://vnbot.run/en/tu-van-hanh/#linux-docker) when available. The operator manages SMTP, keys, backups and updates. No source checkout or Cloud plan is required.
- **Bring your own model**: ChatGPT, Claude, Gemini, local models and other compatible providers.
- **Develop**: Node.js 24 and pnpm 12, then `pnpm install && pnpm dev`. Conventions are in [AGENTS.md](AGENTS.md) and [CONTRIBUTING.md](CONTRIBUTING.md).

VNBot is built on [Rakazo](https://github.com/elie222/rakazo) (Apache-2.0, see [LICENSE-APACHE](LICENSE-APACHE)). VNBot itself is released under the [GNU AGPL-3.0](LICENSE): if you distribute a modified version, or let others use one over a network, you must publish its source under the same license.
