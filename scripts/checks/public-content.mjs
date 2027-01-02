const privateDocument =
  /(?:^|[ /])(?:private plans?|internal (?:plans?|roadmaps?|reports?)|business plans?|meeting (?:notes|minutes)|pitch(?: decks?)?|agent (?:logs?|transcripts?)|ke hoach noi bo|bien ban hop|bao cao noi bo)(?:[ /]|$)/;

export function checkPath(file) {
  const path = file.replaceAll("\\", "/").toLowerCase();
  const name = path.split("/").at(-1);
  if (
    (/^\.env(?:\.|$)/.test(name) && !/\.(?:example|sample|template)$/.test(name)) ||
    (name.endsWith(".env") && path !== "infra/preview/demo-account.env") ||
    /^(?:id_(?:rsa|dsa|ed25519|ecdsa)|credentials\.json)$/.test(name) ||
    name.endsWith(".private.json") ||
    /\.(?:p12|pfx|key|jks|keystore|kdbx|ppk)$/.test(name) ||
    (name.endsWith(".pem") &&
      path !==
        "packages/adapters/src/providers/object-storage/azure-blob/azure-entra-test-certificate.pem")
  )
    return "Keep credentials outside source control. Commit only example configuration.";
  const label = path
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[._ -]+/g, " ");
  if (
    privateDocument.test(label) ||
    /(?:^|\/)(?:private|confidential|transcripts|meeting-notes)\//.test(path) ||
    (/\.(?:csv|xls[xm]?|ods|numbers)$/.test(name) &&
      /(?:revenue|margin|finance|financial|forecast|unit cost|costs?|doanh thu|gia von|tai chinh|loi nhuan)/.test(
        label,
      ))
  )
    return "Keep internal plans, transcripts and financial reports in private storage.";
}

const workstation =
  /(?:\/home\/|\/Users\/|[a-z]:[\\/]+Users[\\/]+)(?!(?:user|example(?:-user)?|you|me|fake|someone|person|runner|rakazo)[\\/])[\p{L}\p{N}_.@-]+(?: [\p{L}\p{N}_.@-]+)*[\\/]/iu;
