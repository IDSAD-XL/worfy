# worfy: Fix of Terminal AI. The button is in the header of the Terminal Node, not in the shell, and
# its answer may take half a minute: the user may type meanwhile. Only the shell sees the line, so it
# is the shell that keeps the answer from replacing a line the user went on with.
#
#   - `fix <id>` from main: the button was pressed. The line as it is now is remembered. main says it
#     again after every hello while it asks: the link may have been closed, for a command that just
#     ended or a widget of the user's, when the first one or the `cancel` went. A button pressed while
#     such a widget was open (fzf on Ctrl+R) is about the line before it, not the one chosen in it.
#   - The line changes: the Fix is over. main hears `cancel <id>` — the id alone, nothing of the line —
#     cuts the request and the button says "Cancelled".
#   - `fixed <id>` from main: the `insert` right after it is the answer. It is taken only into the line
#     the button was pressed on; one that crossed the `cancel` on its way is dropped, and a grey note
#     says so.
#
# An `insert` without `fixed` before it (the ⌘I panel) is taken as before.

# Only where rc.d/10-assist.zsh set its widget up: it does that only where a line is edited.
(( ${+functions[_worfy_assist_send]} && ${+functions[_worfy_assist_on_insert]} )) || builtin return 0

builtin typeset -gi __worfy_fix_id=0       # the id of the Fix that is open; 0: none
builtin typeset -gi __worfy_fix_changed=0  # 1: the line changed since it was asked
builtin typeset -g __worfy_fix_line=''     # the line the button was pressed on
builtin typeset -gi __worfy_fix_drop=0     # 1: the next insert answers a Fix whose line changed

# fix <id>
_worfy_assist_on_fix() {
  builtin emulate -L zsh
  [[ $1 == <1-> ]] || builtin return 0
  if (( $1 == __worfy_fix_id )); then
    (( __worfy_fix_changed )) && _worfy_assist_send cancel $1
    builtin return 0
  fi
  __worfy_fix_id=$1 __worfy_fix_changed=0 __worfy_fix_line=$BUFFER
  (( __worfy_assist_guard_lined )) || builtin return 0
  __worfy_fix_line=$__worfy_assist_guard_line
  _worfy_fix_line_changed
}

# The line changed (__worfy_assist_line_hooks; also called for a new prompt, whose line is empty).
_worfy_fix_line_changed() {
  builtin emulate -L zsh
  (( __worfy_fix_id && ! __worfy_fix_changed )) && [[ $BUFFER != "$__worfy_fix_line" ]] || builtin return 0
  __worfy_fix_changed=1
  _worfy_assist_send cancel $__worfy_fix_id
  builtin return 0
}
__worfy_assist_line_hooks+=(_worfy_fix_line_changed)

# fixed <id>. An id not known here: no `fix` of it got through, so nobody knows the line the button was
# pressed on, and only an empty one has nothing to lose.
_worfy_assist_on_fixed() {
  builtin emulate -L zsh
  if [[ $1 == <1-> ]] && (( $1 == __worfy_fix_id )); then
    [[ $BUFFER == "$__worfy_fix_line" ]] && (( ! __worfy_fix_changed )) && __worfy_fix_drop=0 || __worfy_fix_drop=1
  else
    [[ -z $BUFFER ]] && __worfy_fix_drop=0 || __worfy_fix_drop=1
  fi
  __worfy_fix_id=0 __worfy_fix_line=''
  builtin return 0
}

# The handler of `insert`, wrapped once, however often this script is read. The wrapper keeps the name
# _worfy_assist_on_insert, as the one of rc.d/40-command-request.zsh does.
if (( ! ${+functions[_worfy_fix_insert_was]} )); then
  functions[_worfy_fix_insert_was]=$functions[_worfy_assist_on_insert]
  _worfy_assist_on_insert() {
    if (( __worfy_fix_drop )); then
      __worfy_fix_drop=0
      _worfy_assist_status 'Fix cancelled: the line changed'
      builtin return 0
    fi
    _worfy_fix_insert_was "$@"
  }
fi
