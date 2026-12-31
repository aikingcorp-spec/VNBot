import { cp, lstat, mkdir, readdir, realpath, stat } from "node:fs/promises";
import path from "node:path";
export function inside(root, candidate) {
  const relative = path.relative(root, candidate);
  return (
    relative === "" ||
    (!relative.startsWith(`..${path.sep}`) && relative !== ".." && !path.isAbsolute(relative))
  );
}

export async function exists(file) {
  try {
    await lstat(file);
    return true;
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "ENOENT")
      return false;
    throw error;
  }
}

export const BUILD_ONLY_FILE = /\.(d\.[cm]?ts|map|pdb|dSYM)$/;
export async function copyDereferenced(source, destination, allowedRoot, skipEntry = () => false) {
  if (!(await exists(source))) {
    throw new Error(`Missing native bundle source: ${path.relative(allowedRoot, source)}`);
  }
  await mkdir(destination, { recursive: true });
  for (const entry of await readdir(source, { withFileTypes: true })) {
    if (BUILD_ONLY_FILE.test(entry.name) || skipEntry(entry)) continue;
    const from = path.join(source, entry.name);
    const to = path.join(destination, entry.name);
    if (entry.isSymbolicLink()) {
      const real = await realpath(from);
      if (!inside(allowedRoot, real)) throw new Error("Native bundle symlink escapes the bundle.");
      const info = await stat(real);
      if (info.isDirectory()) await copyDereferenced(real, to, allowedRoot, skipEntry);
      else await cp(real, to);
      continue;
    }
    if (entry.isDirectory()) await copyDereferenced(from, to, allowedRoot, skipEntry);
    else if (entry.isFile()) await cp(from, to);
  }
}
