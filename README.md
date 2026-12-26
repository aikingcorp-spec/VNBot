<div align="center">

<img src="apps/desktop/assets/icon.png" alt="VNBot" width="96" height="96" />

# VNBot

**Trợ lý AI làm việc thật cho người Việt: có máy tính riêng, nhớ việc, tự chạy theo lịch.**

[![License: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-blue.svg)](LICENSE)
[![CI](https://github.com/aikingcorp-spec/VNBot/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/aikingcorp-spec/VNBot/actions/workflows/ci.yml)
[![Version](https://img.shields.io/github/v/release/aikingcorp-spec/VNBot?label=version&color=brightgreen)](https://github.com/aikingcorp-spec/VNBot/releases/latest)
![Platforms](https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-lightgrey.svg)

[Tải về](https://vnbot.run) · [Hướng dẫn](https://vnbot.run/help) · [Kho bot](https://vnbot.run/kho-bot) · [Có gì mới](https://vnbot.run/co-gi-moi/) · [Báo lỗi](https://github.com/aikingcorp-spec/VNBot/issues) · [English](#english)

</div>

---

VNBot giúp chủ shop, doanh nghiệp nhỏ và người làm việc một mình có những con bot làm việc thật: trả lời khách, đọc mail, làm báo cáo, nhắn Telegram, dùng máy tính thay mình. Giao diện tiếng Việt trước, có English.

Mã nguồn mở theo giấy phép GNU AGPL-3.0. Bạn có thể dùng bản cài sẵn, tự chạy trên máy chủ của mình bằng Docker, hoặc sửa và đóng góp.

## Tính năng

|                              |                                                                                                                                                                         |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 🖥️ **Bot có máy tính riêng** | Tìm web, đọc và ghi tệp, mở trình duyệt, chạy lệnh trong máy của bot. Bạn xem màn hình và giành quyền điều khiển bất cứ lúc nào.                                        |
| 🔌 **Kết nối ứng dụng**      | Gmail, Google Sheets, Notion, Slack… trong mục Tích hợp, hoặc cài thêm plugin. Chủ máy dán key một lần, mọi người trên máy dùng chung và tự kết nối tài khoản của mình. |
| 🗣️ **Giọng nói**             | Nghe, chép chữ, đọc lại câu trả lời. Gọi thoại với bot và giao việc ngay trong cuộc gọi.                                                                                |
| ⏰ **Việc tự động**          | Chạy theo lịch hoặc khi có thay đổi.                                                                                                                                    |
| 👥 **Space và mời người**    | Mời nhân viên vào đúng Space, mỗi người dùng tài khoản của chính mình.                                                                                                  |
| 🌐 **Kết nối từ xa**         | Mở app trên máy tính từ điện thoại hoặc máy khác. Một công tắc trong Cài đặt, mặc định tắt.                                                                             |
| 🔐 **Dữ liệu của bạn**       | Chạy trên máy bạn hoặc máy chủ của bạn. Bạn tự chọn model AI (ChatGPT, Claude, Gemini, model chạy local…).                                                              |

## Bắt đầu

### Cách 1: Cài app (khuyên dùng)

Tải bộ cài cho Windows, macOS hoặc Linux tại **[vnbot.run](https://vnbot.run)**, mở app, đăng nhập bằng email. Xem [hướng dẫn](https://vnbot.run/help) nếu cần.

### Cách 2: Tự chạy bằng Docker

Có máy chủ Linux? Dùng [bản dựng sẵn cho máy chủ](https://vnbot.run/tu-van-hanh/), không cần build. Các bước dưới đây dựng từ mã nguồn trên máy của bạn.

Cần [Docker Desktop](https://www.docker.com/products/docker-desktop/) (Windows bật WSL 2) và Git. Lần đầu build mất một lúc và cần khoảng 15–20 GB trống.

**1. Tải mã nguồn**

```bash
git clone https://github.com/aikingcorp-spec/VNBot.git vnbot
cd vnbot
cp .env.example .env
```

**2. Tạo các khóa bí mật.** Trên macOS/Linux:

```bash
for name in POSTGRES_PASSWORD POSTGRES_APP_PASSWORD BETTER_AUTH_SECRET ENCRYPTION_KEY SANDBOX_SUPERVISOR_TOKEN SCREEN_PROXY_SECRET; do
  sed -i.bak "s|^$name=.*|$name=$(openssl rand -hex 32)|" .env
done && rm -f .env.bak
```

Trên Windows (PowerShell):

```powershell
function New-Secret { "$([guid]::NewGuid().ToString('N'))$([guid]::NewGuid().ToString('N'))" }
$lines = Get-Content .env
foreach ($name in 'POSTGRES_PASSWORD','POSTGRES_APP_PASSWORD','BETTER_AUTH_SECRET','ENCRYPTION_KEY','SANDBOX_SUPERVISOR_TOKEN','SCREEN_PROXY_SECRET') {
  $lines = $lines -replace "^$name=.*", "$name=$(New-Secret)"
}
Set-Content .env $lines
```

Giữ file `.env` này cẩn thận. Đổi `ENCRYPTION_KEY` sau khi đã dùng sẽ làm mất các key đã lưu.

**3. Mail để nhận mã đăng nhập.** Mở `.env`, điền hai dòng. Ví dụ Gmail dùng [mật khẩu ứng dụng](https://myaccount.google.com/apppasswords); chữ `@` trong tên đăng nhập viết thành `%40`:

```
SMTP_URL=smtps://ten-ban%40gmail.com:mat-khau-ung-dung@smtp.gmail.com:465
EMAIL_FROM=VNBot <ten-ban@gmail.com>
```

**4. Chạy**

```bash
docker compose --env-file .env -f infra/compose/docker-compose.yml up -d --build
```

**5. Mở** [http://127.0.0.1:5173](http://127.0.0.1:5173), nhập email và mã nhận được trong mail. Sau đó vào Cài đặt để kết nối model AI.

Dừng: `docker compose --env-file .env -f infra/compose/docker-compose.yml down`. Thêm `-v` sẽ xóa luôn dữ liệu.

Muốn mở từ máy khác hoặc điện thoại thì cần thêm tunnel; trên chính máy này dùng `127.0.0.1` là đủ, kể cả micro cho cuộc gọi. Cấu hình nâng cao nằm trong [`docs/`](docs).

## Phát triển

Cần Node.js 24 (từ 24.24.0) và pnpm 12.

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

- **Install the app** for Windows, macOS or Linux from [vnbot.run](https://vnbot.run), or **self-host** with Docker using the steps above.
- **Bring your own model**: ChatGPT, Claude, Gemini, local models and other compatible providers.
- **Develop**: Node.js 24 (24.24.0 or later) and pnpm 12, then `pnpm install && pnpm dev`. Conventions are in [AGENTS.md](AGENTS.md) and [CONTRIBUTING.md](CONTRIBUTING.md).

On first run the desktop app asks whether to run VNBot on this computer or connect to an existing
server. **This computer** can run without Docker on Apple silicon Macs with macOS 26 or later
when the build includes a server bundle. Fresh setups use this path: the app downloads the server
and computer runtime as needed. Existing Docker setups are offered a move while Docker is running;
choosing **Keep Docker** leaves them on Docker.

Other builds and platforms use Docker Compose to install and start the published images (the same
files as `infra/compose/install-images.sh`) under the app's data directory. This path needs Docker
Desktop, OrbStack, or Docker Engine. Without one, setup offers the Docker Desktop download, opens
an installed Docker app that is not running, and continues on its own once Docker answers. Installed
builds pin the image tag to their own version; unpackaged builds pull `edge`. Developers running
`pnpm dev` should pick **Existing instance** with `http://127.0.0.1:5173` instead. Public servers
must use HTTPS; HTTP is accepted only for loopback and private LAN addresses (not link-local). The
app verifies VNBot's health endpoint before saving, and later launches go straight to that
instance. The Docker stack keeps running after the app quits; the Docker-free server stops with the app.
**Quit and Stop Bots** in the application menu stops the managed stack and quits; switching to
another server also stops it.

On Linux x64, [download the AppImage](https://vnbot.run).

The AppImage needs FUSE 2 (`libfuse.so.2`). Distributions
that only include FUSE 3, such as Fedora Silverblue or Ubuntu 24.04, show
`dlopen(): error loading libfuse.so.2`. Install the FUSE 2 library (`fuse-libs` on Fedora,
`libfuse2t64` on Ubuntu 24.04, `libfuse2` on older Ubuntu and Debian), or run the AppImage without
FUSE:

```bash
chmod +x VNBot-*.AppImage
./VNBot-*.AppImage --appimage-extract-and-run
```

The Docker path of **This computer** looks for the `docker` CLI and does not detect Podman. To try another
Docker-compatible CLI that supports the `compose` commands, set `RAKAZO_DOCKER_BINARY` to its path
before starting the app.

Use **Change VNBot Server…** in the application menu to reconnect. Closing that window without
saving returns to the previous instance. For development automation, set `RAKAZO_WEB_URL` to point
the shell somewhere else without changing the saved instance, or `RAKAZO_FORCE_SETUP=1` to run
setup again.

Mobile build and release instructions live in [docs/mobile-release.md](./docs/mobile-release.md).

## UI language

The web (and Electron-hosted) UI supports English, Deutsch, 한국어, Türkçe, हिन्दी,
Português (Brasil), 简体中文, 繁體中文, Español, Русский, Français, עברית, Nederlands, 日本語, Polski, ไทย, and Tiếng Việt under
**Settings → Language**. The Expo app ships the same 17 languages under
**Account → Language**. A device language or
`EXPO_PUBLIC_DEFAULT_UI_LOCALE` still selects the starting catalog before a saved choice.
Native Electron setup and menus also support the web UI's languages, following the saved app
choice or, on first launch, the system language.

## Development

```text
apps/       web, api, worker, desktop, mobile, and public website
packages/   domain, contracts, persistence, adapters, UI, and test tooling
infra/      local services and computer images
docs/       architecture, operations, and release guides
```

Common checks:

```bash
pnpm lint
pnpm check
pnpm test
pnpm test:integration
pnpm test:e2e
```

See [CONTRIBUTING.md](./CONTRIBUTING.md) for the development workflow and test matrix.

## Documentation

Chinese guides cover [self-hosting](./docs/zh-CN/self-host.md), [models](./docs/zh-CN/self-host-models.md),
[backups](./docs/zh-CN/self-host-backups.md), [upgrading](./docs/zh-CN/self-host-upgrading.md), and
[restricted networks](./docs/zh-CN/self-host-restricted-network.md).

- [Architecture overview](./docs/architecture.md)
- [Bot API](./docs/bot-api.md), [MCP server](./docs/mcp-server.md) and [CLI](./docs/cli.md)
- [Self-hosting](./docs/self-host.md)
- [Self-host configuration](./docs/self-host-configuration.md)
- [Self-host secrets](./docs/self-host-secrets.md)
- [Sign-in and accounts](./docs/self-host-accounts.md)
- [Models](./docs/self-host-models.md)
- [Tools and integrations](./docs/self-host-integrations.md)
- [External credential providers](./docs/external-credentials.md)
- [Diagnose a slow reply](./docs/response-timing.md)
- [Credential proxy for bot shells](./docs/self-host-credential-proxy.md)
- [Computer providers](./docs/self-host-sandbox-providers.md)
- [Docker computers](./docs/self-host-docker-computers.md)
- [Kubernetes / k3s installation](./docs/self-host-kubernetes.md) ([한국어](./docs/ko-KR/self-host-kubernetes.md))
- [Storage and encryption](./docs/self-host-storage.md)
- [Production deployment](./docs/self-host-production.md)
- [Run VNBot as separate services](./docs/self-host-split.md)
- [Backup and restore](./docs/self-host-backups.md)
- [Upgrading](./docs/self-host-upgrading.md)
- [Logs and monitoring](./docs/self-host-observability.md)
- [Audit log](./docs/self-host-audit-log.md)
- [Apps and clients](./docs/self-host-clients.md)
- [Billing](./docs/self-host-billing.md)
- [Computer runtime and isolation](./docs/computer-runtime.md)
- [Desktop releases](./docs/desktop-release.md)
- [Mobile releases](./docs/mobile-release.md)
- [Performance testing](./docs/performance.md)
- [Bots that manage bots](./docs/fleet-management.md)

## Thanks

- [Inbox Zero](https://getinboxzero.com/)
- [ConnectorMap](https://connectormap.luinbytes.dev/)
- [CodeRabbit](https://www.coderabbit.ai/)
- [Greptile](https://www.greptile.com/)
- [Snyk](https://snyk.io/)
- [Incredibuild](https://www.incredibuild.com/)
- [OpenSourceAlternatives.to](https://www.opensourcealternatives.to/)
- [Enclave](https://enclave.ai/)

## Stack

- TypeScript
- React 19, Vite, and Tailwind CSS
- Electron and Expo
- Hono and oRPC
- PostgreSQL and Prisma
- Better Auth
- Graphile Worker
- Pi
- Docker, E2B, Daytona, CreateOS, and Boat
- Composio, Pipedream Connect, MCP, and OpenAPI integrations

## Contributing

Contributions are welcome. Please read [CONTRIBUTING.md](./CONTRIBUTING.md) before opening a pull
request. For security vulnerabilities, follow [SECURITY.md](./SECURITY.md) instead of filing a public
issue.

VNBot is built on [Rakazo](https://github.com/elie222/rakazo) (Apache-2.0, see [LICENSE-APACHE](LICENSE-APACHE)). VNBot itself is released under the [GNU AGPL-3.0](LICENSE): if you distribute a modified version, or let others use one over a network, you must publish its source under the same license.
