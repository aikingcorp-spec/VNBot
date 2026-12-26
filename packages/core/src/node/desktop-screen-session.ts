type ScreenLayout = { displayNumber: string | number; display: string };

const DESKTOP_PORTAL = "/usr/libexec/xdg-desktop-portal";
const DESKTOP_PORTAL_GTK = "/usr/libexec/xdg-desktop-portal-gtk";

function screenSessionPaths(displayNumber: string) {
  return {
    bus: `/tmp/rakazo/dbus-session-${displayNumber}`,
    dbusPid: `/tmp/rakazo/dbus-pid-${displayNumber}`,
    portalPid: `/tmp/rakazo/portal-pid-${displayNumber}`,
    gtkPid: `/tmp/rakazo/portal-gtk-pid-${displayNumber}`,
    portalLog: `/tmp/rakazo/portal-${displayNumber}.log`,
    gtkLog: `/tmp/rakazo/portal-gtk-${displayNumber}.log`,
  };
}

function portalStartLine(binary: string, display: string, log: string) {
  return `DISPLAY=${display} DBUS_SESSION_BUS_ADDRESS="$DBUS_SESSION_BUS_ADDRESS" nohup ${binary} 8>&- 9>&- </dev/null >${log} 2>&1 &`;
}

// dbus-daemon copies its own environment into the activation environment.
// Publish the screen display before any backend starts, or an activated GTK
// portal inherits the image display and the explicitly started one exits.
function screenActivationLine(display: string) {
  return `if command -v dbus-update-activation-environment >/dev/null 2>&1; then dbus-update-activation-environment DISPLAY=${display} || exit 1; fi`;
}

function screenClaimGtkLines(display: string, log: string) {
  return [
    "screen_claim_gtk() {",
    `  ${portalStartLine(DESKTOP_PORTAL_GTK, display, log)}`,
    "  screen_gtk_pid=$!",
    "  screen_gtk_ready=0",
    "  for i in $(seq 1 50); do",
    // Right after the fork the pid still runs the shell or nohup until it execs the portal.
    '    screen_starting "$screen_gtk_pid" xdg-desktop-portal-gtk || break',
    "    if dbus-send --session --print-reply --dest=org.freedesktop.DBus \\",
    "        /org/freedesktop/DBus org.freedesktop.DBus.NameHasOwner \\",
    "        string:org.freedesktop.impl.portal.desktop.gtk 2>/dev/null | grep -q 'boolean true'; then",
    "      screen_gtk_ready=1",
    "      break",
    "    fi",
    "    sleep 0.1",
    "  done",
    '  if [ "$screen_gtk_ready" -ne 1 ]; then',
    '    if screen_live "$screen_gtk_pid" xdg-desktop-portal-gtk; then',
    '      kill "$screen_gtk_pid" 2>/dev/null || true',
    '      kill -KILL "$screen_gtk_pid" 2>/dev/null || true',
    "    fi",
    "    echo 'screen file chooser did not claim the bus' >&2",
    "    exit 1",
    "  fi",
    '  screen_record "$screen_gtk_pid" "$screen_gtk_pid_file"',
    "}",
  ];
}

