const { existsSync } = require("node:fs");
const { readdir, readFile } = require("node:fs/promises");
const path = require("node:path");

const DEBUG_OR_SOURCE_MAP = /\.(?:map|d\.[cm]?ts|pdb|dSYM)$/i;

/** Fails when source maps or debug/type files slip into the packaged resources or app.asar. */
function isForbiddenPackagedFile(relativePath) {
  const normalized = relativePath.replaceAll("\\", "/");
  return (
    DEBUG_OR_SOURCE_MAP.test(normalized) ||
    normalized.split("/").some((segment) => segment.endsWith(".dSYM"))
  );
}

function readAsarFilePaths(asarBuffer) {
  if (asarBuffer.length < 16) throw new Error("Invalid app.asar header.");
  const headerSize = asarBuffer.readUInt32LE(12);
  const header = JSON.parse(asarBuffer.subarray(16, 16 + headerSize).toString("utf8"));
  const files = [];
  const walk = (node, prefix) => {
    if (node && typeof node === "object" && node.files && typeof node.files === "object") {
      for (const [name, child] of Object.entries(node.files)) {
        walk(child, prefix ? `${prefix}/${name}` : name);
      }
      return;
    }
    if (prefix) files.push(prefix);
  };
  walk(header, "");
  return files;
}

async function collectForbiddenOnDisk(root, base = root, found = []) {
  if (!existsSync(root)) return found;
  for (const entry of await readdir(root, { withFileTypes: true })) {
    const full = path.join(root, entry.name);
    const relative = path.relative(base, full);
    if (isForbiddenPackagedFile(relative)) {
      found.push(relative.replaceAll("\\", "/"));
      continue;
    }
    if (entry.isDirectory()) {
      await collectForbiddenOnDisk(full, base, found);
    }
  }
  return found;
}

async function verifyPackagedResources(resourcesDir) {
  const violations = [];
  for (const subtree of ["web", "native", "app.asar.unpacked"]) {
    const dir = path.join(resourcesDir, subtree);
    for (const file of await collectForbiddenOnDisk(dir)) {
      violations.push(`${subtree}/${file}`);
    }
  }
  const asarFile = path.join(resourcesDir, "app.asar");
  if (existsSync(asarFile)) {
    const buffer = await readFile(asarFile);
    for (const file of readAsarFilePaths(buffer)) {
      if (isForbiddenPackagedFile(file)) violations.push(`app.asar/${file}`);
    }
  }
  if (violations.length > 0) {
    const preview = violations.slice(0, 10).join("\n");
    const extra = violations.length > 10 ? `\n…and ${violations.length - 10} more` : "";
    throw new Error(
      `Packaged desktop app contains debug files or source maps (${violations.length}):\n${preview}${extra}`,
    );
  }
}

function resourcesDirForPack(context) {
  const { electronPlatformName, appOutDir, packager } = context;
  if (electronPlatformName === "darwin") {
    return path.join(appOutDir, `${packager.appInfo.productFilename}.app`, "Contents", "Resources");
  }
  return path.join(appOutDir, "resources");
}

module.exports = {
  isForbiddenPackagedFile,
  readAsarFilePaths,
  resourcesDirForPack,
  verifyPackagedResources,
};
