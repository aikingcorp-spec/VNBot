import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";

function feedName(name) {
  return name === "app-update.yml" || /^latest.*\.ya?ml$/.test(name);
}

async function collectFeeds(directory, found) {
  const entries = await readdir(directory, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      await collectFeeds(full, found);
      continue;
    }
    if (feedName(entry.name)) found.push(full);
  }
}

const updateFeeds = [
  { extension: ".exe", name: "latest.yml", resources: "win-unpacked/resources" },
  {
    extension: ".zip",
    name: "latest-mac.yml",
    resources: "mac-universal/VNBot.app/Contents/Resources",
  },
  { extension: ".AppImage", name: "latest-linux.yml", resources: "linux-unpacked/resources" },
];

async function verifyUpdateFeed(outDir, { name, resources, extension }, version, hashes) {
  const { parse } = createRequire(new URL("../../apps/desktop/package.json", import.meta.url))(
    "yaml",
  );
  const feed = parse(await readFile(path.join(outDir, name), "utf8"));
  if (
    !version ||
    feed?.version !== version ||
    !Array.isArray(feed.files) ||
    !feed.files.some(
      (file) => typeof file?.url === "string" && path.extname(file.url) === extension,
    ) ||
    !feed.files.some((file) => file?.url === feed.path) ||
    !hashes.has(feed.path) ||
    hashes.get(feed.path) !== feed.sha512 ||
    feed.files.some((file) => !hashes.has(file?.url) || hashes.get(file.url) !== file.sha512)
  ) {
    throw new Error("Production update feed does not match the packaged version and installers.");
  }
  const updater = parse(await readFile(path.join(outDir, resources, "app-update.yml"), "utf8"));
  if (updater?.provider !== "generic" || updater.url !== "https://dl.vnbot.run/desktop/") {
    throw new Error("Unexpected embedded VNBot update feed.");
  }
}

export async function verifyInstallers({
  outDir,
  extensions,
  checksumPath,
  channel = "staging",
  version,
}) {
  const names = (await readdir(outDir, { withFileTypes: true }))
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name);
  const chosen = [];
  let feed;
  if (channel === "production") {
    const feeds = names.filter((name) => /^latest.*\.yml$/.test(name));
    feed = updateFeeds.find(({ extension }) => extensions.includes(extension));
    if (!feed || feeds.length !== 1 || feeds[0] !== feed.name)
      throw new Error("Expected the platform update feed.");
    chosen.push(...feeds, ...names.filter((name) => name.endsWith(".blockmap")));
  } else {
    const feeds = [];
    await collectFeeds(outDir, feeds);
    if (feeds.length) throw new Error(`Update feed files are present: ${feeds.join(", ")}`);
  }
  for (const extension of extensions) {
    const matches = names.filter((name) => name.endsWith(extension));
    if (matches.length !== 1) {
      throw new Error(
        `Expected one ${extension} installer in ${outDir}, found ${matches.length}: ${matches.join(", ")}`,
      );
    }
    chosen.push(matches[0]);
    // Signed releases carry additional files that unsigned candidates omit.
    if (feed && extension === ".AppImage" && names.includes(`${matches[0]}.sig`))
      chosen.push(`${matches[0]}.sig`);
  }
  const serverBundle = `rakazo-server-darwin-arm64-${version}.tar.xz`;
  if (feed?.extension === ".zip" && names.includes(serverBundle)) chosen.push(serverBundle);
  const hashes = new Map();
  const lines = [];
  for (const name of [...chosen].sort()) {
    const hash = createHash("sha256");
    const updateHash =
      feed && extensions.includes(path.extname(name)) ? createHash("sha512") : undefined;
    for await (const chunk of createReadStream(path.join(outDir, name))) {
      hash.update(chunk);
      updateHash?.update(chunk);
    }
    if (updateHash) hashes.set(name, updateHash.digest("base64"));
    lines.push(`${hash.digest("hex")}  ${name}`);
  }
  if (feed) await verifyUpdateFeed(outDir, feed, version, hashes);
  const body = `${lines.join("\n")}\n`;
  await mkdir(path.dirname(checksumPath), { recursive: true });
  await writeFile(checksumPath, body);
  return body;
}
