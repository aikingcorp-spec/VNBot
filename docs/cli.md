# VNBot CLI

Use the VNBot CLI to chat with bots and delegate tasks from your terminal.

## Build from source

From a checkout of the VNBot repository, run the commands below with Node.js 24.24.0 or
later in the 24.x line, or Node.js 26.15.1 or later.

```sh
pnpm install
pnpm --filter @rakazo/cli build
alias vnbot="node $PWD/apps/cli/dist/vnbot.js"
```

## Sign in

[Create an API key](./bot-api.md#api-keys), then enter it when prompted. The CLI saves
your server address and key. If you self-host, use your own server address.

```sh
vnbot login --url https://app.vnbot.run
vnbot bots
```

## Chat and run tasks

Replace `Research` with a bot name or ID from `vnbot bots`.

```sh
vnbot chat Research "What changed on our website this week?"
vnbot task create Research "Summarize the latest support requests" --wait
vnbot task wait TASK_ID
vnbot task send TASK_ID "Include open requests only"
```

Replace `TASK_ID` with the ID returned by `vnbot task create`. To specify credentials per
invocation, set both `VNBOT_URL` and `VNBOT_API_KEY`. Add `--json` for machine-readable output.
