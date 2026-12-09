#!/bin/sh
# worfy status line bridge, entry: copies the `rate_limits` object that Claude Code passes to the
# status line command into statusline-limits.json in worfy's data folders, where worfy reads its
# Limits (ticket worfy-mvp/22), and passes stdin to the user's own status line command, whose output
# and exit code come through unchanged.
#
# The .app ships this file in Contents/Resources, and worfy copies it, with the .mjs, into the Harness
# home right before it points the user's `statusLine` at it there (worfy-harness-standalone ticket 04),
# so removing the app does not break the status line:
#
#   "statusLine": {"type": "command", "command": "/Users/you/.claude/worfy-harness/statusline-bridge.sh 'bash ~/.claude/statusline.sh'"}
#
# Builds before that ticket named the copy in Contents/Resources; it stays at that path for them
# until the Harness migration form repoints their `statusLine` (ADR-0040, ADR-0047).
#
# The Limits are written by statusline-bridge.mjs next to this file (Node, worfy-windows ticket 08),
# which answers `written` when it wrote them. When node is missing, fails or answers anything else (a
# version manager's shim with no version, a Node too old for the script, a stub that exits 0, input
# the script could not use), they are written as before through jq, which macOS 15
# ships as /usr/bin/jq. The user's command is run here, never by the Node script: whatever happens to
# the Limits, the user's status line keeps its output and exit code (Claude Code shows the line only
# on exit 0). Both files ship in Contents/Resources (electron-builder.yml) and sit next to each other
# in the Harness home too.
#
# Without an argument it prints nothing. It writes nothing but that one file per folder, only into
# a folder that exists (worfy has run), and never fails the status line.
#
# Run it by absolute path, as worfy writes it into `statusLine`; a bare-name call takes the jq path.
# With no `/` in `$0` nothing says where this file is: neither `.` nor what PATH finds is it for
# sure, and either can be the current folder, which is the user's project, so no .mjs is run.
case $0 in
  */*) here=${0%/*} ;;
  *) here= ;;
esac

# stdin as it is, trailing newlines included.
input=$(cat; printf x)
input=${input%x}

# `--worfy-account <id>` first (worfy-accounts ticket 07): the status line of a Vendor account's folder, whose
# Limits go to statusline-limits-<id>.json; the first account's folder names none and keeps statusline-limits.json.
# An id that is not an account's as worfy makes them (lowercase letters, digits and `-`, 4 to 64) writes nothing.
# The letters are listed one by one: a range such as a-z may take in capitals in some locales.
named=
account=
if [ "${1:-}" = --worfy-account ] && [ $# -ge 2 ]; then
  named=1
  account=$2
  shift 2
fi
file=statusline-limits.json
if [ -n "$named" ]; then
  case $account in
    -* | *[!abcdefghijklmnopqrstuvwxyz0123456789-]*) file= ;;
    *-first) ;;
    *) if [ ${#account} -ge 4 ] && [ ${#account} -le 64 ]; then file="statusline-limits-$account.json"; else file=; fi ;;
  esac
fi

# Only a `written` from the script counts: a `node` that exits 0 without running it (a stub, a shim
# that prints a hint) or a script that wrote nothing leaves the Limits to jq.
limits_by_node() {
  [ -n "$here" ] && command -v node >/dev/null 2>&1 && [ -f "$here/statusline-bridge.mjs" ] || return 1
  if [ -n "$named" ]; then
    [ "$(printf '%s' "$input" | node "$here/statusline-bridge.mjs" --worfy-account "$account" --worfy-limits-only 2>/dev/null)" = written ]
  else
    [ "$(printf '%s' "$input" | node "$here/statusline-bridge.mjs" --worfy-limits-only 2>/dev/null)" = written ]
  fi
}

# Written beside the target and renamed over it, so worfy never reads half a file.
copy_limits() {
  [ -d "$1" ] || return 0
  tmp="$1/.$file.$$"
  if printf '%s\n' "$limits" >"$tmp" 2>/dev/null; then
    mv -f "$tmp" "$1/$file" 2>/dev/null || rm -f "$tmp"
  fi
}

limits_by_jq() {
  [ -n "$file" ] || return 0
  command -v jq >/dev/null 2>&1 || return 0
  limits=$(printf '%s' "$input" | jq -c '.rate_limits | select(type == "object")' 2>/dev/null)
  [ -n "$limits" ] || return 0
  if [ -n "${WORFY_DATA_DIR:-}" ]; then
    copy_limits "$WORFY_DATA_DIR"
  else
    copy_limits "$HOME/Library/Application Support/worfy"
    copy_limits "$HOME/Library/Application Support/worfy-dev"
  fi
}

limits_by_node || limits_by_jq

if [ $# -gt 0 ]; then
  printf '%s' "$input" | sh -c "$1"
fi
