import { randomUUID } from "node:crypto";
import path from "node:path";
import { DEFAULT_DESKTOP_ENV } from "@rakazo/core/node/desktop-runtime";
import { boundedSandboxCommandTimeoutMs } from "@rakazo/core/node/sandbox-command";
import { getLogger } from "@rakazo/logging";
import { requestLogging } from "@rakazo/logging/hono";
import type Docker from "dockerode";
import { Hono } from "hono";
import { z } from "zod";
import { computerControlEndpoint, controlDesktop } from "./computer-control.js";
import {
  COMPUTER_IMAGE,
  screenPorts,
  screenUrlWithToken,
  xdotoolCommand,
} from "./computer-spec.js";
import { computerImage, screenNetworkMode, supervisorToken } from "./context.js";
import { computerEgressReport } from "./egress.js";
import {
  applyContainerActions,
  observeContainer,
  runContainerCommand,
  writeContainerFile,
} from "./exec.js";
import { ComputerIdentityError, managedContainer } from "./identity.js";
import { withBotLifecycleLock } from "./locks.js";
import { reclaimComputerNetwork, removeBotNetwork } from "./networks.js";
import { pageBrowserRequestSchema } from "./page-browser-schema.js";
import { publishedScreenUrl } from "./readiness.js";
import { logRequestFailure } from "./request-failures.js";
import { limitSupervisorRequestBody, supervisorFileWriteSchema } from "./request-limits.js";
import {
  computerScreenBoots,
  computerScreens,
  ensureManagedScreen,
  forgetRemovedComputerScreens,
  managedScreen,
  setInteractiveScreen,
  withComputerScreenLock,
} from "./screens.js";
import {
  attemptComputerControl,
  clearComputerScreenRegistry,
  completeWarmReleasedScreen,
  computerActionSchema,
  computerCommandEnv,
  controlHandlesActions,
  currentComputerScreens,
  hasValidBearerToken,
  interactiveScreenCommand,
  normalizeWorkspaceRelative,
  pageBrowserNotReady,
  preferComputerControl,
  quiesceBrowserProfilesCommand,
  refusedCommand,
  releaseAssignedScreen,
  screenReleaseStopCommand,
  shouldReplayComputerActions,
  stopExtraScreenCommand,
  teardownReleasedScreen,
  terminalCommand,
  toSandboxInput,
  workspaceTarget,
} from "./supervisor-logic.js";

import { createComputerRoute, identityHeaders } from "./create-computer-route.js";

const app = new Hono();

export { app as supervisorApp };

app.use("*", requestLogging());

/** The only paths that answer without the service token. */
export const SUPERVISOR_PUBLIC_PATHS: ReadonlySet<string> = new Set(["/health"]);

app.use("*", async (c, next) => {
  if (
    !SUPERVISOR_PUBLIC_PATHS.has(c.req.path) &&
    !hasValidBearerToken(c.req.header("authorization"), supervisorToken)
  ) {
    return c.json({ error: "unauthorized" }, 401);
  }
  await next();
});

app.get("/health", (c) => c.json({ ok: true, image: COMPUTER_IMAGE }));
app.get("/diagnostics/egress", (c) => c.text(computerEgressReport()));

app.get("/image/status", (c) => c.json(computerImage.status()));
app.post("/image/ensure", (c) => {
  const status = computerImage.startEnsure();
  return c.json(status, status.phase === "ready" ? 200 : 202);
});

app.use("/computers", limitSupervisorRequestBody);
app.use("/computers/*", limitSupervisorRequestBody);

app.post("/computers", createComputerRoute);

