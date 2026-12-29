import {
  chmod,
  cp,
  lstat,
  mkdir,
  readdir,
  readFile,
  readlink,
  realpath,
  symlink,
} from "node:fs/promises";
import path from "node:path";
import { nativeBundleFiles, WINDOWS_MSVC_RUNTIME_DLLS } from "./native-bundle-contract.mjs";
import { copyDereferenced, exists } from "./native-copy.mjs";

// The loader owns these. Copying them onto LD_LIBRARY_PATH makes Node load the wrong libc.
const LOADER_LIBRARIES = new Set([
  "linux-vdso.so.1",
  "libc.so.6",
  "libm.so.6",
  "libdl.so.2",
  "libpthread.so.0",
  "librt.so.1",
  "libresolv.so.2",
  "ld-linux-x86-64.so.2",
  "ld-linux-aarch64.so.1",
  "ld-linux-armhf.so.3",
]);
export async function stagePostgres(request, staging) {
  const layout = await locatePostgres(request.postgresPrefix, request.platform);
  const relocated =
    request.platform === "linux" && layout.bin !== path.join(request.postgresPrefix, "bin");
  const binaryDirectory = relocated
    ? path.join(staging, path.relative(request.postgresPrefix, layout.bin))
    : path.join(staging, "pg/bin");
  await mkdir(binaryDirectory, { recursive: true });
  for (const file of nativeBundleFiles(request.platform)) {
    if (!file.startsWith("pg/bin/") || file.toLowerCase().endsWith(".dll")) continue;
    const source = path.join(layout.bin, path.basename(file));
    if (!(await exists(source))) throw new Error(`Missing native bundle source: ${file}`);
    const destination = path.join(binaryDirectory, path.basename(file));
    await cp(source, destination, { dereference: true });
    await chmod(destination, 0o755);
    if (relocated) {
      const entry = path.join(staging, file);
      await mkdir(path.dirname(entry), { recursive: true });
      await symlink(path.relative(path.dirname(entry), destination), entry);
    }
  }
  if (request.platform === "win32") {
    // Windows loads the server's DLLs from beside the executable.
    for (const name of await readdir(layout.bin)) {
      if (name.toLowerCase().endsWith(".dll")) {
        await cp(path.join(layout.bin, name), path.join(binaryDirectory, name), {
          dereference: true,
        });
      }
    }
  }
  await copyDereferenced(
    layout.lib,
    path.join(staging, "pg/lib"),
    request.postgresPrefix,
    (entry) =>
      (entry.isDirectory() && entry.name === "bitcode") ||
      entry.name === "llvmjit.so" ||
      entry.name === "llvmjit_types.bc",
  );
  await copyDereferenced(
    layout.share,
    path.join(staging, "pg/share"),
    request.postgresPrefix,
    (entry) => entry.isDirectory() && (entry.name === "man" || entry.name === "doc"),
  );
  if (request.platform === "win32") {
    await vendorWindowsRuntimeDlls(
      binaryDirectory,
      path.join(staging, "pg/lib"),
      windowsRuntimeSearchDirs(request.postgresPrefix, layout.bin),
    );
  }
  if (relocated) {
    // PostgreSQL locates timezone and extension files relative to its real executable.
    for (const [source, target] of [
      [layout.lib, "pg/lib"],
      [layout.share, "pg/share"],
    ]) {
      const alias = path.join(staging, path.relative(request.postgresPrefix, source));
      await mkdir(path.dirname(alias), { recursive: true });
      await symlink(path.relative(path.dirname(alias), path.join(staging, target)), alias);
    }
  }
  if (request.platform === "linux") {
    await vendorElfLibraries(
      nativeBundleFiles(request.platform)
        .filter((file) => file.startsWith("pg/bin/"))
        .map((file) => path.join(staging, file)),
      librarySearchDirs(request.postgresPrefix, layout.lib),
      path.join(staging, "pg/lib"),
    );
  }
}

function windowsRuntimeSearchDirs(postgresPrefix, layoutBin) {
  const dirs = [layoutBin, path.join(postgresPrefix, "bin")];
  const vcRedist = process.env.VCToolsRedistDir;
  if (vcRedist) {
    dirs.push(path.join(vcRedist, "x64", "Microsoft.VC143.CRT"));
    dirs.push(path.join(vcRedist, "x64", "Microsoft.VC142.CRT"));
  }
  const systemRoot = process.env.SystemRoot ?? process.env.WINDIR ?? "C:\\Windows";
  dirs.push(path.join(systemRoot, "System32"));
  return dirs;
}

export async function vendorWindowsRuntimeDlls(binaryDirectory, libraryDirectory, searchDirs) {
  await mkdir(binaryDirectory, { recursive: true });
  await mkdir(libraryDirectory, { recursive: true });
  const directories = [binaryDirectory, ...searchDirs];
  const listings = new Map();
  for (const directory of directories) {
    if (listings.has(directory) || !(await exists(directory))) continue;
    listings.set(directory, await readdir(directory));
  }
  for (const requiredName of WINDOWS_MSVC_RUNTIME_DLLS) {
    const targetLower = requiredName.toLowerCase();
    let source = null;
    for (const [directory, names] of listings) {
      const match = names.find((entry) => entry.toLowerCase() === targetLower);
      if (match) {
        source = path.join(directory, match);
        break;
      }
    }
    if (!source) throw new Error(`Missing Windows runtime DLL: ${requiredName}`);
    const inBin = path.join(binaryDirectory, requiredName);
    if (path.resolve(source) !== path.resolve(inBin)) {
      await cp(source, inBin, { dereference: true });
    }
    const inLib = path.join(libraryDirectory, requiredName);
    if (path.resolve(source) !== path.resolve(inLib)) {
      await cp(source, inLib, { dereference: true });
    }
  }
}

