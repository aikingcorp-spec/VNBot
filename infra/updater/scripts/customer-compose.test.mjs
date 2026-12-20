import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { parse } from "yaml";
import { customerCompose } from "./customer-compose.mjs";
import { resolveCustomerRelease } from "./server-release.mjs";

const digest = `sha256:${"a".repeat(64)}`;
const image = (role) => `ghcr.io/aikingcorp-spec/vnbot/${role}@${digest}`;
const release = customerCompose(image("app"), image("computer"));
const { services } = parse(release);

test("the public domain serves the web app and only the supervisor sees Docker", () => {
  assert.deepEqual(
    Object.keys(services).filter((name) => services[name].ports),
    ["https"],
  );
  assert.equal(services.api.environment.SIGNUP_ALLOWLIST.includes("VNBOT_OWNER_EMAIL"), true);
  assert.equal(services.api.environment.AUTH_PASSWORD_ENABLED, "false");
  assert.equal(services.api.environment.AUTH_EMAIL_CODE_ONLY, "true");
  assert.deepEqual(
    Object.keys(services).filter((name) =>
      services[name].volumes?.some((v) => v.includes("/var/run/docker.sock")),
    ),
    ["supervisor"],
  );
  for (const [name, service] of Object.entries(services)) {
    assert.ok(!service.build);
    if (name !== "keys") assert.ok(!service.volumes?.some((v) => v.startsWith("key-seed:")));
    if (["api", "worker", "web", "supervisor"].includes(name)) {
      assert.ok(!service.volumes.some((v) => v.startsWith("key-owner:")));
    }
  }
});

test("recreating the installer preserves keys and detects a mismatched backup", (t) => {
  const root = mkdtempSync(join(tmpdir(), "vnbot-keys-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const mount of services.keys.volumes) mkdirSync(join(root, mount.split("/").pop()));
  const run = () =>
    execFileSync(process.execPath, [...services.keys.command.slice(1), root], { stdio: "pipe" });
  run();
  const auth = readFileSync(join(root, "auth/value"), "utf8");
  assert.match(auth, /^[a-f0-9]{64}$/);
  assert.notEqual(auth, readFileSync(join(root, "encryption/value"), "utf8"));
  run();
  assert.equal(readFileSync(join(root, "auth/value"), "utf8"), auth);
  rmSync(join(root, "seed/value"));
  assert.throws(run, /Restore the VNBot key-seed volume/);
});

test("Hostinger receives the same public file and referral code only after anonymous manifest checks", async () => {
  const url = "https://dl.vnbot.run/server/v0.6.0/docker-compose.yml";
  const scriptUrl = new URL("computer-network.sh", url).href;
  const script = readFileSync(
    new URL("../../compose/restrict-computer-egress.sh", import.meta.url),
  );
  const request = async (input, options) => {
    const { href, hostname, pathname } = new URL(input);
    if (href === url) return new Response(release);
    if (href === scriptUrl) {
      assert.equal(options.redirect, "error");
      return new Response(script);
    }
    assert.equal(hostname, "ghcr.io");
    if (pathname === "/token") return Response.json({ token: "fixture" });
    assert.ok(pathname.endsWith(`/manifests/${digest}`));
    return Response.json(
      {
        manifests: ["amd64", "arm64"].map((architecture) => ({
          platform: { os: "linux", architecture },
        })),
      },
      { headers: { "docker-content-digest": digest } },
    );
  };
  for (const response of [new Response(null, { status: 404 }), new Response("wrong file")]) {
    await assert.rejects(
      resolveCustomerRelease(url, (input, options) =>
        String(input) === scriptUrl ? response : request(input, options),
      ),
      /computer-network.sh/,
    );
  }
  const { compose, deploy, firewall, firewallSha256, composeSha256 } = await resolveCustomerRelease(
    url,
    request,
  );
  assert.equal(firewall, scriptUrl);
  assert.equal(firewallSha256, createHash("sha256").update(script).digest("hex"));
  assert.equal(composeSha256, createHash("sha256").update(release).digest("hex"));
  assert.equal(compose, url);
  assert.equal(new URL(deploy).searchParams.get("compose_url"), url);
  assert.equal(new URL(deploy).searchParams.get("REFERRALCODE"), "SLJAIKINGASO");
  await assert.rejects(
    resolveCustomerRelease(url, async (input) =>
      String(input) === url ? new Response(release) : new Response(null, { status: 401 }),
    ),
    /Anonymous image access denied/,
  );
});

test("rejects other projects in the publisher organization before contacting GHCR", async () => {
  const url = "https://dl.vnbot.run/server/v0.7.0/docker-compose.yml";
  await assert.rejects(
    resolveCustomerRelease(url, async (input) => {
      assert.equal(String(input), url);
      return new Response(release.replaceAll("aikingcorp-spec/vnbot/", "aikingcorp-spec/other/"));
    }),
    /Expected AIKING app release image/,
  );
});

test("a candidate needs verified digests for all images before contacting the registry", () => {
  for (const updater of [undefined, "candidate-123", "sha256:bad"]) {
    assert.throws(
      () =>
        execFileSync(
          process.execPath,
          [
            join(import.meta.dirname, "package-customer-release.mjs"),
            "aikingcorp-spec/vnbot",
            "candidate-123",
            "unused",
          ],
          {
            stdio: "pipe",
            env: { CANDIDATE_DIGESTS: JSON.stringify({ app: digest, computer: digest, updater }) },
          },
        ),
      /Missing verified candidate digest/,
    );
  }
});

test("every network a customer service joins is declared in the release", () => {
  const { networks = {} } = parse(release);
  for (const [name, service] of Object.entries(services)) {
    const joined = Array.isArray(service.networks)
      ? service.networks
      : Object.keys(service.networks ?? {});
    for (const network of joined)
      assert.ok(network in networks, `${name} joins undeclared network ${network}`);
  }
});
