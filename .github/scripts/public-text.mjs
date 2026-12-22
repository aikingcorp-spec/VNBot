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

function read(path) {
  const pages = execFileSync("gh", ["api", "--paginate", "--slurp", path], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  return JSON.parse(pages).flat();
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  // Usage: public-text.mjs <owner/repo> <number>. Read live, so a corrected title passes on a re-run.
  const pull = `repos/${process.argv[2]}/pulls/${process.argv[3]}`;
  const [{ title, body, head }] = read(pull);
  const commits = read(`${pull}/commits`).map(({ sha, commit }) => [
    `commit ${sha.slice(0, 9)}`,
    commit.message,
  ]);
  const found = namesAnotherProject({
    "the branch name": head.ref,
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