async function locatePostgres(prefix, platform) {
  const exe = platform === "win32" ? "postgres.exe" : "postgres";
  const layouts = [
    {
      bin: path.join(prefix, "bin"),
      lib: path.join(prefix, "lib"),
      share: path.join(prefix, "share"),
    },
    {
      bin: path.join(prefix, "usr/lib/postgresql/18/bin"),
      lib: path.join(prefix, "usr/lib/postgresql/18/lib"),
      share: path.join(prefix, "usr/share/postgresql/18"),
    },
    {
      bin: path.join(prefix, "lib/postgresql/18/bin"),
      lib: path.join(prefix, "lib/postgresql/18/lib"),
      share: path.join(prefix, "share/postgresql/18"),
    },
  ];
  for (const layout of layouts) {
    if (
      (await exists(path.join(layout.bin, exe))) &&
      (await exists(layout.lib)) &&
      (await exists(layout.share))
    ) {
      return layout;
    }
  }
  throw new Error("Missing native bundle source: postgres");
}

function librarySearchDirs(prefix, postgresLib) {
  const triples = ["x86_64-linux-gnu", "aarch64-linux-gnu", "arm-linux-gnueabihf"];
  const dirs = [postgresLib];
  for (const root of [prefix, path.join(prefix, "usr"), path.join(prefix, "lib")]) {
    dirs.push(path.join(root, "lib"), path.join(root, "lib64"));
    for (const triple of triples) dirs.push(path.join(root, "lib", triple));
  }
  for (const triple of triples) {
    dirs.push(path.join("/lib", triple), path.join("/usr/lib", triple));
  }
  dirs.push("/lib64", "/usr/lib64", "/lib", "/usr/lib");
  return dirs;
}

async function vendorElfLibraries(binaries, searchDirs, destination) {
  const pending = [...binaries];
  const seen = new Set();
  while (pending.length > 0) {
    const binary = pending.pop();
    if (binary === undefined || seen.has(binary)) continue;
    seen.add(binary);
    const needed = await readElfNeeded(binary);
    if (needed === null) continue;
    for (const soname of needed) {
      if (LOADER_LIBRARIES.has(soname)) continue;
      const installed = path.join(destination, soname);
      if (await exists(installed)) {
        pending.push(await realpath(installed));
        continue;
      }
      const source = await findLibrary(soname, searchDirs);
      if (source === null) throw new Error(`Missing PostgreSQL library: ${soname}`);
      await copySharedObject(source, destination);
      pending.push(await realpath(path.join(destination, soname)));
    }
  }
}

async function findLibrary(soname, searchDirs) {
  for (const directory of searchDirs) {
    const candidate = path.join(directory, soname);
    if (await exists(candidate)) return candidate;
  }
  return null;
}

async function copySharedObject(source, destinationLib) {
  const info = await lstat(source);
  if (info.isSymbolicLink()) {
    const targetName = path.basename(await realpath(source));
    const linked = path.resolve(path.dirname(source), await readlink(source));
    await copySharedObject(linked, destinationLib);
    const alias = path.join(destinationLib, path.basename(source));
    if (!(await exists(alias))) await symlink(targetName, alias);
    return;
  }
  const destination = path.join(destinationLib, path.basename(source));
  if (!(await exists(destination))) await cp(source, destination);
}

async function readElfNeeded(file) {
  const binary = await readFile(file);
  if (
    binary.length < 64 ||
    binary.readUInt32BE(0) !== 0x7f454c46 ||
    binary[4] !== 2 ||
    binary[5] !== 1
  ) {
    return null;
  }
  const programOffset = Number(binary.readBigUInt64LE(32));
  const programSize = binary.readUInt16LE(54);
  const programCount = binary.readUInt16LE(56);
  let dynamicOffset = 0;
  let dynamicSize = 0;
  let foundDynamic = false;
  const loads = [];
  for (let index = 0; index < programCount; index += 1) {
    const offset = programOffset + index * programSize;
    const type = binary.readUInt32LE(offset);
    if (type === 1) {
      loads.push({
        offset: binary.readBigUInt64LE(offset + 8),
        address: binary.readBigUInt64LE(offset + 16),
        size: binary.readBigUInt64LE(offset + 32),
      });
    }
    if (type === 2) {
      dynamicOffset = Number(binary.readBigUInt64LE(offset + 8));
      dynamicSize = Number(binary.readBigUInt64LE(offset + 32));
      foundDynamic = true;
    }
  }
  if (!foundDynamic) return [];
  const addressToOffset = (address) => {
    for (const load of loads) {
      if (address >= load.address && address < load.address + load.size) {
        return Number(load.offset + (address - load.address));
      }
    }
    throw new Error("Invalid native bundle asset.");
  };
  let stringAddress = 0n;
  const entries = [];
  for (let offset = dynamicOffset; offset < dynamicOffset + dynamicSize; offset += 16) {
    const tag = binary.readBigInt64LE(offset);
    const value = binary.readBigUInt64LE(offset + 8);
    if (tag === 0n) break;
    if (tag === 5n) stringAddress = value;
    if (tag === 1n) entries.push(value);
  }
  const stringOffset = addressToOffset(stringAddress);
  return entries.map((value) => {
    let text = "";
    for (let index = stringOffset + Number(value); binary[index] && text.length < 200; index += 1) {
      text += String.fromCharCode(binary[index] ?? 0);
    }
    if (!/^[A-Za-z0-9._+-]+$/.test(text)) throw new Error("Invalid native bundle asset.");
    return text;
  });
}
