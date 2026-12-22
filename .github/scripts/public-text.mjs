import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

// Names that belong in license notices and local maintenance records, not in public history.
const otherProject = /rakazo|upstream|elie222/i;

/** Which public texts of a pull request name another project. `texts` maps a label to its text. */
export function namesAnotherProject(texts) {
  return Object.entries(texts)
    .filter(([, text]) => otherProject.test(text ?? ""))
    .map(([label]) => label);
}

/** Every page of an API listing, one JSON value per line of `jq` output. */
function read(path, jq) {
  const lines = execFileSync("gh", ["api", "--paginate", path, "--jq", jq], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  return lines
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  // Usage: public-text.mjs <owner/repo> <number>. Read live, so a corrected title passes on a re-run.
  const pull = `repos/${process.argv[2]}/pulls/${process.argv[3]}`;
  const [{ title, body, branch }] = read(pull, "{title, body, branch: .head.ref} | tojson");
  const commits = read(`${pull}/commits`, ".[] | {sha, message: .commit.message} | tojson").map(
    ({ sha, message }) => [`commit ${sha.slice(0, 9)}`, message],
  );
  const found = namesAnotherProject({
    "the branch name": branch,
    "the title": title,
    "the description": body,
    ...Object.fromEntries(commits),
  });
  for (const label of found)
    console.error(
      `::error::Describe the VNBot change in ${label}, without naming another project.`,
    );
  if (found.length) process.exit(1);
}
