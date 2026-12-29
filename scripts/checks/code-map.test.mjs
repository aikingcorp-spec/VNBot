import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildCodeMap,
  createCodeMapContext,
  findFeatures,
  formatFindOutput,
} from "../code-map.mjs";

const context = createCodeMapContext();
const { data, errors } = buildCodeMap(undefined, context);

test("every feature in the code map resolves to screens, places, and search words", () => {
  assert.deepEqual(errors, [], `Fix feature-map entries:\n${errors.join("\n")}`);
  assert.ok(data.features.length >= 80, "expected full feature map coverage");
});

test("derives screen files, components, RPCs, server handlers, DB tables, and tests", () => {
  const integrations = data.features.find((f) => f.id === "connect-apps");
  assert.ok(integrations, "expected connect-apps feature");
  assert.ok(
    integrations.screens.includes("apps/web/src/pages/plugins/PluginsOverlay.tsx"),
    "expected web screen file",
  );
  assert.ok(
    integrations.screens.includes("apps/mobile/app/(settings)/integrations.tsx"),
    "expected mobile screen file",
  );
  assert.ok(integrations.rpcs.includes("connections/catalog"), "expected connections/catalog RPC");
  assert.ok(
    integrations.serverHandlers.includes("apps/api/src/routes/connections.ts"),
    "expected server connections route handler",
  );
  assert.ok(
    integrations.tables.some((t) => t.startsWith("connections")),
    "expected connections table",
  );
  assert.ok(integrations.tests.length > 0, "expected derived tests");

  const desktopSetup = data.features.find((f) => f.id === "desktop-setup-window");
  assert.ok(desktopSetup, "expected desktop-setup-window feature");
  assert.ok(
    desktopSetup.screens.includes("apps/desktop/src/main/setup/setup-window.ts"),
    "expected desktop setup window",
  );
  assert.ok(desktopSetup.tests.length > 0, "expected desktop setup tests");
});

test("find prints matching feature files best first under 40 lines", () => {
  const matches = findFeatures(data.features, "tích hợp");
  assert.ok(matches.length > 0, "expected Vietnamese search match");
  assert.equal(matches[0].id, "connect-apps");
  const output = formatFindOutput(matches, "tích hợp");
  const lineCount = output.split("\n").length;
  assert.ok(lineCount < 40, `expected < 40 lines, got ${lineCount}`);
});

test("fails when a feature in the list no longer resolves", () => {
  const broken = buildCodeMap(
    [
      {
        id: "broken-feature",
        area: "Test",
        name: "Broken feature",
        keywords: ["broken"],
        web: ["/route-that-does-not-exist"],
        mobile: ["missing-mobile-screen"],
        desktop: ["window:missing"],
      },
    ],
    context,
  );
  assert.ok(broken.errors.length > 0, "expected unresolved place errors");
  assert.match(broken.errors[0], /unresolved places/);
});