// Pid files outlive the container, and the kernel reuses the numbers.
// Trust a recorded pid only when its start time and executable still match.
function screenSessionMatchers() {
  return [
    "screen_starttime() {",
    '  screen_stat=$(cat "/proc/$1/stat" 2>/dev/null) || return 1',
    '  case "$screen_stat" in',
    "    *')'*) ;;",
    "    *) return 1 ;;",
    "  esac",
    // Field 22 of stat is field 20 after the last ')'. $20 is not that field.
    // biome-ignore lint/suspicious/noTemplateCurlyInString: shell parameter expansion
    "  screen_rest=${screen_stat##*)}",
    "  set -f",
    "  set -- $screen_rest",
    "  set +f",
    '  [ "$#" -ge 20 ] || return 1',
    // biome-ignore lint/suspicious/noTemplateCurlyInString: shell parameter expansion
    "  case \"${20}\" in ''|*[!0-9]*) return 1 ;; esac",
    // biome-ignore lint/suspicious/noTemplateCurlyInString: shell parameter expansion
    "  screen_starttime_value=${20}",
    "}",
    "screen_record() {",
    '  screen_starttime "$1" || return 1',
    '  printf \'%s %s\\n\' "$1" "$screen_starttime_value" >"$2"',
    "}",
    // A pid this script just forked. Start time is recorded after the claim.
    "screen_live() {",
    "  case \"$1\" in ''|*[!0-9]*|0|1) return 1 ;; esac",
    '  kill -0 "$1" 2>/dev/null || return 1',
    '  case "$(readlink "/proc/$1/exe" 2>/dev/null || true)" in',
    '    */"$2"|"$2") return 0 ;;',
    "  esac",
    "  return 1",
    "}",
    "screen_starting() {",
    '  kill -0 "$1" 2>/dev/null || return 1',
    '  case "$(readlink "/proc/$1/exe" 2>/dev/null || true)" in',
    '    */"$2"|"$2"|*/bash|*/dash|*/sh|*/nohup) return 0 ;;',
    "  esac",
    "  return 1",
    "}",
    "screen_recorded() {",
    '  [ -r "$1" ] || return 1',
    "  screen_recorded_exe=$2",
    '  screen_line=$(cat "$1" 2>/dev/null || true)',
    '  case "$screen_line" in',
    "    *' '*) ;;",
    "    *) return 1 ;;",
    "  esac",
    // biome-ignore lint/suspicious/noTemplateCurlyInString: shell parameter expansion
    "  screen_recorded_pid=${screen_line%% *}",
    // biome-ignore lint/suspicious/noTemplateCurlyInString: shell parameter expansion
    "  screen_recorded_start=${screen_line#* }",
    '  case "$screen_recorded_start" in',
    "    *' '*) return 1 ;;",
    "  esac",
    "  case \"$screen_recorded_pid\" in ''|*[!0-9]*|0|1) return 1 ;; esac",
    "  case \"$screen_recorded_start\" in ''|*[!0-9]*) return 1 ;; esac",
    '  kill -0 "$screen_recorded_pid" 2>/dev/null || return 1',
    '  screen_starttime "$screen_recorded_pid" || return 1',
    '  [ "$screen_starttime_value" = "$screen_recorded_start" ] || return 1',
    '  case "$(readlink "/proc/$screen_recorded_pid/exe" 2>/dev/null || true)" in',
    '    */"$screen_recorded_exe"|"$screen_recorded_exe") return 0 ;;',
    '    */"$screen_recorded_exe (deleted)"|"$screen_recorded_exe (deleted)") return 0 ;;',
    "  esac",
    "  return 1",
    "}",
    "screen_stop_recorded() {",
    '  if screen_recorded "$1" "$2"; then',
    '    kill "$screen_recorded_pid" 2>/dev/null || true',
    '    kill -KILL "$screen_recorded_pid" 2>/dev/null || true',
    "  fi",
    '  rm -f "$1"',
    "}",
  ];
}

