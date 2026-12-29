import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

const workflowsDir = path.resolve(import.meta.dirname, "../../../.github/workflows");
const workflowText = readFileSync(path.join(workflowsDir, "publish-server-image.yml"), "utf8");
const publisherDir = path.resolve(workflowsDir, "../actions/publish-image");
const publisherText = readFileSync(path.join(publisherDir, "action.yml"), "utf8");
const scannerText = readFileSync(
  path.resolve(workflowsDir, "../actions/setup-trivy/action.yml"),
  "utf8",
);
const workspaceSetupText = readFileSync(
  path.resolve(workflowsDir, "../actions/setup-workspace/action.yml"),
  "utf8",
);
interface WorkflowStep {
  env?: Record<string, string>;
  id?: string;
  if?: string;
  uses?: string;
  "continue-on-error"?: boolean;
  run?: string;
  with?: Record<string, unknown>;
}
interface WorkflowJob {
  if?: string;
  needs?: string | string[];
  outputs?: Record<string, string>;
  uses?: string;
  "runs-on"?: string;
  permissions?: Record<string, string>;
  strategy?: { matrix?: { arch?: string[]; include?: Array<Record<string, string>> } };
  steps: WorkflowStep[];
  concurrency?: { group: string; queue?: string; "cancel-in-progress": boolean };
}

const workflow = parse(workflowText) as {
  concurrency: { group: string; "cancel-in-progress": string };
  on: Record<string, { branches?: string[]; tags?: string[] } | null>;
  jobs: {
    validate: WorkflowJob;
    build: WorkflowJob;
    "build-depot": WorkflowJob;
    publish: WorkflowJob;
  };
};
const ci = parse(readFileSync(path.join(workflowsDir, "ci.yml"), "utf8")) as {
  concurrency: { group: string; "cancel-in-progress": string };
  jobs: Record<string, WorkflowJob>;
};
const suites = parse(readFileSync(path.join(workflowsDir, "test-suites.yml"), "utf8")) as {
  jobs: Record<string, WorkflowJob>;
};
const publisher = parse(publisherText) as { runs: { steps: WorkflowStep[] } };
const publicationAction = "./.github/actions/publish-image";

