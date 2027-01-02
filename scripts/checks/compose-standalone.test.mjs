import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { buildStandalone, standalonePath } from "../../infra/compose/build-standalone.mjs";

test("docker-compose.standalone.yml matches the images Compose file and its overlay", () => {
  assert.equal(
    readFileSync(standalonePath, "utf8"),
    buildStandalone(),
    "Run `node infra/compose/build-standalone.mjs` and commit the result.",
  );
});

test("self-host Compose leaves the upload size to the shared default or operator", () => {
  const examples = new URL("../../infra/compose/", import.meta.url);
  const env = readFileSync(new URL(".env.images.example", examples), "utf8");
  assert.doesNotMatch(env, /^MAX_UPLOAD_SIZE_MB=/m);
  for (const name of [
    "docker-compose.yml",
    "docker-compose.images.yml",
    "docker-compose.topology.yml",
    "docker-compose.prod.docker.yml",
  ]) {
    const compose = readFileSync(new URL(name, examples), "utf8");
    assert.doesNotMatch(compose, /MAX_UPLOAD_SIZE_MB:.*:-\d+\}/, name);
    assert.match(compose, /MAX_UPLOAD_SIZE_MB:/, name);
  }
});
