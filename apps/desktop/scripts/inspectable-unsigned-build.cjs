// Playwright needs --inspect in the unpacked Mac test app. Unsigned installers also
// disable signing discovery, but always have distribution targets (dir has none).
const inspectable = ({ electronPlatformName, targets }) =>
  electronPlatformName === "darwin" &&
  targets.length === 0 &&
  process.env.CSC_IDENTITY_AUTO_DISCOVERY === "false";

const ARCH_NAMES = {
  0: "ia32",
  1: "x64",
  2: "armv7l",
  3: "arm64",
  4: "universal",
};

const KOFFI_TARGETS = [
  "linux-arm",
  "linux-arm64",
  "linux-ia32",
  "linux-x64",
  "linux-riscv64",
  "linux-loong64",
  "linux-ppc64",
  "freebsd-ia32",
  "freebsd-x64",
  "freebsd-arm64",
  "openbsd-ia32",
  "openbsd-x64",
  "openbsd-arm64",
  "win32-ia32",
  "win32-x64",
  "win32-arm64",
  "darwin-x64",
  "darwin-arm64",
  "android-arm64",
  "android-x64",
];

function foreignKoffiExcludes(electronPlatformName, arch) {
  const archName = typeof arch === "string" ? arch : ARCH_NAMES[arch];
  const allowed =
    // A universal app is packed once per architecture, and both halves must hold the same files.
    electronPlatformName === "darwin"
      ? new Set(["darwin-x64", "darwin-arm64"])
      : archName
        ? new Set([`${electronPlatformName}-${archName}`])
        : null;
  if (!allowed) return [];
  return KOFFI_TARGETS.filter((target) => !allowed.has(target)).map(
    (target) => `!node_modules/@koromix/koffi-${target}/**`,
  );
}

/**
 * electron-builder has already turned the patterns into file sets here. A pattern beside them would
 * be a set of its own, which starts from every file in the app folder.
 */
function withExcludes(files, excludes) {
  const sets = files.filter((entry) => entry && typeof entry === "object");
  if (sets.length === 0) return [...files, ...excludes];
  return files.map((entry) =>
    entry === sets[0] ? { ...entry, filter: [...[entry.filter ?? []].flat(), ...excludes] } : entry,
  );
}

module.exports = async (context) => {
  const { packager, electronPlatformName, arch } = context;
  const koffiExcludes = foreignKoffiExcludes(electronPlatformName, arch);
  if (koffiExcludes.length > 0 && Array.isArray(packager.config.files)) {
    packager.config.files = withExcludes(packager.config.files, koffiExcludes);
  }
  if (!inspectable(context)) return;
  packager.config.electronFuses = {
    ...packager.config.electronFuses,
    enableNodeCliInspectArguments: true,
  };
};
module.exports.inspectable = inspectable;
module.exports.foreignKoffiExcludes = foreignKoffiExcludes;