describe("server image publish workflow", () => {
  it("builds every architecture natively instead of emulating arm64", () => {
    expect(workflowText).not.toContain("setup-qemu-action");
    const build = workflow.jobs.build;
    expect(build["runs-on"]).toContain("matrix.runner");
    expect(build.strategy?.matrix?.arch).toEqual(["amd64", "arm64"]);
    const runners = Object.fromEntries(
      (build.strategy?.matrix?.include ?? [])
        .filter((entry) => entry.arch !== undefined)
        .map((entry) => [entry.arch, entry.runner]),
    );
    expect(runners).toEqual({ amd64: "ubuntu-latest", arm64: "ubuntu-24.04-arm" });
  });

  it("publishes Depot images in their build job and combines native architecture builds separately", () => {
    const depot = workflow.jobs["build-depot"];
    expect(depot.steps.some((step) => step.uses === publicationAction)).toBe(true);
    expect(depot.steps.some((step) => step.uses?.startsWith("actions/upload-artifact@"))).toBe(
      false,
    );
    expect(depot.permissions?.attestations).toBe("write");
    const publish = workflow.jobs.publish;
    expect(publish.needs).toEqual(["build"]);
    expect(publish.if).toContain("needs.build.result == 'success'");
    expect(publish.steps.some((step) => step.uses === publicationAction)).toBe(true);
    expect(publish.permissions?.attestations).toBe("write");
    expect(workflowText).toContain("push-by-digest=true");
    const manifest = publisher.runs.steps.findIndex((step) =>
      step.run?.includes('"$ACTION_PATH/publish.sh"'),
    );
    const attest = publisher.runs.steps.findIndex((step) =>
      step.uses?.startsWith("actions/attest-build-provenance@"),
    );
    expect(manifest).toBeGreaterThanOrEqual(0);
    expect(attest).toBeGreaterThan(manifest);
  });

  it("builds on Depot only when the repository names a project, and never for pull requests", () => {
    const depot = workflow.jobs["build-depot"];
    expect(depot.if).toBe("github.event_name != 'pull_request' && vars.DEPOT_PROJECT_ID != ''");
    expect(workflow.jobs.build.if).toContain("github.event_name != 'pull_request'");
    expect(workflow.jobs.build.if).toContain("vars.DEPOT_PROJECT_ID == ''");
    expect(depot.permissions?.["id-token"]).toBe("write");
    // biome-ignore lint/suspicious/noTemplateCurlyInString: this is the literal workflow expression
    expect(workflowText).toContain("project: ${{ vars.DEPOT_PROJECT_ID }}");
  });

  it("names a non-release tag for every multi-platform Depot build", () => {
    // Depot builds each platform on its own machine, then buildx pushes the merged index to the
    // output name. Without a tag there, buildx fills in :latest and moves it to unreleased code.
    const outputs = [...Object.values(workflow.jobs), ...Object.values(ci.jobs)]
      .flatMap((job) => job.steps ?? [])
      .filter((step) => step.uses?.startsWith("depot/build-push-action@"))
      .filter((step) => String(step.with?.platforms).includes(","))
      .map((step) => String(step.with?.outputs));
    expect(outputs).toHaveLength(1);
    for (const output of outputs) {
      expect(output).toMatch(/,name=[^,]+:unchecked,/);
    }
    // The checked publication alone applies the tags people and the updater install from.
    expect(publisherText).not.toContain("unchecked");
  });

  it("rebuilds on GitHub's runners when a Depot build fails", () => {
    const depot = workflow.jobs["build-depot"];
    const build = depot.steps.find((step) => step.uses?.startsWith("depot/build-push-action@"));
    expect(build?.id).toBe("build");
    expect(build?.["continue-on-error"]).toBe(true);
    // Every step after the Depot build either reports its outcome or runs only on success.
    const after = depot.steps.slice(depot.steps.indexOf(build as WorkflowStep) + 1);
    for (const step of after.filter((step) => step.id !== "depot")) {
      expect(step.if).toContain("steps.build.outcome == 'success'");
    }
    expect(Object.keys(depot.outputs ?? {}).sort()).toEqual(["app", "computer", "updater"]);
    const fallback = workflow.jobs.build;
    expect(fallback.needs).toEqual(["build-depot"]);
    expect(fallback.if).toContain("!cancelled()");
    expect(fallback.if).toContain("contains(needs.build-depot.outputs.*, 'failed')");
  });

  it("checks credentials before publishing Depot tags or making native digests available", () => {
    const nativeSteps = workflow.jobs.build.steps;
    const nativeScan = nativeSteps.findIndex((step) =>
      step.run?.includes("check-image.sh /tmp/rootfs.tar"),
    );
    const upload = nativeSteps.findIndex((step) =>
      step.uses?.startsWith("actions/upload-artifact@"),
    );
    expect(nativeScan).toBeGreaterThanOrEqual(0);
    const nativeBuild = nativeSteps.find((step) => step.id === "build");
    expect(nativeBuild?.with?.outputs).toContain("type=tar,dest=/tmp/rootfs.tar");
    expect(upload).toBeGreaterThan(nativeScan);
    const depotSteps = workflow.jobs["build-depot"].steps;
    const depotScan = depotSteps.findIndex((step) => step.run?.includes("check-image.sh"));
    const publish = depotSteps.findIndex((step) => step.uses === publicationAction);
    expect(depotScan).toBeGreaterThanOrEqual(0);
    expect(depotSteps[depotScan]?.run).toContain("for platform in linux/amd64 linux/arm64; do");
    expect(publish).toBeGreaterThan(depotScan);
  });

  it("publishes main from ci.yml so the production deploy waits for its image", () => {
    expect(workflow.on.push?.branches).toBeUndefined();
    expect(workflow.on).toHaveProperty("workflow_call");
    const publish = ci.jobs["publish-server-image"];
    expect(publish?.uses).toBe("./.github/workflows/publish-server-image.yml");
    expect(publish?.if).toBe("github.event_name == 'push' && github.ref == 'refs/heads/main'");
    expect(ci.jobs["deploy-production"]?.needs).toEqual(["tests", "publish-server-image"]);
    expect(ci.jobs["publish-mobile-update"]?.needs).toBe("tests");
    expect(ci.jobs.tests?.uses).toBe("./.github/workflows/test-suites.yml");
  });

  it("lets main revisions validate independently and retains pending release work", () => {
    for (const concurrency of [ci.concurrency, workflow.concurrency]) {
      expect(concurrency.group).toContain("github.run_id");
      expect(concurrency.group).toContain("github.event.pull_request.number");
      // biome-ignore lint/suspicious/noTemplateCurlyInString: literal GitHub Actions expression
      expect(concurrency["cancel-in-progress"]).toBe("${{ github.event_name == 'pull_request' }}");
    }
    for (const job of [
      ci.jobs["deploy-production"],
      ci.jobs["publish-mobile-update"],
      workflow.jobs["build-depot"],
      workflow.jobs.publish,
    ]) {
      expect(job?.concurrency?.queue).toBe("max");
      expect(job?.concurrency?.["cancel-in-progress"]).toBe(false);
    }
  });

  it("deploys a queued main revision only while it is still main's head", () => {
    const [check, ...rest] = ci.jobs["deploy-production"]?.steps ?? [];
    expect(check?.id).toBe("head");
    expect(check?.run).toContain('"$head" == "$GITHUB_SHA"');
    for (const step of rest) expect(step.if).toBe("steps.head.outputs.current == 'true'");
  });

  it("lets only the newest waiting main revision replace a queued one, never a running one", () => {
    const locks = [
      suites.jobs["static-checks"],
      suites.jobs["unit-tests-shard"],
      suites.jobs["unit-tests-processes"],
      suites.jobs["test-integration-shard"],
      ci.jobs["publish-server-image"],
    ].map((job) => job?.concurrency);
    expect(new Set(locks.map((lock) => lock?.group)).size).toBe(locks.length);
    for (const lock of locks) {
      expect(lock?.group).toMatch(/main/);
      expect(lock?.queue).toBeUndefined();
      expect(lock?.["cancel-in-progress"]).toBeUndefined();
    }
    // Release prerequisites start with their run, so they reach these locks in push order and an
    // older revision cannot replace a newer one that is already waiting.
    for (const name of ["tests", "publish-server-image"]) {
      expect(ci.jobs[name]?.needs, name).toBeUndefined();
    }
    for (const name of [
      "static-checks",
      "unit-tests-shard",
      "unit-tests-processes",
      "test-integration-shard",
    ]) {
      expect(suites.jobs[name]?.needs, name).toBeUndefined();
    }
  });

  it("keeps pull requests read-only and external actions pinned to a commit", () => {
    const validate = workflow.jobs.validate;
    expect(validate.if).toBe("github.event_name == 'pull_request'");
    expect(validate.permissions).toEqual({ contents: "read" });
    expect(workflow.jobs.publish.if).toContain("github.event_name != 'pull_request'");
    const build = validate.steps.find((step) => step.uses?.startsWith("docker/build-push-action@"));
    expect(build?.with?.push).toBe(false);
    // biome-ignore lint/suspicious/noTemplateCurlyInString: literal GitHub Actions cache scope
    const cacheScope = "scope=pr-${{ github.event.pull_request.number }}-${{ matrix.name }}";
    expect(build?.with?.["cache-from"]).toContain(cacheScope);
    expect(build?.with?.["cache-to"]).toContain(cacheScope);
    const checkedLocalActions = new Set([
      publicationAction,
      "./.github/actions/setup-trivy",
      "./.github/actions/setup-workspace",
    ]);
    for (const text of [workflowText, publisherText, scannerText, workspaceSetupText]) {
      for (const match of text.matchAll(/uses:\s+([^\s#]+)/g)) {
        if (match[1] && checkedLocalActions.has(match[1])) continue;
        expect(match[1], match[1]).toMatch(/@[0-9a-f]{40}$/);
      }
    }
  });
});

describe("release promotion", () => {
  const { jobs, env } = parse(workflowText) as {
    jobs: Record<"customer-compose" | "promote-server", WorkflowJob>;
    env: Record<string, string>;
  };

  it("stages the candidate before starting the customer Compose smoke", () => {
    expect(env.CANDIDATE_TAG).toContain("github.run_id");
    const steps = publisher.runs.steps.filter((step) => step.run?.includes("ACTION_PATH"));
    for (const step of steps) {
      expect(step.env?.TAGS).toContain("env.CANDIDATE_TAG");
    }
    expect(jobs["customer-compose"].permissions).toEqual({ contents: "read" });
  });

  it("only promotes the exact digests after the customer smoke succeeds", () => {
    const job = jobs["promote-server"];
    expect(job.needs).toBe("customer-compose");
    expect(job.if).toContain("needs.customer-compose.result == 'success'");
    expect(job.if).toContain("github.event_name == 'push'");
    expect(job.if).toContain("refs/tags/v");
    expect(job.permissions).toEqual({ contents: "read", packages: "write" });
    for (const role of ["app", "computer", "updater"]) {
      expect(job.steps.at(-1)?.env?.[role.toUpperCase()]).toContain(
        `needs.customer-compose.outputs.${role}`,
      );
    }
  });
});

describe("server release tags", () => {
  const sha = "a".repeat(40);
  const digest = (letter: string) => `sha256:${letter.repeat(64)}`;
  function promote(
    tags: string[],
    overrides: { APP?: string; UPDATER?: string; GITHUB_SHA?: string } = {},
  ) {
    const refs = tags.map((tag) => `${sha}\trefs/tags/${tag}`).join("\n");
    return spawnSync(
      "/bin/bash",
      [
        "-c",
        `
      git() { printf '%s\\n' "$REFS"; }
      docker() {
        case "$3" in
          inspect)
            case "$4" in
              */app*) echo "$APP";;
              */computer*) echo "$COMPUTER";;
              */updater*) echo "$UPDATER";;
              *) return 1;;
            esac;;
          create) echo "$5 $6";;
          *) return 1;;
        esac
      }
      source ./promote.sh
    `,
      ],
      {
        cwd: publisherDir,
        encoding: "utf8",
        env: {
          PATH: "/usr/bin:/bin",
          REFS: refs,
          GITHUB_SHA: overrides.GITHUB_SHA ?? sha,
          GITHUB_REF_NAME: "v1.2.3",
          APP: overrides.APP ?? digest("a"),
          COMPUTER: digest("b"),
          UPDATER: overrides.UPDATER ?? digest("c"),
        },
      },
    );
  }

  it("uses the checked digests and moves the app's latest tag last", () => {
    const result = promote(["v1.2.2", "v1.2.3", "v2.0.0-preview"]);
    expect(result.status, result.stderr).toBe(0);
    const writes = result.stdout.trim().split("\n");
    expect(writes).toHaveLength(12);
    for (const [role, letter] of [
      ["app", "a"],
      ["computer", "b"],
      ["updater", "c"],
    ] as const) {
      const image = `ghcr.io/aikingcorp-spec/vnbot/${role}`;
      for (const tag of ["v1.2.3", "v1.2", `sha-${sha}`, "latest"]) {
        expect(writes).toContain(`${image}:${tag} ${image}@${digest(letter)}`);
      }
    }
    expect(writes.at(-1)).toContain("/app:latest ");
  });

  it("keeps a late run from rolling back the moving tags", () => {
    const result = promote(["v1.2.3", "v1.2.10"]);
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).not.toMatch(/:(latest|v1\.2) /);
  });

  it.each([{ APP: "" }, { UPDATER: "wrong" }, { GITHUB_SHA: "b".repeat(40) }])(
    "rejects inconsistent release inputs before writing any tag",
    (overrides) => {
      const result = promote(["v1.2.3"], overrides);
      expect(result.status).not.toBe(0);
      expect(result.stdout).toBe("");
    },
  );
});
