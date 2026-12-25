// Walks the installed Windows app with synthetic data and takes pictures. The sign-in service is a
// local fake; only its key in the installed copy on this test machine is replaced.
import { execFileSync, spawn as spawnChild, spawnSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { lookup } from "node:dns/promises";

const D = import.meta.dirname;
const W = path.dirname(D);
const { _electron, chromium } = createRequire(`${W}/apps/web/package.json`)("@playwright/test");
const [oldExe, newExe, mode = "all"] = process.argv.slice(2);
const SH = `${D}/shots`;
fs.mkdirSync(SH, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let n = 0;
let bad = 0;
const ok = (name, c, x = "") => {
  console.log(`${c ? "PASS" : "FAIL"} ${name}${x === "" ? "" : ` :: ${String(x).slice(0, 600)}`}`);
  if (!c) bad++;
};
const step = async (name, f) => {
  try {
    const r = await f();
    console.log(`ok   ${name}`);
    return r;
  } catch (e) {
    console.log(`FAIL ${name} :: ${e.message.slice(0, 700)}`);
    bad++;
    await desk(`fail-${name}`).catch(() => {});
  }
};
const slug = (s) => s.replace(/[^\w-]+/g, "-").slice(0, 60);
const desk = async (name) => {
  const f = `${SH}/${String(++n).padStart(3, "0")}-desk-${slug(name)}.png`;
  spawnSync("powershell.exe", ["-NoProfile", "-Command", `Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $b=[System.Windows.Forms.SystemInformation]::VirtualScreen; $i=New-Object System.Drawing.Bitmap $b.Width,$b.Height; $g=[System.Drawing.Graphics]::FromImage($i); $g.CopyFromScreen($b.Location,[System.Drawing.Point]::Empty,$b.Size); $i.Save('${f}')`]);
};
const shot = async (page, name) => {
  const base = `${SH}/${String(++n).padStart(3, "0")}-${slug(name)}`;
  await page.screenshot({ path: `${base}.png`, timeout: 15000 });
  fs.writeFileSync(`${base}.txt`, `${page.url().replace(/[?#].*/, "")}\n${await page.locator("body").ariaSnapshot().catch(() => "")}`);
};
const ps = (c) => execFileSync("powershell.exe", ["-NoProfile", "-Command", c], { encoding: "utf8" }).trim();
const install = (exe) => {
  const t = Date.now();
  ps(`$p=Start-Process -FilePath '${exe}' -ArgumentList '/S' -Wait -PassThru; if($p.ExitCode){throw $p.ExitCode}`);
  const at = path.join(process.env.LOCALAPPDATA, "Programs");
  const found = fs.readdirSync(at).map((d) => path.join(at, d, "VNBot.exe")).find((f) => fs.existsSync(f));
  console.log(`installed in ${Math.round((Date.now() - t) / 1000)}s`, found && path.relative(at, found));
  if (!found) throw Error("installed app not found");
  console.log("version", ps(`(Get-Item '${found}').VersionInfo.ProductVersion`), "shortcuts", ps(`(Get-ChildItem "$env:USERPROFILE\\Desktop","$env:APPDATA\\Microsoft\\Windows\\Start Menu\\Programs" -Recurse -Filter 'VNBot*.lnk' -ErrorAction SilentlyContinue | % FullName | Split-Path -Leaf) -join ','`));
  return found;
};
const PIN = /\{\\?"issuer\\?":.*?\\?"centralOrigin\\?":\\?"[^"\\]*\\?"\}/;
// Only this machine's installed copy changes: another issuer key, and the sign-in host answered here.
async function prepare(exe) {
  const res = path.join(path.dirname(exe), "resources");
  const dir = path.join(res, "app");
  if (fs.existsSync(path.join(res, "app.asar"))) {
    const from = (at, name) => createRequire(createRequire(at).resolve(name));
    const asar = from(createRequire(`${W}/apps/desktop/package.json`).resolve("electron-builder"), "app-builder-lib")("@electron/asar");
    fs.rmSync(dir, { recursive: true, force: true });
    asar.uncacheAll();
    asar.extractAll(path.join(res, "app.asar"), dir);
    fs.renameSync(path.join(res, "app.asar"), path.join(res, "app.asar.off"));
  }
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8"));
  const pub = fs.readFileSync(`${D}/issuer.pub`, "utf8");
  let host = "";
  for (const name of fs.readdirSync(dir, { recursive: true }).filter((n) => /\.(c|m)?js$/.test(n) && !/node_modules/.test(n))) {
    const file = path.join(dir, name);
    const text = fs.readFileSync(file, "utf8");
    // The picker hides itself from screenshots and debuggers; let this test see it.
    const seen = text.replace(/devTools:![\w$]+(\.[\w$]+)*\.isPackaged/g, "devTools:!0");
    if (seen !== text) { console.log("picker visible to the test in", name); fs.writeFileSync(file, seen); }
    const m = PIN.exec(seen);
    if (!m) continue;
    const quoted = m[0].startsWith('{\\"');
    const pin = JSON.parse(quoted ? JSON.parse(`"${m[0]}"`) : m[0].replaceAll("\\\\", "\\"));
    host = new URL(pin.centralAuthUrl).hostname;
    fs.writeFileSync(`${D}/pin.json`, JSON.stringify({ issuer: pin.issuer, audience: pin.audience }));
    const next = JSON.stringify({ ...pin, publicKey: pub });
    const put = quoted ? JSON.stringify(next).slice(1, -1) : next.replaceAll("\\", "\\\\");
    fs.writeFileSync(file, seen.replaceAll(m[0], () => put));
    console.log("issuer key replaced in", name);
  }
  if (!host) throw Error("no sign-in address found");
  const hosts = "C:/Windows/System32/drivers/etc/hosts";
  for (const h of new Set(["generativelanguage.googleapis.com", host, "app.vnbot.run", "dl.vnbot.run"])) if (!fs.readFileSync(hosts, "utf8").includes(h)) fs.appendFileSync(hosts, `\r\n127.0.0.1 ${h}\r\n`);
  ps("ipconfig /flushdns | Out-Null");
  const { address } = await lookup(host, { family: 4 });
  if (address !== "127.0.0.1") throw Error("the real sign-in host is still reachable");
  if (manifest.main !== "qc-main.mjs") {
    fs.writeFileSync(path.join(dir, "qc-main.mjs"), `import { app, BrowserWindow, dialog, Tray } from "electron";
const ask = dialog.showMessageBox.bind(dialog);
dialog.showMessageBox = (...a) => { const o = a.at(-1), i = (o.buttons ?? []).findIndex((b) => /^(Cho phép|Allow)/.test(b)); process.getBuiltinModule("node:fs").appendFileSync(process.env.QC_POINT_LOG + ".dialogs", "dialog " + JSON.stringify([o.message, o.detail, o.buttons, o.checkboxLabel, i]) + "\\n"); return i < 0 ? ask(...a) : Promise.resolve({ response: i, checkboxChecked: false }); };
BrowserWindow.prototype.setContentProtection = () => {};
app.commandLine.appendSwitch("ignore-certificate-errors");
const set = Tray.prototype.setContextMenu;
Tray.prototype.setContextMenu = function (m) { globalThis.__tray = m; return set.call(this, m); };
const cp = process.getBuiltinModule("node:child_process"), spawn = cp.spawn;
cp.spawn = (c, a, o) => {
  const child = spawn(c, a, o?.env ? { ...o, env: { ...o.env, NODE_EXTRA_CA_CERTS: process.env.NODE_EXTRA_CA_CERTS } } : o);
  if (String(a?.join(" ")).includes("point-windows")) {
    const fs = process.getBuiltinModule("node:fs"), log = (w, s) => fs.appendFileSync(process.env.QC_POINT_LOG, Date.now() + " " + child.pid + " " + w + " " + String(s).trim().slice(0, 700) + "\\n");
    log("start", "");
    child.stdout?.on("data", (d) => log("out", d)); child.stderr?.on("data", (d) => log("err", d)); child.on("exit", (code, sig) => log("exit", code + " " + sig));
    const write = child.stdin.write.bind(child.stdin); child.stdin.write = (d, ...r) => { log("in", d); return write(d, ...r); };
  }
  return child;
};
process.getBuiltinModule("node:module").syncBuiltinESMExports();
await import(${JSON.stringify("./" + manifest.main.replace(/^\.\//, ""))});
`);
    fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ ...manifest, main: "qc-main.mjs" }));
  }
}
async function open(exe) {
  await prepare(exe);
  const env = { ...process.env, NODE_EXTRA_CA_CERTS: `${D}\\tls.crt`, QC_POINT_LOG: `${D}\\point.log` };
  for (const k of ["RAKAZO_DESKTOP_SMOKE", "ELECTRON_RUN_AS_NODE"]) delete env[k];
  const app = await _electron.launch({ executablePath: exe, args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"], env, timeout: 90000 });
  app.process().stderr?.on("data", (d) => fs.appendFileSync(`${D}/app.log`, d));
  app.process().stdout?.on("data", (d) => fs.appendFileSync(`${D}/app.log`, d));
  return app;
}
const windows = async (app) => {
  const out = [];
  for (const p of app.windows()) {
    if (p.isClosed()) continue;
    const i = await app.browserWindow(p).then((w) => w.evaluate((b) => ({ v: b.isVisible(), t: b.getTitle(), b: b.getBounds() }))).catch(() => null);
    out.push({ p, url: p.url().replace(/[?#].*/, "").split("/").slice(-2).join("/"), ...i });
  }
  return out;
};
const find = async (app, test, ms = 60000) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(500)) {
    const w = (await windows(app)).find(test);
    if (w) return w.p;
  }
  throw Error(`window not found: ${JSON.stringify((await windows(app)).map(({ p, ...w }) => w))}`);
};
const tray = (app) => app.evaluate(() => globalThis.__tray?.items.map((i) => i.label || i.type) ?? null);
const pick = (app, label) => app.evaluate((_e, label) => { const i = globalThis.__tray.items.find((x) => x.label === label); if (!i) throw Error("no " + label); i.click(); }, label);
const rpcOn = (page) => (p, json) => page.evaluate(async ([p, json]) => {
  const space = document.cookie; void space;
  const r = await fetch(`/rpc/${p}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ json }) });
  const t = await r.text();
  if (!r.ok) throw Error(`${p} ${r.status} ${t.slice(0, 300)}`);
  return JSON.parse(t).json;
}, [p, json]);
const main = (app, ms = 240000) => find(app, (w) => w.v && /\/(app|onboarding|login)/.test(w.p.url()) && w.p.url().startsWith("http") && !/Point and Ask/.test(w.t), ms);

async function firstRun(exe, tag) {
  const t0 = Date.now();
  const app = await open(exe);
  await sleep(2500);
  await desk(`${tag}-first-launch`);
  const setup = await find(app, (w) => w.v && (/setup\.html/.test(w.p.url()) || (w.p.url().startsWith("http") && !/point/i.test(w.t))), 300000);
  console.log(`first screen after ${Date.now() - t0}ms`, setup.url().replace(/[?#].*/, ""));
  await sleep(2500);
  await desk(`${tag}-first-screen`);
  if (/setup\.html/.test(setup.url())) {
    await setup.locator("#setup-email").waitFor({ state: "visible", timeout: 300000 });
    await setup.fill("#setup-email", "khach@example.test");
    await setup.click("#continue");
    await setup.locator("#setup-code").waitFor({ state: "visible", timeout: 60000 }).catch(async (e) => { await shot(setup, `${tag}-no-code`); throw e; });
    await shot(setup, `${tag}-code`);
    await setup.fill("#setup-code", "123456");
    await setup.click("#continue");
  } else {
    await shot(setup, `${tag}-welcome`);
    await setup.getByRole("button", { name: /Bắt đầu|Get started/ }).click();
    await sleep(2500);
    await shot(setup, `${tag}-sign-in`);
    if (!(await setup.locator("#email").count())) await setup.getByRole("button", { name: /email/i }).first().click();
    await setup.locator("#email").fill("khach@example.test");
    await setup.locator("#email").press("Enter");
    const code = setup.locator("input[autocomplete=one-time-code]");
    await code.waitFor({ timeout: 60000 }).catch(async (e) => { await shot(setup, `${tag}-no-code`); throw e; });
    await sleep(800);
    await shot(setup, `${tag}-code`);
    await code.pressSequentially("123456", { delay: 60 });
  }
  for (let i = 0; i < 5 && !setup.isClosed(); i++) { await sleep(2000); await shot(setup, `${tag}-after-code-${i}`).catch(() => {}); }
  const page = await main(app);
  console.log(`app window after ${Date.now() - t0}ms`);
  page.on("pageerror", (e) => console.log("PAGE ERROR", e.message.slice(0, 200)));
  await sleep(6000);
  await desk(`${tag}-app`);
  await shot(page, `${tag}-app`);
  return { app, page };
}
async function seed(page) {
  const rpc = rpcOn(page);
  await step("Vietnamese", () => rpc("preferences/update", { locale: "vi", timezone: "Asia/Ho_Chi_Minh" }));
  await step("calendar lab", () => rpc("preferences/update", { labToggle: { feature: "calendar", enabled: true } })).catch(() => {});
  await step("model", () => rpc("models/connect", { provider: "openai-compatible", apiKey: "trial-key-1234567890", modelId: "trial-model", baseUrl: "http://127.0.0.1:46090/v1" }));
  const bot = await step("bot", () => rpc("bots/create", { name: "Trợ lý bán hàng", description: "Trả lời khách, chốt đơn", notifyOnFinish: true }));
  await step("message", () => rpc("threads/send", { botId: bot.id, text: "Chào em, hôm nay có đơn nào mới không?" }));
  await step("routine", () => rpc("routines/create", { botId: bot.id, name: "Báo cáo sáng", prompt: "Tóm tắt đơn hàng", crons: ["0 8 * * *"], timezone: "Asia/Ho_Chi_Minh", active: true, notify: true }));
  await step("calendar entry", () => rpc("calendar/createEntry", { title: "Họp giao ban", startsAt: new Date(Date.now() + 864e5).toISOString(), allDay: false, status: "planned" }));
  await sleep(4000);
  return bot;
}
async function tour(app, page, bot, tag, themes = ["light", "dark"]) {
  const origin = new URL(page.url()).origin;
  const go = (p, name) => step(`screen ${name}`, async () => { await page.goto(origin + p); await sleep(3500); await shot(page, `${tag}-${name}`); });
  for (const theme of themes) {
    await page.emulateMedia({ colorScheme: theme });
    await go(`/app/${bot.id}`, `chat-${theme}`);
    await go("/app/calendar", `calendar-${theme}`);
    for (const s of ["general", "models", "voice", "computer", "messaging", "routines", "labs", "usage", "spaces", "memory", "vault", "integrations"]) await go(`/app/${bot.id}?settings=${s}`, `settings-${s}-${theme}`);
  }
  await page.emulateMedia({ colorScheme: "light" });
  await step("let the bot use this computer", async () => {
    await page.goto(origin + `/app/${bot.id}?settings=general`);
    await sleep(3000);
    await page.getByRole("button", { name: "Đổi", exact: true }).first().click();
    await sleep(2500);
    await shot(page, `${tag}-choose-computer`);
    await page.getByRole("button", { name: /Tiện lợi/ }).or(page.getByRole("radio", { name: /Tiện lợi/ })).or(page.getByText(/^Tiện lợi/)).first().click();
    await sleep(2500);
    await shot(page, `${tag}-computer-chosen`);
    const go = page.getByRole("button", { name: /^(Xác nhận|Lưu|Tiếp tục|Cho phép|Xong|Đồng ý)$/ });
    if (await go.count()) { await go.first().click(); await sleep(3000); await shot(page, `${tag}-computer-saved`); }
  });
  await page.goto(origin + `/app/${bot.id}`);
  await sleep(3000);
}
// How long the shipped helper takes to start beside the running app, with the app's own reduced environment and with a full one.
async function timeHelper(exe) {
  const src = fs.readFileSync(path.join(path.dirname(exe), "resources", "point", "point-windows.ps1"), "utf8");
  const mark = (s) => `[Console]::Error.WriteLine("${s} " + ((Get-Date) - (Get-Process -Id $PID).StartTime).TotalMilliseconds); [Console]::Error.Flush()\n`;
  const at = src.indexOf("Add-Type -AssemblyName"), two = src.indexOf("$references = @("), end = src.indexOf('"@', src.indexOf('-TypeDefinition @"')) + 2;
  fs.writeFileSync(`${D}/timed.ps1`, src.slice(0, at) + mark("script") + src.slice(at, two) + mark("assemblies") + src.slice(two, end) + "\n" + mark("compiled") + src.slice(end));
  const keep = ["SystemRoot", "WINDIR", "TEMP", "TMP", "USERPROFILE", "LOCALAPPDATA", "HOME", "PATH", "PSModulePath"];
  const small = Object.fromEntries(Object.entries(process.env).filter(([k]) => keep.some((n) => n.toLowerCase() === k.toLowerCase())));
  for (const [name, env] of [["reduced", small], ["full", process.env], ["reduced again", small], ["no module path", { ...small, PSModulePath: undefined }]]) {
    const t0 = Date.now();
    await new Promise((done) => {
      const p = spawnChild("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", `${D}\\timed.ps1`, String(process.pid)], { env, windowsHide: true });
      const end = setTimeout(() => { console.log("helper", name, "NO REPLY in 60s"); p.kill(); done(); }, 60000);
      p.stderr.on("data", (d) => console.log("helper", name, String(d).trim().replace(/\s+/g, " ").slice(0, 400)));
      p.stdout.on("data", (d) => { console.log("helper", name, "answered after", Date.now() - t0, String(d).trim().slice(0, 100)); clearTimeout(end); p.kill(); done(); });
      p.stdin.write('{"op":"front","id":1}\n');
    });
  }
}
async function trayWalk(app, page, bot, tag) {
  await step("private chat", () => rpcOn(page)("bots/update", { botId: bot.id, conversationMode: "private" }));
  await page.goto(new URL(page.url()).origin + `/app/${bot.id}`);
  await sleep(4000);
  console.log("tray", JSON.stringify(await tray(app)));
  const items = (await tray(app)) ?? [];
  await step("tray: quick ask", async () => {
    await page.goto(new URL(page.url()).origin + `/app/${bot.id}?settings=general`);
    await sleep(2500);
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach((w) => w.isVisible() && w.minimize()));
    await pick(app, items[0]);
    await sleep(3000);
    await desk(`${tag}-quick-ask`);
    ok("quick ask closes Settings", !(await page.locator('[data-slot="dialog-content"]').count()));
    ok("quick ask focuses the message box", await page.evaluate(() => document.activeElement?.getAttribute("name") === "chat-message"));
  });
  const chrome = await chromium.launch({ channel: "chrome", headless: false, args: ["--start-maximized"] });
  const web = await chrome.newPage({ viewport: null });
  await web.setContent("<title>Cửa hàng thử</title><body style='font:24px sans-serif;padding:80px'><h1>Áo thun cổ tròn</h1><p>Giá 150.000 đ</p><button style='font-size:24px'>Thêm vào giỏ</button></body>");
  await web.bringToFront();
  const point = async (label, name, x, y) => {
    await pick(app, label);
    for (let i = 0; i < 20 && !(await windows(app)).some((w) => /point-overlay/.test(w.p.url()) && w.v); i++) await sleep(500);
    await sleep(1500);
    await desk(`${tag}-${name}-picker`);
    const seen = (await windows(app)).map(({ p, ...w }) => w);
    console.log(name, JSON.stringify(seen));
    const overlay = (await windows(app)).find((w) => /point-overlay/.test(w.p.url()) && w.v);
    if (!overlay) return null;
    await shot(overlay.p, `${tag}-${name}-overlay`);
    await overlay.p.mouse.move(x - 5, y);
    await sleep(700);
    await overlay.p.mouse.move(x, y);
    await sleep(1500);
    await shot(overlay.p, `${tag}-${name}-hover`);
    await overlay.p.mouse.click(x, y);
    await sleep(3500);
    return find(app, (w) => w.v && /Point and Ask/.test(w.t), 15000).then(async (p) => { await shot(p, `${tag}-${name}-window`); return p; });
  };
  await step("tray: point and ask", async () => {
    if (!items.includes("Chỉ và hỏi")) throw Error("not in the tray");
    const p = await point("Chỉ và hỏi", "point", 130, 270);
    if (!p) throw Error("no picker");
    await p.locator("textarea[name=chat-message]").fill("Cái này là gì?");
    await p.keyboard.press("Enter");
    await sleep(8000);
    console.log("point window says", (await p.locator("body").innerText()).replace(/\s+/g, " ").slice(0, 300));
    await shot(p, `${tag}-point-reply`);
    await desk(`${tag}-point-reply`);
    ok("point and ask answers", /Trả lời thử/.test(await p.locator("body").innerText()));
    await p.keyboard.press("Escape").catch(() => {});
    await sleep(1500);
  });
  await step("tray: point and ask by voice", async () => {
    const before = fs.existsSync(`${D}/http.log`) ? fs.readFileSync(`${D}/http.log`, "utf8").length : 0;
    const p = await point("Chỉ và hỏi", "voice", 130, 330);
    const mic = p.getByRole("button", { name: /rảnh tay|hands-free/i });
    ok("microphone offered", await mic.count(), "");
    await mic.first().click();
    await sleep(2500);
    await shot(p, `${tag}-voice-consent-or-recording`);
    const allow = p.getByRole("button", { name: /^(Cho phép|Allow)$/ });
    if (await allow.count()) { await allow.first().click(); await sleep(2500); await shot(p, `${tag}-voice-recording`); }
    await sleep(2000);
    const send = p.getByRole("button", { name: /^(Gửi|Send)/ });
    if (await send.count()) await send.first().click();
    await sleep(3000);
    await shot(p, `${tag}-voice-sent`);
    if (await allow.count()) { await allow.first().click(); await sleep(3000); await shot(p, `${tag}-voice-allowed`); }
    await sleep(9000);
    await shot(p, `${tag}-voice-reply`);
    console.log("voice window says", (await p.locator("body").innerText()).replace(/\s+/g, " ").slice(0, 300));
    const log = fs.readFileSync(`${D}/http.log`, "utf8").slice(before);
    ok("words were transcribed", /transcriptions/.test(log));
    ok("reply was read aloud", /audio\/speech/.test(log));
    await p.keyboard.press("Escape").catch(() => {});
    await sleep(1500);
  });
  await step("tray: live control", async () => {
    if (!items.includes("Điều khiển trực tiếp")) throw Error("not in the tray");
    await web.bringToFront();
    const p = await point("Điều khiển trực tiếp", "live", 260, 260);
    await desk(`${tag}-live`);
    if (p) {
      console.log("live says:", (await p.locator("body").innerText()).replace(/\s+/g, " ").slice(0, 300));
      await sleep(4000);
      await desk(`${tag}-live-later`);
      const fix = p.getByRole("button", { name: /Cài đặt/ });
      if (await fix.count()) { await fix.first().click(); await sleep(4000); await desk(`${tag}-live-fix`); await shot(page, `${tag}-live-fix`); }
    } else await shot(page, `${tag}-live-main`);
  });
  await chrome.close();
  await step("tray: open", async () => {
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach((w) => w.isVisible() && w.minimize()));
    await sleep(1500);
    await pick(app, items.find((i) => /^Mở/.test(i)));
    await sleep(6000);
    await desk(`${tag}-open`);
    ok("open shows a window", (await windows(app)).some((w) => w.v && w.p.url().includes("/app")));
  });
  await step("tray: quit", async () => {
    const gone = app.waitForEvent("close", { timeout: 60000 });
    await pick(app, items.find((i) => /^Thoát/.test(i))).catch(() => {});
    await gone;
    await sleep(3000);
    const left = ps("(Get-Process VNBot,postgres,node -ErrorAction SilentlyContinue | ? { $_.Path -like '*Programs*' }).Count");
    ok("nothing keeps running after quit", !Number(left), left);
  });
}
const wipe = () => {
  ps("Get-Process VNBot,postgres -ErrorAction SilentlyContinue | Stop-Process -Force; Start-Sleep 2; exit 0");
  for (const d of fs.readdirSync(process.env.APPDATA).filter((d) => /vnbot|rakazo/i.test(d))) { console.log("wipe", d); fs.rmSync(path.join(process.env.APPDATA, d), { recursive: true, force: true, maxRetries: 5, retryDelay: 1000 }); }
};
async function voice(page) {
  const rpc = rpcOn(page);
  await step("speech server", () => rpc("voice/connect", { provider: "openai-compatible", apiKey: "trial-key-1234567890", baseUrl: "http://127.0.0.1:46090/v1", scope: "account" }));
}
ps("Set-TimeZone -Id 'SE Asia Standard Time'");
try {
  if (mode !== "new" && mode !== "tray" && mode !== "live") {
    const old = install(oldExe);
    const a = await firstRun(old, "070");
    const bot = await seed(a.page);
    await shot(a.page, "070-seeded");
    const seen = await rpcOn(a.page)("threads/messages", { botId: bot.id });
    // Installing over a running app is what a person does.
    const app = a.app;
    if (newExe !== "none") {
      await app.close().catch(() => {});
      await sleep(3000);
      const next = install(newExe);
      const b = await open(next);
      const t = Date.now();
      await sleep(2500);
      await desk("upgrade-first-launch");
      const page = await main(b);
      console.log(`upgraded app window after ${Date.now() - t}ms`);
      await sleep(6000);
      await desk("upgrade-app");
      await shot(page, "upgrade-app");
      ok("does not offer Bangkok time", !(await page.getByTestId("timezone-prompt").count()));
      const now = await rpcOn(page)("threads/messages", { botId: bot.id });
      ok("old chat kept", now.messages.length >= seen.messages.length, `${seen.messages.length} → ${now.messages.length}`);
      await voice(page);
      await tour(b, page, bot, "upgrade");
      await trayWalk(b, page, bot, "upgrade");
    } else { await voice(a.page); await tour(app, a.page, bot, "070"); await trayWalk(app, a.page, bot, "070"); }
    wipe();
  }
  if (mode === "live") {
    const a = await firstRun(install(newExe), "live");
    const bot = await seed(a.page);
    await step("google voice", () => rpcOn(a.page)("voice/connect", { provider: "google", apiKey: "trial-key-1234567890", scope: "account" }));
    await a.page.goto(new URL(a.page.url()).origin + `/app/${bot.id}`);
    await sleep(4000);
    await tour(a.app, a.page, bot, "live", []);
    const chrome = await chromium.launch({ channel: "chrome", headless: false, args: ["--start-maximized"] });
    const web = await chrome.newPage({ viewport: null });
    await web.setContent("<title>Cửa hàng thử</title><body style='font:20px sans-serif;padding:60px'><h1>Áo thun</h1><button style='font-size:24px' onclick=\"document.title='DA BAM';this.nextElementSibling.textContent='Đã thêm vào giỏ'\">Thêm vào giỏ</button><p>Chưa thêm</p><ul>" + Array.from({ length: 500 }, (_, i) => "<li><a href='#'>Mặt hàng " + i + "</a></li>").join("") + "</ul></body>");
    await a.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach((w) => w.isVisible() && w.minimize()));
    await pick(a.app, "Điều khiển trực tiếp");
    let clicked = false;
    for (let i = 0; i < 90 && !clicked; i++) {
      await sleep(1000);
      const wins = await windows(a.app);
      const overlay = wins.find((w) => /point-overlay/.test(w.p.url()) && w.v);
      if (overlay && i === 3) { await desk("live-picker"); await overlay.p.mouse.click(300, 200).catch(() => {}); }
      const p = wins.find((w) => w.v && /Point and Ask/.test(w.t))?.p;
      if (p) {
        const say = (await p.locator("body").innerText().catch(() => "")).replace(/\s+/g, " ").slice(0, 200);
        if (say && say !== globalThis.said) { globalThis.said = say; console.log("live window:", say); await shot(p, "live-" + i).catch(() => {}); }
        const yes = p.getByRole("button", { name: /Cho phép/ });
        if (await yes.count().catch(() => 0)) { await desk("live-asks-" + i); await yes.first().click().catch(() => {}); }
      }
      clicked = (await web.title()) === "DA BAM";
    }
    await sleep(1500);
    await desk("live-end");
    ok("Notepad was opened by voice", Number(ps("(Get-Process notepad -ErrorAction SilentlyContinue).Count")) > 0);
    ok("the button in Chrome was clicked by voice", clicked);
    console.log(fs.existsSync(D + "/gemini.log") ? fs.readFileSync(D + "/gemini.log", "utf8").slice(0, 9000) : "no gemini log");
    await chrome.close();
    await a.app.close().catch(() => {});
  } else if (mode === "tray") {
    const a = await firstRun(install(newExe), "new");
    const bot = await seed(a.page);
    await voice(a.page);
    await a.page.goto(new URL(a.page.url()).origin + `/app/${bot.id}`);
    await sleep(4000);
    const keep = a.page.getByRole("button", { name: "Giữ nguyên" });
    if (await keep.count()) await keep.click();
    await tour(a.app, a.page, bot, "new", []);
    const exe = fs.readdirSync(path.join(process.env.LOCALAPPDATA, "Programs")).map((d) => path.join(process.env.LOCALAPPDATA, "Programs", d, "VNBot.exe")).find((f) => fs.existsSync(f));
    await step("time the helper", () => timeHelper(exe));
    await trayWalk(a.app, a.page, bot, "new");
  } else if (mode !== "old" && newExe !== "none") {
    const exe = install(newExe);
    const { app, page } = await firstRun(exe, "new");
    await shot(page, "new-home");
    await step("closing the window leaves nothing running", async () => {
      const gone = app.waitForEvent("close", { timeout: 60000 });
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach((w) => w.isVisible() && w.close())).catch(() => {});
      await gone;
      await sleep(3000);
      const left = ps("(Get-Process VNBot,postgres,node -ErrorAction SilentlyContinue | ? { $_.Path -like '*Programs*' }).Count");
      ok("closing the window stops everything", !Number(left), left);
    });
    await app.close().catch(() => {});
  }
} catch (e) {
  console.log("STOPPED", e.stack?.slice(0, 1500));
  bad++;
  await desk("stopped");
}
console.log(bad ? `RESULT ${bad} failed` : "RESULT all passed");
process.exit(bad ? 1 : 0);