// One GTK portal process draws on a single DISPLAY. The boot backend stays on
// displayStart; every other screen needs its own session bus and backend.
export function renderStartScreenSessionCommand(
  index: number | undefined,
  displayStart: number,
  layout: ScreenLayout,
) {
  if (index === 0) return [];
  const paths = screenSessionPaths(String(layout.displayNumber));
  const lines = [
    `screen_bus_file=${paths.bus}`,
    `screen_dbus_pid_file=${paths.dbusPid}`,
    `screen_portal_pid_file=${paths.portalPid}`,
    `screen_gtk_pid_file=${paths.gtkPid}`,
    ...screenSessionMatchers(),
    ...screenClaimGtkLines(layout.display, paths.gtkLog),
    "screen_portals=0",
    `if [ -x ${DESKTOP_PORTAL} ] && [ -x ${DESKTOP_PORTAL_GTK} ]; then screen_portals=1; fi`,
    "screen_bus_alive=0",
    'if [ -r "$screen_bus_file" ] && screen_recorded "$screen_dbus_pid_file" dbus-daemon; then screen_bus_alive=1; fi',
    'if [ "$screen_bus_alive" -eq 0 ]; then',
    '  screen_stop_recorded "$screen_portal_pid_file" xdg-desktop-portal',
    '  screen_stop_recorded "$screen_gtk_pid_file" xdg-desktop-portal-gtk',
    '  screen_stop_recorded "$screen_dbus_pid_file" dbus-daemon',
    '  rm -f "$screen_bus_file"',
    "    if command -v dbus-launch >/dev/null 2>&1; then",
    `      eval "$(DISPLAY=${layout.display} dbus-launch --sh-syntax 8>&- 9>&-)"`,
    // biome-ignore lint/suspicious/noTemplateCurlyInString: generated shell parameter expansion
    '      if [ -z "${DBUS_SESSION_BUS_ADDRESS:-}" ] || [ -z "${DBUS_SESSION_BUS_PID:-}" ]; then echo \'screen session bus did not start\' >&2; exit 1; fi',
    '      printf \'export DBUS_SESSION_BUS_ADDRESS=%q\\nexport DBUS_SESSION_BUS_PID=%q\\n\' "$DBUS_SESSION_BUS_ADDRESS" "$DBUS_SESSION_BUS_PID" >"$screen_bus_file"',
    '      screen_record "$DBUS_SESSION_BUS_PID" "$screen_dbus_pid_file"',
    `      ${screenActivationLine(layout.display)}`,
    '      if [ "$screen_portals" -eq 1 ]; then',
    "        screen_claim_gtk",
    `        ${portalStartLine(DESKTOP_PORTAL, layout.display, paths.portalLog)}`,
    '        screen_record "$!" "$screen_portal_pid_file"',
    "      fi",
    "      unset DBUS_SESSION_BUS_ADDRESS DBUS_SESSION_BUS_PID",
    "    fi",
    "  else",
    '    . "$screen_bus_file"',
    `    ${screenActivationLine(layout.display)}`,
    '    if [ "$screen_portals" -eq 1 ]; then',
    '      if ! screen_recorded "$screen_gtk_pid_file" xdg-desktop-portal-gtk; then',
    "        screen_claim_gtk",
    "      fi",
    '      if ! screen_recorded "$screen_portal_pid_file" xdg-desktop-portal; then',
    `        ${portalStartLine(DESKTOP_PORTAL, layout.display, paths.portalLog)}`,
    '        screen_record "$!" "$screen_portal_pid_file"',
    "      fi",
    "    fi",
    "    unset DBUS_SESSION_BUS_ADDRESS DBUS_SESSION_BUS_PID",
    "  fi",
  ];
  if (index !== undefined) return lines;
  return [`if [ "$desktop_display" != "${displayStart}" ]; then`, ...lines, "fi"];
}

export function renderStopScreenSessionCommand(
  index: number | undefined,
  displayStart: number,
  layout: ScreenLayout,
) {
  if (index === 0) return [];
  const paths = screenSessionPaths(String(layout.displayNumber));
  const lines = [
    ...screenSessionMatchers(),
    `screen_stop_recorded ${paths.portalPid} xdg-desktop-portal`,
    `screen_stop_recorded ${paths.gtkPid} xdg-desktop-portal-gtk`,
    `screen_stop_recorded ${paths.dbusPid} dbus-daemon`,
    `rm -f ${paths.bus}`,
  ];
  if (index !== undefined) return lines;
  return [`if [ "$desktop_display" != "${displayStart}" ]; then`, ...lines, "fi"];
}
