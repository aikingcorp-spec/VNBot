import { appendFileSync, writeFileSync } from "node:fs";
import { customerCompose } from "./customer-compose.mjs";
import { publicImage } from "./server-release.mjs";

const [repository, reference, output] = process.argv.slice(2);
const candidate = /^candidate-\d+$/.test(reference);
if (
  repository !== "aikingcorp-spec/vnbot" ||
  (!candidate && !/^v\d+\.\d+\.\d+$/.test(reference)) ||
  !output
) {
  throw new Error("Expected the VNBot repository, a version or candidate tag, and an output path.");
}
const roles = candidate ? ["app", "computer", "updater"] : ["app", "computer"];
const digests = candidate ? JSON.parse(process.env.CANDIDATE_DIGESTS || "{}") : null;
if (candidate && roles.some((role) => !/^sha256:[a-f0-9]{64}$/.test(digests?.[role]))) {
  throw new Error("Missing verified candidate digest.");
}
const images = await Promise.all(
  roles.map((role) => publicImage(`${repository}/${role}`, candidate ? digests[role] : reference)),
);
writeFileSync(output, customerCompose(images[0], images[1]));
if (candidate && process.env.GITHUB_OUTPUT) {
  for (const [index, image] of images.entries()) {
    appendFileSync(process.env.GITHUB_OUTPUT, `${roles[index]}=${image.split("@")[1]}\n`);
  }
}
