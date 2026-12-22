import { REMOTE_WORKSPACE } from "../../../computers/sandbox/remote-desktop-sandbox.js";
import { shellQuote } from "../../../computers/screens/computer-support.js";
import { workspaceSaveFindCommand } from "../../../storage/workspace-save-policy.js";

/** Where the guest scripts act; tests point them at a scratch folder. */
export interface SealGuest {
  workspace: string;
  /** Says the read-only mount is ours. It must not survive a restart. */
  marker: string;
  path: string;
  cgroups: string;
}

const GUEST: SealGuest = {
  workspace: REMOTE_WORKSPACE,
  marker: "/run/vnbot-workspace-seal",
  path: "/usr/sbin:/usr/bin:/sbin:/bin",
  cgroups: "/proc",
};

/** The inspect script's exit when anything could have written the workspace again. */
export const SEAL_BROKEN_EXIT = 75;
export const SEAL_TIMEOUT_MS = 150_000;

function asRoot(tag: string, lines: string[], guest: SealGuest) {
  const script = [
    `# vnbot-workspace-seal:${tag}`,
    `export LC_ALL=C PATH=${shellQuote(guest.path)}`,
    "cd /",
    `real=$(realpath -e -- ${shellQuote(guest.workspace)})`,
    `marker=${shellQuote(guest.marker)}`,
    ...lines,
  ].join("\n");
  const command = `timeout -k 5s 120s bash --noprofile --norc -euo pipefail -c ${shellQuote(script)}`;
  return `if [ "$(id -u)" = 0 ]; then ${command}; else sudo -n ${command}; fi`;
}

const MOUNT_CHECKS = [
  'mounted() { findmnt -rno TARGET --mountpoint "$real" >/dev/null; }',
  `read_only() { findmnt -rno OPTIONS --mountpoint "$real" | tail -n 1 | grep -qE '(^|,)ro(,|$)'; }`,
  `nested() { findmnt -rno TARGET | awk -v inside="$real/" 'index($0, inside) == 1 { found = 1 } END { exit !found }'; }`,
  // A second mount of the same disk would stay writable.
  'mounts_of_disk() { findmnt -rno MAJ:MIN | grep -cxF -- "$(findmnt -rno MAJ:MIN --target "$real")"; }',
];

/** The files a save keeps, as one hash of their mode, size, change times and path. */
const FINGERPRINT = [
  'cd "$real"',
  // %N quotes a name, so no name can be mistaken for another file's record.
  `${workspaceSaveFindCommand()} -print0 | sort -z | xargs -0 -r stat -c '%a %s %.9Y %.9Z %N' -- | sha256sum | cut -d ' ' -f 1`,
];

const INSPECT = [
  `if [ ! -f "$marker" ] || ! mounted || ! read_only || nested || [ "$(mounts_of_disk)" != 2 ]; then exit ${SEAL_BROKEN_EXIT}; fi`,
  ...FINGERPRINT,
];

const STOP_WRITERS = [
  'uid=$(stat -c %u -- "$real")',
  `[ "$uid" -ge 1000 ] || { echo 'a system account owns the workspace' >&2; exit 1; }`,
  // This command's own parents carry its result back, so none of them may be stopped.
  "chain=' '",
  "p=$$",
  `while [ "$p" -gt 1 ]; do chain="$chain$p "; p=$(awk '/^PPid:/ { print $2 }' "/proc/$p/status"); done`,
  // Any process that can reach the workspace through a file, folder or mapping it already has.
  "holders() {",
  `  { find /proc/[0-9]*/cwd /proc/[0-9]*/root /proc/[0-9]*/fd -maxdepth 1 \\( -lname "$real" -o -lname "$real/*" \\) -printf '%p\\n' 2>/dev/null || true`,
  '    grep -lF -- " $real/" /proc/[0-9]*/maps 2>/dev/null || true',
  "  } | cut -d / -f 3",
  "}",
  // Everything the workspace's user runs, the schedulers that would start more, and holders.
  "writers() {",
  `  { ps -eo pid=,ruid=,euid=,stat=,comm= | awk -v uid="$uid" '$4 !~ /^Z/ && ($2 == uid || $3 == uid || $5 ~ /^(cron|crond|atd)$/) { print $1 }'`,
  "    holders",
  `  } | sort -u | while read -r p; do case "$chain" in *" $p "*) ;; *) if [ "$p" -gt 1 ]; then echo "$p"; fi ;; esac; done`,
  "}",
];

