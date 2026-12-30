<div align="center">

<img src="apps/desktop/assets/icon.png" alt="VNBot" width="96" height="96" />

# VNBot

**AI teammates that do real work: their own computer, a memory, and jobs that run on a schedule.**

[![License: AGPL-3.0 + Enterprise](https://img.shields.io/badge/license-AGPL--3.0%20%2B%20Enterprise-blue.svg)](#origin-and-license)
[![CI](https://github.com/aikingcorp-spec/VNBot/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/aikingcorp-spec/VNBot/actions/workflows/ci.yml)
[![Version](https://img.shields.io/github/v/release/aikingcorp-spec/VNBot?label=version&color=brightgreen)](https://github.com/aikingcorp-spec/VNBot/releases/latest)
![Platforms](https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-lightgrey.svg)

[Download](https://vnbot.run) · [Help](https://vnbot.run/help) · [Bot library](https://vnbot.run/kho-bot) · [What's new](https://vnbot.run/co-gi-moi/) · [Report a problem](https://github.com/aikingcorp-spec/VNBot/issues) · [Tiếng Việt](README.md)

</div>

---

VNBot gives shop owners, small businesses and solo workers bots that do real work: answer customers, read email, build reports, message on Telegram, and use a computer for you. The interface is Vietnamese first, with English and other languages in **Settings → General → Language**.

The VNBot core is open source under the GNU AGPL-3.0. The `enterprise` directories are source-available under a separate license. Use the ready-made app, run it on your own server with Docker, or change it and contribute.

## Features

|                              |                                                                                                                                                          |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 🖥️ **A computer per bot**    | Search the web, read and write files, open a browser and run commands on the bot's own computer. Watch its screen and take control at any time.          |
| 🔌 **Connect your apps**     | Gmail, Google Sheets, Notion, Slack and more under Integrations, or add plugins. The machine's owner adds one key; everyone connects their own accounts. |
| 🗣️ **Voice**                 | Dictate, listen to replies, or call a bot and hand it work during the call.                                                                              |
| ⏰ **Work that runs itself** | On a schedule, or when something changes.                                                                                                                |
| 👥 **Spaces and people**     | Invite colleagues to the right Space. Everyone uses their own accounts.                                                                                  |
| 🌐 **Remote access**         | Open the app on your computer from a phone or another machine. One switch in Settings, off by default.                                                   |
| 🔐 **Your data**             | Runs on your computer or your server. Choose the AI yourself: ChatGPT, Claude, Gemini, local models and more.                                            |

## Get started

### Option 1: install the app (recommended)

Download the installer for Windows, macOS or Linux from **[vnbot.run](https://vnbot.run)**, open it and sign in with your email. VNBot runs on your computer without Docker. See the [guide](https://vnbot.run/help) if you need help.

Already have a VNBot server? Choose **Change VNBot Server…** in the app menu and enter its address.

### Option 2: run it with Docker

On a Linux server, use the [ready-made server build](https://vnbot.run/tu-van-hanh/); there is nothing to compile. The steps below build from source on your own machine.

You need [Docker Desktop](https://www.docker.com/products/docker-desktop/) (with WSL 2 on Windows) and Git. The first build takes a while and needs about 15–20 GB of free space.

**1. Get the source**

```bash
git clone https://github.com/aikingcorp-spec/VNBot.git vnbot
cd vnbot
cp .env.example .env
```

**2. Create the secret keys.** On macOS or Linux:

```bash
for name in POSTGRES_PASSWORD POSTGRES_APP_PASSWORD BETTER_AUTH_SECRET ENCRYPTION_KEY SANDBOX_SUPERVISOR_TOKEN SCREEN_PROXY_SECRET; do
  sed -i.bak "s|^$name=.*|$name=$(openssl rand -hex 32)|" .env
done && rm -f .env.bak
```

On Windows (PowerShell):

```powershell
function New-Secret { "$([guid]::NewGuid().ToString('N'))$([guid]::NewGuid().ToString('N'))" }
$lines = Get-Content .env
foreach ($name in 'POSTGRES_PASSWORD','POSTGRES_APP_PASSWORD','BETTER_AUTH_SECRET','ENCRYPTION_KEY','SANDBOX_SUPERVISOR_TOKEN','SCREEN_PROXY_SECRET') {
  $lines = $lines -replace "^$name=.*", "$name=$(New-Secret)"
}
Set-Content .env $lines
```

Keep this `.env` file safe. Changing `ENCRYPTION_KEY` later loses every saved key.

**3. Mail for sign-in codes.** Fill in two lines in `.env`. This example uses a Gmail [app password](https://myaccount.google.com/apppasswords); write the `@` in the user name as `%40`:

```
SMTP_URL=smtps://your-name%40gmail.com:your-app-password@smtp.gmail.com:465
EMAIL_FROM=VNBot <your-name@gmail.com>
```

**4. Start**

```bash
docker compose --env-file .env -f infra/compose/docker-compose.yml up -d --build
```

**5. Open** [http://127.0.0.1:5173](http://127.0.0.1:5173), enter your email and the code you receive. Then connect an AI model in Settings.

Stop with `docker compose --env-file .env -f infra/compose/docker-compose.yml down`. Adding `-v` also deletes your data.

Opening it from another machine or a phone needs a tunnel. On this machine `127.0.0.1` is enough, including the microphone for calls. Advanced settings are in [`docs/`](docs/self-host.md).

## Development

You need Node.js 24 (24.24.0 or later) and pnpm 12.

```bash
pnpm install
pnpm dev        # API, worker and web in development mode
pnpm test       # unit tests
pnpm checks     # repository conventions
pnpm format     # format with Biome
```

| Folder         | What is in it                                                                                                |
| -------------- | ------------------------------------------------------------------------------------------------------------ |
| `apps/api`     | API server (Hono, oRPC, Better Auth)                                                                         |
| `apps/worker`  | Runs bots, schedules and background work (Graphile Worker)                                                   |
| `apps/web`     | Web interface, also used by the desktop app (React, Vite)                                                    |
| `apps/desktop` | Desktop app for Windows, macOS and Linux (Electron)                                                          |
| `apps/mobile`  | Phone app (Expo)                                                                                             |
| `apps/www`     | The vnbot.run website                                                                                        |
| `packages/*`   | Shared parts: API contracts, database (Prisma, PostgreSQL), sign-in, adapters for models, computers and apps |
| `infra/`       | Docker Compose, bot computer images, self-hosting configuration                                              |

Conventions are in [AGENTS.md](AGENTS.md) and [CONTRIBUTING.md](CONTRIBUTING.md).

## Documentation

- Run it yourself: [self-hosting](docs/self-host.md), [configuration](docs/self-host-configuration.md), [backup and restore](docs/self-host-backups.md), [upgrading](docs/self-host-upgrading.md)
- Connect things: [models](docs/self-host-models.md), [apps and tools](docs/self-host-integrations.md), [sign-in and accounts](docs/self-host-accounts.md)
- Build on it: [architecture](docs/architecture.md), [Bot API](docs/bot-api.md), [MCP server](docs/mcp-server.md), [CLI](docs/cli.md), [plugins](docs/build-a-plugin.md)

## Contributing

Bug reports, ideas, translations, documentation and pull requests are welcome.

1. Open an [issue](https://github.com/aikingcorp-spec/VNBot/issues) before a large change.
2. Fork the repository, make a branch, and keep each pull request to one thing.
3. Run `pnpm test` and `pnpm checks` before sending it. Describe it as What / Why / Changes / Tested.

Please do **not** report security problems in a public issue. Follow [SECURITY.md](SECURITY.md).

## Origin and license

VNBot is built on [Rakazo](https://github.com/elie222/rakazo), an open-source project under the Apache License 2.0. Our thanks to its authors. VNBot adds a Vietnamese interface, a bot library, a ready-to-install desktop app and features for people in Vietnam.

VNBot has two parts:

- **The core** is open source under the [GNU AGPL-3.0](LICENSE), with [permission to combine it with the Enterprise part](LICENSE-EXCEPTION.md). You may use, change and share it; if you distribute a changed version, or let others use one over a network, you must publish the source of its core under the same license.
- **Directories named `enterprise`** are under the [VNBot Enterprise License](LICENSE-ENTERPRISE.md): source-available, free for your own work, not for a business that competes with VNBot unless we agree first.

Official installers and Docker images contain both parts. Versions released under AGPL-3.0 remain under AGPL-3.0.

Need VNBot on other terms? Write to info@aikingx.com for a commercial license.

Code taken from Rakazo stays available under Apache 2.0 ([LICENSE-APACHE](LICENSE-APACHE)). Credits are in [NOTICE](NOTICE).
