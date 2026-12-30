# Sourced by the Harness shell tests of a script that writes a file another process may have open (lib/rename-busy.cjs).
#
#   busy_rename <how many renames fail> <end of the target's path> <log> <command…>
#   busy_tries <log>
#
# busy_rename runs the command with fixtures/busy-rename.cjs in every node it starts: there the first renames onto the
# target are refused with EPERM, as on Windows. The end of the path begins with no slash: Git Bash would make a Windows
# path of it. busy_tries prints how many renames were tried.
BUSY_FIXTURE="$(cd "$(dirname "${BASH_SOURCE[0]}")/fixtures" && { pwd -W 2>/dev/null || pwd -P; })/busy-rename.cjs"
busy_rename() {
    local n="$1" target="$2" log="$3"
    shift 3
    : >"$log"
    BUSY_RENAMES="$n" BUSY_TARGET="$target" BUSY_LOG="$log" NODE_OPTIONS="${NODE_OPTIONS:+$NODE_OPTIONS }--require \"$BUSY_FIXTURE\"" "$@"
}
busy_tries() { grep -c try "$1"; }