app.get("/computers/:id", async (c) => {
  const headers = identityHeaders(c);
  const id = c.req.param("id");
  try {
    const { info } = await managedContainer(id, headers.botId, headers.spaceId);
    return c.json({
      id,
      running: Boolean(info.State.Running),
      image: info.Config.Image,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logRequestFailure(error);
    return c.json({ error: message }, 404);
  }
});

const EXEC_KEEP_ALIVE_MS = 15_000;

app.post("/computers/:id/exec", async (c) => {
  const headers = identityHeaders(c);
  const id = c.req.param("id");
  const body = z
    .object({
      argv: z.array(z.string()),
      cwd: z.string().optional(),
      env: z.record(z.string(), z.string()).optional(),
      timeoutMs: z.number().int().positive().optional(),
    })
    .parse(await c.req.json());
  const timeoutMs = boundedSandboxCommandTimeoutMs(body.timeoutMs);
  let container: Docker.Container;
  let layout: ReturnType<typeof screenPorts> | undefined;
  try {
    const managed = await managedContainer(id, headers.botId, headers.spaceId);
    // Docker would fail the exec inside the stream; answer up front so the caller can boot it.
    if (!managed.info.State.Running) return c.json({ error: "computer is not running" }, 409);
    container = managed.container;
    const screenId = headers.screenId || headers.botId || id;
    // Only the bot's own screen: without one, a graphical command fails instead of using another's.
    const screenIndex = computerScreens.get(id)?.get(screenId)?.index;
    layout = screenIndex === undefined ? undefined : screenPorts(screenIndex);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logRequestFailure(error);
    return c.json({ stdout: "", stderr: message, code: 1 }, 200);
  }
  const encoder = new TextEncoder();
  let stopKeepAlive = () => {};
  let resumeOutput: (() => void) | undefined;
  const stream = new ReadableStream<Uint8Array>({
    pull() {
      resumeOutput?.();
    },
    // Keep draining the command after a disconnect without queueing any more output.
    cancel() {
      stopKeepAlive();
      resumeOutput?.();
    },
    start(controller) {
      let closed = false;
      const waitForReader = async () => {
        while (!closed && (controller.desiredSize ?? 0) <= 0) {
          await new Promise<void>((resolve) => {
            resumeOutput = resolve;
          });
          resumeOutput = undefined;
        }
      };
      const send = async (event: {
        type: "stdout" | "stderr" | "exit";
        data?: string;
        code?: number;
      }) => {
        await waitForReader();
        if (closed) return;
        controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
        await waitForReader();
      };
      // Readers skip blank lines. Skip keep-alives while output is waiting to be read.
      const keepAlive = setInterval(() => {
        if (!closed && (controller.desiredSize ?? 0) > 0) {
          controller.enqueue(encoder.encode("\n"));
        }
      }, EXEC_KEEP_ALIVE_MS);
      stopKeepAlive = () => {
        closed = true;
        clearInterval(keepAlive);
      };
      // Returning a pending start promise would prevent pull() from running.
      void (async () => {
        try {
          const result = await runContainerCommand(
            container,
            body.argv.length ? body.argv : ["/bin/echo", "ready"],
            {
              workingDir: body.cwd ?? DEFAULT_DESKTOP_ENV.workspaceDir,
              env: [
                ...computerCommandEnv(layout),
                ...Object.entries(body.env ?? {}).map(([k, v]) => `${k}=${v}`),
              ],
              timeoutMs,
              onOutput: (chunk) => send({ type: chunk.stream, data: chunk.data }),
            },
          );
          await send({ type: "exit", code: result.code });
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          await send({ type: "stderr", data: message });
          await send({ type: "exit", code: 1 });
        } finally {
          if (!closed) controller.close();
          stopKeepAlive();
        }
      })();
    },
  });
  return new Response(stream, {
    status: 200,
    headers: {
      "content-type": "application/x-ndjson; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      "x-accel-buffering": "no",
    },
  });
});

app.post("/computers/:id/browser", async (c) => {
  const headers = identityHeaders(c);
  // Read eagerly so the Node HTTP adapter observes disconnects during screen setup too.
  const signal = c.req.raw.signal;
  signal.throwIfAborted();
  const parsed = pageBrowserRequestSchema.safeParse(await c.req.json());
  // Refused here, before anything reaches the computer: the caller learns by this code alone that
  // nothing ran, and may keep a one-time code for another try.
  if (!parsed.success) {
    return c.json(
      { ok: false, code: "invalid_browser_request", error: "Invalid page browser request" },
      400,
    );
  }
  const body = parsed.data;
  const carriesSavedLogin =
    body.command === "hydrate_session" ||
    (body.command === "act" && body.actions.some((step) => "origin" in step && step.origin));
  const screen = (reuseRecent: boolean) =>
    managedScreen(
      c.req.param("id"),
      headers.botId,
      headers.spaceId,
      headers.screenId,
      headers.screenLeaseId,
      true,
      reuseRecent,
    );
  const runHelper = ({ container, layout, browserProfile }: Awaited<ReturnType<typeof screen>>) =>
    runContainerCommand(
      container,
      // Arguments go over stdin: origin-bound fills carry saved logins and cards, and argv is
      // readable by any process in the computer, including the bot's own shell. Other commands
      // also keep the argv copy so a computer still on an older image keeps working until it is
      // replaced.
      [
        "/usr/local/bin/rakazo-page-browser",
        body.command,
        ...(carriesSavedLogin ? [] : [JSON.stringify(body)]),
      ],
      {
        env: [
          `DISPLAY=${layout.display}`,
          `RAKAZO_CDP_PORT=${layout.debugPort}`,
          ...(body.command === "hydrate_session" && browserProfile
            ? [`RAKAZO_BROWSER_PROFILE=${browserProfile}`]
            : []),
          `HOME=${DEFAULT_DESKTOP_ENV.homeDir}`,
          "PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
          "RAKAZO_BROWSER_WATCH_STDIN=1",
          "RAKAZO_BROWSER_ARGS_STDIN=1",
          ...(process.env.RAKAZO_BROWSER_UPLOAD_MAX_BYTES !== undefined
            ? [`RAKAZO_BROWSER_UPLOAD_MAX_BYTES=${process.env.RAKAZO_BROWSER_UPLOAD_MAX_BYTES}`]
            : []),
        ],
        timeoutMs: 25_000,
        signal,
        stdin: `${JSON.stringify(body)}\n`,
      },
    );
  try {
    const reusable = await screen(true);
    let result = await runHelper(reusable);
    // A reused screen skipped setup, so a browser that has since exited gets it before one retry. A
    // purchase check presses nothing and never starts the browser again: no browser has nothing to buy.
    if (reusable.reused && body.command !== "purchase_check" && pageBrowserNotReady(result))
      result = await runHelper(await screen(false));
    // Exit 2 is the page browser refusing the command before touching the page (an older
    // computer image does not know it). Pass its reply on, as LinuxDesktop does, so a caller
    // can tell "cannot check" from a check that failed.
    if (result.code === 2 && Buffer.byteLength(result.stdout) <= 512 * 1024) {
      const refused = refusedCommand(result.stdout);
      if (refused) return c.json(refused);
    }
    // A nonzero exit or malformed output cannot establish which mutations ran.
    if (result.code !== 0 || Buffer.byteLength(result.stdout) > 512 * 1024) {
      throw new Error(
        /command timed out/.test(result.stderr)
          ? `Page browser timed out; the page may be busy or blocked by a dialog. ${
              body.command === "act"
                ? "Inspect the screen before continuing."
                : "Retry once before using other tools."
            }`
          : "Page browser unavailable or interrupted",
      );
    }
    return c.json(JSON.parse(result.stdout));
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    logRequestFailure(error);
    return c.json({
      ok: false,
      fallback: "computer_act",
      uncertain: body.command === "act",
      error:
        detail && detail !== "Page browser unavailable or interrupted"
          ? detail
          : "Page browser unavailable or interrupted. Inspect the screen before continuing.",
    });
  }
});

app.post("/computers/:id/observe", async (c) => {
  const headers = identityHeaders(c);
  try {
    const { container, info, layout, browserProfile } = await managedScreen(
      c.req.param("id"),
      headers.botId,
      headers.spaceId,
      headers.screenId,
      headers.screenLeaseId,
    );
    const control = computerControlEndpoint(info);
    const observation = await preferComputerControl(
      control
        ? async () => {
            const result = await controlDesktop(
              control,
              [],
              layout.display,
              browserProfile,
              true,
              0,
            );
            if (!result.observation) throw new Error("computer control returned no observation");
            return result.observation;
          }
        : undefined,
      () => observeContainer(container, layout.display),
    );
    return c.json(observation);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logRequestFailure(error);
    return c.json({ error: message }, 500);
  }
});

app.post("/computers/:id/actions", async (c) => {
  const headers = identityHeaders(c);
  const body = z
    .object({
      actions: z.array(computerActionSchema).max(24),
      observe: z.boolean().optional(),
      settleMs: z.number().min(0).max(5_000).optional(),
    })
    .parse(await c.req.json());
  try {
    const { container, info, layout, browserProfile } = await managedScreen(
      c.req.param("id"),
      headers.botId,
      headers.spaceId,
      headers.screenId,
      headers.screenLeaseId,
    );
    const endpoint = computerControlEndpoint(info);
    const control =
      endpoint && controlHandlesActions(info.Config.Labels, body.actions) ? endpoint : undefined;
    const attempt = await attemptComputerControl(
      control
        ? () =>
            controlDesktop(
              control,
              body.actions,
              layout.display,
              browserProfile,
              body.observe !== false,
              body.settleMs ?? 0,
            )
        : undefined,
    );
    if (attempt.status === "failed") throw attempt.error;
    const controlResult = attempt.status === "ok" ? attempt.value : undefined;
    if (shouldReplayComputerActions(attempt) && body.actions.length)
      await applyContainerActions(container, body.actions, layout.display, browserProfile);
    if (shouldReplayComputerActions(attempt) && body.settleMs)
      await new Promise((resolve) => setTimeout(resolve, body.settleMs));
    return c.json({
      completed: controlResult?.completed ?? body.actions.length,
      ...(body.observe === false
        ? {}
        : {
            observation:
              controlResult?.observation ?? (await observeContainer(container, layout.display)),
          }),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logRequestFailure(error);
    return c.json({ error: message }, 500);
  }
});

app.get("/computers/:id/files", async (c) => {
  const headers = identityHeaders(c);
  try {
    const { container } = await managedContainer(c.req.param("id"), headers.botId, headers.spaceId);
    const relative = normalizeWorkspaceRelative(c.req.query("path") ?? "");
    const target = workspaceTarget(relative);
    if (c.req.query("mode") === "read") {
      const maxBytesRaw = c.req.query("maxBytes");
      const maxBytes = maxBytesRaw === undefined ? undefined : Number(maxBytesRaw);
      if (maxBytes !== undefined && (!Number.isSafeInteger(maxBytes) || maxBytes < 0)) {
        return c.json({ error: "invalid maxBytes" }, 400);
      }
      const script = [
        "import base64, sys",
        "target, limit = sys.argv[1], int(sys.argv[2])",
        "with open(target, 'rb') as source:",
        "  content = source.read() if limit < 0 else source.read(limit + 1)",
        "if limit >= 0 and len(content) > limit: sys.exit(42)",
        "sys.stdout.write(base64.b64encode(content).decode())",
      ].join("\n");
      const result = await runContainerCommand(container, [
        "python3",
        "-c",
        script,
        target,
        String(maxBytes ?? -1),
      ]);
      if (result.code === 42) {
        return c.json({ error: `computer file exceeds ${maxBytes} bytes` }, 413);
      }
      if (result.code !== 0) return c.json({ error: result.stderr || "file not found" }, 404);
      return c.json({ content: result.stdout.trim() });
    }
    const script = [
      "import json, os, stat, sys",
      "root, rel = sys.argv[1], sys.argv[2]",
      "out = []",
      "for item in os.scandir(root):",
      "  if item.is_symlink(): continue",
      "  info = item.stat(follow_symlinks=False)",
      "  child = '/'.join(x for x in (rel, item.name) if x)",
      "  out.append({'path': child, 'kind': 'dir' if item.is_dir(follow_symlinks=False) else 'file', 'size': info.st_size, **({'executable': True} if item.is_file(follow_symlinks=False) and bool(info.st_mode & stat.S_IXUSR) else {})})",
      "print(json.dumps(sorted(out, key=lambda x: x['path'])))",
    ].join("\n");
    const result = await runContainerCommand(container, [
      "python3",
      "-c",
      script,
      target,
      relative,
    ]);
    if (result.code !== 0) return c.json({ error: result.stderr || "directory not found" }, 404);
    return c.json(JSON.parse(result.stdout));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logRequestFailure(error);
    return c.json({ error: message }, 400);
  }
});

app.post("/computers/:id/files", async (c) => {
  const headers = identityHeaders(c);
  const body = supervisorFileWriteSchema().parse(await c.req.json());
  try {
    const { container } = await managedContainer(c.req.param("id"), headers.botId, headers.spaceId);
    const target = workspaceTarget(normalizeWorkspaceRelative(body.path));
    await writeContainerFile(
      container,
      target,
      Buffer.from(body.content, "base64"),
      body.executable,
    );
    return c.json({ ok: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logRequestFailure(error);
    return c.json({ error: message }, 400);
  }
});

app.get("/computers/:id/screen", async (c) => {
  const headers = identityHeaders(c);
  const id = c.req.param("id");
  try {
    const { container, info, layout, viewToken } = await managedScreen(
      id,
      headers.botId,
      headers.spaceId,
      headers.screenId,
      headers.screenLeaseId,
      false,
    );
    const screenUrl = await publishedScreenUrl(container, info, layout.viewPort);
    return c.redirect(screenUrlWithToken(screenUrl, viewToken));
  } catch (error) {
    logRequestFailure(error);
    return c.json({ error: "computer not found" }, 404);
  }
});

app.post("/computers/:id/screen-mode", async (c) => {
  const body = z
    .object({
      interactive: z.boolean(),
      controlToken: z
        .string()
        .regex(/^[A-Za-z0-9_-]{1,128}$/)
        .optional(),
      revokeControl: z.boolean().optional(),
    })
    .refine((value) => !value.interactive || value.controlToken, {
      message: "interactive screen requires a control token",
    })
    .parse(await c.req.json());
  try {
    const id = c.req.param("id");
    const { botId, spaceId, screenId, screenLeaseId } = identityHeaders(c);
    const { container, info } = await managedContainer(id, botId, spaceId);
    const { layout, viewToken } = await withComputerScreenLock(id, async () => {
      const screen = await ensureManagedScreen(
        id,
        container,
        botId,
        screenId,
        screenLeaseId,
        !body.interactive && body.revokeControl === false,
      );
      if (body.interactive || body.revokeControl !== false) {
        const changed = await setInteractiveScreen(
          container,
          body.interactive,
          body.controlToken,
          screen.layout,
        );
        const slot = computerScreens.get(id)?.get(screen.screenKey);
        if (slot && changed) {
          if (body.interactive) {
            slot.controlled = true;
            slot.controlToken = body.controlToken;
          } else {
            delete slot.controlled;
            delete slot.controlToken;
            if (slot.idleAt !== undefined) slot.idleAt = Date.now();
          }
        }
      }
      return screen;
    });
    const screenUrl = await publishedScreenUrl(
      container,
      info,
      body.interactive ? layout.controlPort : layout.viewPort,
    );
    return c.json({
      screenUrl: screenUrlWithToken(screenUrl, body.interactive ? body.controlToken! : viewToken),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logRequestFailure(error);
    return c.json({ error: message }, 400);
  }
});

app.post("/computers/:id/terminal", async (c) => {
  const body = z
    .object({
      controlToken: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/),
      cwd: z.string().max(4096).default(""),
    })
    .parse(await c.req.json());
  try {
    const id = c.req.param("id");
    const { botId, spaceId, screenId, screenLeaseId } = identityHeaders(c);
    const { container, info } = await managedContainer(id, botId, spaceId);
    const cwd = workspaceTarget(normalizeWorkspaceRelative(body.cwd));
    const terminalToken = randomUUID();
    const layout = await withComputerScreenLock(id, async () => {
      const screen = await ensureManagedScreen(
        id,
        container,
        botId,
        screenId,
        screenLeaseId,
        false,
      );
      const result = await runContainerCommand(
        container,
        [
          "bash",
          "-c",
          terminalCommand(body.controlToken, terminalToken, cwd, undefined, screen.layout),
        ],
        { env: computerCommandEnv(screen.layout) },
      );
      if (result.code === 75) throw new TerminalControlReleasedError();
      if (result.code !== 0) throw new Error(result.stderr || "terminal failed to start");
      return screen.layout;
    });
    const screenUrl = await publishedScreenUrl(container, info, layout.controlPort);
    return c.json({ terminalUrl: screenUrlWithToken(screenUrl, terminalToken) });
  } catch (error) {
    if (error instanceof TerminalControlReleasedError) {
      return c.json({ error: "screen control is not active" }, 409);
    }
    const message = error instanceof Error ? error.message : String(error);
    logRequestFailure(error);
    return c.json({ error: message }, 400);
  }
});

class TerminalControlReleasedError extends Error {}

app.post("/computers/:id/input", async (c) => {
  const headers = identityHeaders(c);
  const id = c.req.param("id");
  const body = z
    .object({
      input: z.object({
        kind: z.enum(["key", "pointer", "clipboard"]),
        key: z.string().optional(),
        modifiers: z.array(z.string()).optional(),
        x: z.number().optional(),
        y: z.number().optional(),
        button: z.enum(["left", "right"]).optional(),
        type: z.enum(["move", "down", "up", "click"]).optional(),
        text: z.string().optional(),
      }),
      leaseId: z.string().optional(),
    })
    .parse(await c.req.json());
  const input = toSandboxInput(body.input);
  try {
    const { container, layout } = await managedScreen(
      id,
      headers.botId,
      headers.spaceId,
      headers.screenId,
      headers.screenLeaseId,
    );
    const result = await runContainerCommand(container, [
      "env",
      `DISPLAY=${layout.display}`,
      ...xdotoolCommand(input),
    ]);
    if (result.code !== 0) {
      return c.json({ ok: false, error: "input failed" }, 500);
    }
    return c.json({ ok: true, leaseId: body.leaseId ?? null });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logRequestFailure(error);
    return c.json({ ok: false, error: message }, 500);
  }
});

app.delete("/computers/:id/screen", async (c) => {
  const headers = identityHeaders(c);
  // A later exec 404 ("no such exec") is a failed stop, not a missing computer.
  let containerFound = false;
  try {
    const id = c.req.param("id");
    const { container } = await managedContainer(id, headers.botId, headers.spaceId);
    containerFound = true;
    const screenId = headers.screenId || headers.botId || id;
    const cancelRunWork = c.req.header("x-rakazo-cancel-run-work") === "1";
    const keepScreenWarm = c.req.header("x-rakazo-preserve-screen") === "1" && !cancelRunWork;
    const screenLeaseId = headers.screenLeaseId;
    await withComputerScreenLock(id, async () => {
      const info = await container.inspect();
      const assigned = currentComputerScreens(
        computerScreens,
        computerScreenBoots,
        id,
        info.State?.StartedAt,
      );
      const index = assigned ? releaseAssignedScreen(assigned, screenId, screenLeaseId) : undefined;
      if (keepScreenWarm) {
        if (assigned && index !== undefined) {
          let controlReleased = false;
          try {
            const control = await runContainerCommand(container, [
              "bash",
              "-c",
              interactiveScreenCommand(false, undefined, screenPorts(index)),
            ]);
            controlReleased = control.code === 0;
          } catch {
            // If revocation is uncertain, full teardown is safer than retaining control.
          }
          if (controlReleased) {
            completeWarmReleasedScreen(assigned, screenId, index, Date.now());
          } else {
            await teardownReleasedScreen(assigned, screenId, index, () =>
              runContainerCommand(container, [
                "bash",
                "-c",
                stopExtraScreenCommand(index, screenId),
              ]),
            );
          }
        }
      } else {
        const stop = screenReleaseStopCommand(index, {
          hasRegistry: Boolean(assigned),
          cancelRunWork,
          screenId,
        });
        if (assigned && index !== undefined) {
          await teardownReleasedScreen(
            assigned,
            screenId,
            index,
            () => runContainerCommand(container, ["bash", "-c", stop]),
            { retainBrowser: !cancelRunWork },
          );
        } else if (stop) {
          const result = await runContainerCommand(container, ["bash", "-c", stop]);
          if (result.code !== 0) {
            throw new Error(result.stderr || "computer screen failed to stop");
          }
        }
      }
      // Ordinary release retains the browser's slot; cancellation can empty the registry.
      // Keep an emptied registry. A missing one means the supervisor lost track of the
      // container, and the next screen request then resets every desktop process in it.
    });
    return c.json({ ok: true });
  } catch (error) {
    if (error instanceof ComputerIdentityError)
      return c.json({ error: "invalid computer identity" }, 403);
    if (
      !containerFound &&
      error &&
      typeof error === "object" &&
      "statusCode" in error &&
      error.statusCode === 404
    )
      return c.json({ error: "computer not found" }, 404);
    const message = error instanceof Error ? error.message : String(error);
    logRequestFailure(error);
    return c.json({ error: message || "computer screen failed to stop" }, 500);
  }
});

const KILL_WAIT_ATTEMPTS = 30;
const KILL_WAIT_MS = 1_000;

/** A container too starved to exit when asked is killed, so a stop always ends it. */
async function stopOrKill(container: Docker.Container): Promise<void> {
  try {
    await container.stop();
  } catch (error) {
    await container.kill().catch(() => undefined);
    for (let attempt = 0; attempt < KILL_WAIT_ATTEMPTS; attempt += 1) {
      if (!(await container.inspect()).State.Running) return;
      await new Promise((resolve) => setTimeout(resolve, KILL_WAIT_MS));
    }
    throw error;
  }
}

app.post("/computers/:id/stop", async (c) => {
  const id = c.req.param("id");
  const { botId, spaceId } = identityHeaders(c);
  const discard = c.req.header("x-rakazo-discard-unsaved") === "1";
  const stop = async () => {
    if (discard && c.req.raw.signal.aborted) return c.json({ error: "stop cancelled" }, 409);
    const { container, info } = await managedContainer(id, botId, spaceId);
    if (discard) {
      // A stuck screen command can hold the screen lock until the container exits.
      if (info.State.Running) await stopOrKill(container);
      clearComputerScreenRegistry(computerScreens, computerScreenBoots, id);
    } else
      await withComputerScreenLock(id, async () => {
        const info = await container.inspect();
        try {
          if (!info.State.Running) return;
          const checkpoint = await runContainerCommand(container, [
            "bash",
            "-c",
            quiesceBrowserProfilesCommand(),
          ]);
          if (checkpoint.code !== 0)
            throw new Error(checkpoint.stderr || "bot browsers failed to stop");
        } finally {
          if (info.State.Running) await stopOrKill(container);
          clearComputerScreenRegistry(computerScreens, computerScreenBoots, id);
        }
      });
    if (botId && screenNetworkMode !== "internal") {
      const reclaim = () => reclaimComputerNetwork(container, botId);
      await (discard ? reclaim() : withBotLifecycleLock(botId, reclaim)).catch((error) => {
        getLogger().error("computer network reclaim failed", error);
      });
    }
    return c.json({ ok: true });
  };
  try {
    // The API can time out before Docker finishes. Keep the next start behind the late kill.
    return await (discard && botId ? withBotLifecycleLock(botId, stop) : stop());
  } catch (error) {
    if (error instanceof ComputerIdentityError)
      return c.json({ error: "invalid computer identity" }, 403);
    if (error && typeof error === "object" && "statusCode" in error && error.statusCode === 404)
      return c.json({ error: "computer not found" }, 404);
    logRequestFailure(error);
    return c.json({ error: "computer failed to stop" }, 500);
  }
});

app.delete("/computers/:id", async (c) => {
  const id = c.req.param("id");
  const { botId, spaceId } = identityHeaders(c);
  try {
    if (!botId) throw new Error("missing computer identity");
    return await withBotLifecycleLock(botId, async () => {
      const { container } = await managedContainer(id, botId, spaceId);
      await container.remove({ force: true }).catch((error) => {
        // Already gone is deleted; any other failure may leave the computer running.
        if ((error as { statusCode?: number })?.statusCode !== 404) throw error;
      });
      forgetRemovedComputerScreens(id);
      if (screenNetworkMode !== "internal") {
        await removeBotNetwork(botId);
      }
      return c.json({ ok: true });
    });
  } catch (error) {
    if (error instanceof ComputerIdentityError)
      return c.json({ error: "invalid computer identity" }, 403);
    if ((error as { statusCode?: number })?.statusCode === 404)
      return c.json({ error: "computer not found" }, 404);
    logRequestFailure(error);
    return c.json({ error: "computer failed to delete" }, 500);
  }
});