const privateLabel =
  /^[ #*]*(?:confidential|mật)[ *]*$|\b(?:strictly\s+confidential|confidential\s+and proprietary|internal\s+(?:use only|roadmap|business plan)|company\s+confidential)\b|chỉ (?:dùng|lưu hành) nội bộ|nội bộ[\s–—,-]+không công khai|kế\s+hoạch nội bộ/imu;
// Accept Markdown labels and quoted JSON keys. Lowercase "arr" is a common variable.
const amount = /["'*`_]*[ \t]*[:=][*_` \t]*(?:["'][ \t]*)?(?:[$€₫][ \t]*)?\d/.source;
const businessFigure = new RegExp(
  /(?:\barr nội bộ|(?:monthly recurring revenue|\b(?:mrr|revenue|unit cost|profit margin|gross margin)|doanh thu|giá vốn|biên lợi nhuận)(?: nội bộ)?)/
    .source + amount,
  "iu",
);
const annualRevenue = new RegExp(/\bARR/.source + amount, "u");

export function checkText(text) {
  if (workstation.test(text) || /t3-(?:thread|context|citation):\/\//i.test(text))
    return "Replace workstation paths and private conversation links with public examples.";
  if (privateLabel.test(text) || businessFigure.test(text) || annualRevenue.test(text))
    return "Remove internal business material from the public change.";
}

// Product guides, runnable deployment examples and assets shipped in this distribution.
// Each entry still goes through the public path and content checks.
const publicProductFiles = new Set([
  ".github/pull_request_template.md",
  "LICENSE-ENTERPRISE.md",
  "LICENSE-EXCEPTION.md",
  "apps/chrome/popup.html",
  "docs/architecture.md",
  "docs/bot-api.md",
  "docs/cli.md",
  "docs/code-mode.md",
  "docs/examples/kubernetes/base/app/kustomization.yaml",
  "docs/examples/kubernetes/base/app/storage.yaml",
  "docs/examples/kubernetes/base/app/workloads.yaml",
  "docs/examples/kubernetes/base/bootstrap/bootstrap.yaml",
  "docs/examples/kubernetes/base/bootstrap/kustomization.yaml",
  "docs/examples/kubernetes/base/foundation/kustomization.yaml",
  "docs/examples/kubernetes/base/foundation/limits.yaml",
  "docs/examples/kubernetes/base/foundation/namespaces.yaml",
  "docs/examples/kubernetes/base/foundation/network-policy.yaml",
  "docs/examples/kubernetes/base/foundation/postgres.yaml",
  "docs/examples/kubernetes/base/foundation/rbac.yaml",
  "docs/examples/kubernetes/base/foundation/sandbox-policy.yaml",
  "docs/examples/kubernetes/base/foundation/services.yaml",
  "docs/examples/kubernetes/base/migrate/kustomization.yaml",
  "docs/examples/kubernetes/base/migrate/migrate.yaml",
  "docs/examples/kubernetes/config.env.example",
  "docs/examples/kubernetes/kustomization.yaml",
  "README.en.md",
  "apps/mobile/e2e/ios-screenshots/README.md",
  "apps/web/e2e/fixtures/approval-rule-suggestion.html",
  "apps/web/e2e/fixtures/shell-approvals.html",
  "docs/external-credentials.md",
  "docs/mcp-server.md",
  "docs/response-timing.md",
  "docs/self-host-credential-proxy.md",
  "docs/self-host-split.md",
  "examples/credential-provider-gateway/README.md",
  "examples/vaultwarden-credential-provider/README.md",
  "patches/README.md",
  "scripts/checks/README.md",
  "scripts/formal-models/README.md",
  "scripts/formal-models/outbox-conformance.md",
  "apps/mobile/modules/rakazo-tinyasr/android/src/main/cpp/CMakeLists.txt",
  "apps/web/e2e/fixtures/mixed-arabic.html",
  "scripts/invariants/README.md",
]);

// Published guides may be corrected in place so they stay true. New guides require an explicit entry above, and
// checkText still reads every changed line. Working notes such as docs/evals stay closed.
const correctableDocument =
  /^(?:(?:CHANGELOG|CLAUDE|CONTRIBUTING|PRODUCT|README|SECURITY|SETUP_PROMPT|VISION)\.md|docs\/(?:(?:deployment|vnbot|ko-KR|th-TH|zh-CN)\/)?[a-zA-Z0-9.-]+\.md|examples\/plugins\/(?:[a-z-]+\/)?README\.md|\.agents\/skills\/(?:release|translate)\/SKILL\.md|\.github\/prompts\/[a-z-]+\.md|(?:infra\/railway|packages\/ui-tokens\/assets|apps\/desktop\/assets|apps\/mobile\/e2e)\/README\.md)$/;

// Apply to the index and each outgoing commit, never retroactively to the whole tree.
export function checkChangePath(file, status) {
  const problem = checkPath(file) || checkText(file);
  if (problem) return problem;
  if ((status === "A" || status === "M") && publicProductFiles.has(file)) return;
  if (status === "M" && correctableDocument.test(file)) return;
  const path = file
    .replaceAll("\\", "/")
    .normalize("NFKC")
    .replace(/[ .]+$/, "");
  if (
    /(?:^|\/)(?:reports?|docs?|documentation|specs?|plans?|notes?|exports?)\//i.test(path) &&
    !/\.(?:[cm]?[jt]sx?|astro|css|scss|rs|go|py|sh|sql)$/i.test(path)
  )
    return "Keep documentation and reports outside public changes.";
  if (/^(?:.*\/)?(?:LICENSE|LICENCE|NOTICE|COPYING|(?:[\w-]+-)?OFL)(?:\.(?:md|txt))?$/i.test(path))
    return;
  if (
    status === "M" &&
    (file === "AGENTS.md" ||
      file === "infra/compose/vnbot-docker-guide.txt" ||
      /^(?:apps|infra|packages)\/.+\.html$/.test(file))
  )
    return;
  if (
    /\.(?:md|mdx|markdown|mdown|rst|adoc|asciidoc|tex|txt|text|log|rtf|pdf|html?|mhtml|xhtml|epub|doc[xm]?|dot[xm]?|ppt[xm]?|pps[xm]?|xls[xmb]?|csv|tsv|od[tpfs]|pages|numbers|keynote|ipynb|one|drawio|excalidraw|zip|rar|7z|tar|gz|tgz|bz2|xz|zst)$/i.test(
      path,
    ) ||
    /(?:^|\/)(?:README|CHANGELOG|CONTRIBUTING|AUTHORS|TODO|NOTES)$/i.test(path)
  )
    return "Keep documents, exports and archives outside public changes.";
}
