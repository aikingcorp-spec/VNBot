import { copyFileSync, readFileSync, writeFileSync } from "node:fs";

const { version, description, license, type, repository, engines, publishConfig, bin } = JSON.parse(
  readFileSync(new URL("../package.json", import.meta.url), "utf8"),
);

// The executable is self-contained. Its registry manifest needs no workspace dependencies.
const manifest = {
  name: "@vnbot/cli",
  version,
  description,
  license,
  type,
  repository,
  engines,
  publishConfig,
  bin: { vnbot: bin.vnbot.replace("./dist/", "./") },
  files: ["vnbot.js"],
};
writeFileSync(
  new URL("../dist/package.json", import.meta.url),
  `${JSON.stringify(manifest, null, 2)}\n`,
);
copyFileSync(
  new URL("../../../LICENSE-APACHE", import.meta.url),
  new URL("../dist/LICENSE", import.meta.url),
);
