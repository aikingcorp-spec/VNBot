import path from "node:path";
/**
 * Electron copies `build/native` to `resources/native`. electron-builder drops a
 * `node_modules` at the root of a copied folder, so the copy starts one level up.
 */
export const NATIVE_BUNDLE_RESOURCE = { from: "build", to: ".", filter: ["native/**/*"] };

/** Packaged installs never fall back to Docker. Development keeps Docker until a bundle exists. */
export function selectDesktopStack(input: {
  packaged: boolean;
  nativeBundlePresent: boolean;
}): "native" | "docker" {
  if (input.packaged) return "native";
  return input.nativeBundlePresent ? "native" : "docker";
}

export function nativeBundleDirectory(input: {
  packaged: boolean;
  resourcesPath: string;
  appPath: string;
}): string {
  return input.packaged
    ? path.join(input.resourcesPath, "native")
    : path.join(input.appPath, "build", "native");
}
