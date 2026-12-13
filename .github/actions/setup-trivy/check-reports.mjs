import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (name) => JSON.parse(readFileSync(name, "utf8"));
const scan = read("image-vulnerabilities.json");
const scanner = read("scanner-version.json");
const inventory = read("image-sbom.json");
const [platform] = process.argv.slice(2);

assert.ok(platform, "Expected an image platform");
const { os, architecture } = scan.Metadata.ImageConfig;
assert.equal(`${os}/${architecture}`, platform, "Scanned the wrong image platform");
assert.ok(scanner.Version && scanner.VulnerabilityDB, "Missing vulnerability database details");
assert.equal(scan.Trivy.Version, scanner.Version, "Inconsistent scanner versions");
assert.ok(
  scan.Results?.some((result) => result.Class === "os-pkgs"),
  "Missing OS package scan",
);
assert.equal(inventory.bomFormat, "CycloneDX");
assert.ok(
  Array.isArray(inventory.components) && inventory.components.length,
  "Empty image inventory",
);

const imageId = inventory.metadata.component.properties.find(
  (property) => property.name === "aquasecurity:trivy:ImageID",
)?.value;
assert.ok(
  imageId && imageId === scan.Metadata.ImageID,
  "Inventory and scan must describe the same image",
);

const findings = scan.Results.flatMap((result) => result.Vulnerabilities ?? []);
for (const severity of ["CRITICAL", "HIGH"]) {
  const matches = findings.filter((finding) => finding.Severity === severity);
  const fixes = matches.filter((finding) => finding.FixedVersion).length;
  console.log(`${platform} ${severity}: ${matches.length} findings, ${fixes} with a listed fix`);
}