function sealLines(guest: SealGuest) {
  return [
    ...MOUNT_CHECKS,
    ...STOP_WRITERS,
    `units() { for p in "$@"; do tr / '\\n' 2>/dev/null < ${shellQuote(guest.cgroups)}/"$p"/cgroup | grep '\\.service$' || true; done | sort -u; }`,
    // A service would restart what is killed, so it is stopped whole, unless this runs under it.
    "stop_services() {",
    "  command -v systemctl >/dev/null || return 0",
    "  own=\" $(units $chain | tr '\\n' ' ') \"",
    "  for unit in $(units $(writers)); do",
    '    case "$own" in *" $unit "*) ;; *) timeout 10 systemctl stop -- "$unit" >/dev/null 2>&1 || true ;; esac',
    "  done",
    "}",
    "end_writers() {",
    "  pids=$(writers)",
    '  [ -n "$pids" ] || return 0',
    "  kill -TERM $pids 2>/dev/null || true",
    '  for _ in $(seq 20); do sleep 0.5; [ -n "$(writers)" ] || return 0; done',
    '  for _ in $(seq 10); do pids=$(writers); [ -n "$pids" ] || return 0; kill -KILL $pids 2>/dev/null || true; sleep 0.5; done',
    "  return 1",
    "}",
    "stop_services",
    `end_writers || { echo 'programs keep restarting' >&2; exit 1; }`,
    // A killed browser leaves its lock behind, which the export could not remove once sealed.
    `find "$real/.browser-profiles" -mindepth 2 -maxdepth 2 -name 'Singleton*' -delete 2>/dev/null || true`,
    "if mounted; then",
    `  [ -f "$marker" ] || { echo 'the workspace is a mount of its own' >&2; exit 1; }`,
    "else",
    `  if nested; then echo 'something is mounted inside the workspace' >&2; exit 1; fi`,
    `  [ "$(mounts_of_disk)" = 1 ] || { echo 'the workspace disk is mounted twice' >&2; exit 1; }`,
    '  install -m 600 /dev/null "$marker"',
    '  mount --bind "$real" "$real"',
    "fi",
    'mount -o remount,bind,ro "$real"',
    // Whatever held the workspace before the mount still has a writable way in.
    `end_writers || { echo 'programs keep restarting' >&2; exit 1; }`,
    ...INSPECT,
  ];
}

/** Stops every writer, mounts the workspace read-only and prints the fingerprint of its files. */
export function sealCommand(guest: SealGuest = GUEST) {
  return asRoot("seal", sealLines(guest), guest);
}

/** Prints the fingerprint again, or exits `SEAL_BROKEN_EXIT`. */
export function inspectSealCommand(guest: SealGuest = GUEST) {
  return asRoot("inspect", [...MOUNT_CHECKS, ...INSPECT], guest);
}

/** For a start of a kept machine that was sealed and never restarted; otherwise does nothing. */
export function liftSealCommand(guest: SealGuest = GUEST) {
  const lift = asRoot(
    "lift",
    [
      ...MOUNT_CHECKS,
      'if mounted && read_only; then umount -l -- "$real"; fi',
      'rm -f -- "$marker"',
    ],
    guest,
  );
  return `if [ -e ${shellQuote(guest.marker)} ]; then ${lift}; fi`;
}
