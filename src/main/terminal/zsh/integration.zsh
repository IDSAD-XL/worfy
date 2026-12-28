# worfy: shell integration of a Terminal's zsh. Prints the OSC 633 sequences of VS Code's shell
# integration (https://code.visualstudio.com/docs/terminal/shell-integration), which main reads out
# of the output (src/main/terminal/osc.ts):
#
#   A, B        the prompt starts and ends: invisible insertions %{…%} at the ends of PS1
#   E;<line>    the command line about to run, escaped: \ to \\, ; and codes 0x20 and below to \xHH
#   C           the command starts
#   D;<code>    the command finished, with its exit code
#   P;Cwd=<dir> the current folder, escaped as E
#   P;Jobs=<pids> the pids of the shell's jobs, running or stopped, by commas; empty once the last has gone
#
# Unlike VS Code, every sequence ends with the nonce of this shell (;<nonce>): a program run in the
# Terminal does not know it, so it cannot forge one. A command that starts with a space gets C and D
# but no E: none of its lines reaches worfy (zsh's HIST_IGNORE_SPACE convention; a tab counts too).

builtin autoload -Uz add-zsh-hook

# Not exported even under the user's `setopt allexport`: zshrc.zsh takes the export off every
# __worfy_ variable once this file and rc.d/ are read.
__worfy_executed=0
__worfy_private=0   # 1 from a command that starts with a space to the next prompt
__worfy_jobs=''     # what the last P;Jobs said
__worfy_prompt_start=$'%{\e]633;A;'"$__worfy_nonce"$'\a%}'
__worfy_prompt_end=$'%{\e]633;B;'"$__worfy_nonce"$'\a%}'

# Prints one sequence: 633;<body>;<nonce>.
__worfy_osc() {
  builtin printf '\e]633;%s;%s\a' "$1" "$__worfy_nonce"
}

# Escapes $1 into __worfy_escaped: \ to \\, ; and codes 0x20 and below to \xHH, and so the C1
# controls U+0080–U+009F (xterm.js ends an OSC on U+009C). Bytes, not characters: the bytes of any
# other non-ASCII character pass as they are; a C1 control is the UTF-8 pair C2 80–C2 9F.
__worfy_escape() {
  builtin emulate -L zsh -o extended_glob
  builtin local LC_ALL=C out=${1//\\/\\\\} char code
  out=${out//;/\\x3b}
  out=${out// /\\x20}
  while [[ $out == (#b)*([[:cntrl:]])* ]]; do
    char=$match[1]
    out=${out//$char/\\x${(l:2::0:)$(( [##16] #char ))}}
  done
  if [[ $out == *$'\xc2'* ]]; then
    for (( code = 0x80; code <= 0x9f; code++ )); do
      char=${(#)code}
      out=${out//$'\xc2'$char/\\x${(l:2::0:)$(( [##16] code ))}}
    done
  fi
  builtin typeset -g __worfy_escaped=$out
}

# Puts A at the start of PS1 and B at its end, unless they are there: worfy's preexec takes them
# out, and a prompt framework may build PS1 anew on every prompt.
__worfy_wrap_prompt() {
  builtin emulate -L zsh
  [[ $PS1 == *"$__worfy_prompt_start"* ]] || PS1=$__worfy_prompt_start$PS1
  [[ $PS1 == *"$__worfy_prompt_end"* ]] || PS1=$PS1$__worfy_prompt_end
}

# Keeps worfy's precmd the last of precmd_functions: the hooks of prompt frameworks that build PS1
# run before it, so A and B land in the PS1 they built.
__worfy_precmd_last() {
  builtin emulate -L zsh
  [[ ${precmd_functions[-1]} == __worfy_precmd ]] && builtin return 0
  precmd_functions=(${precmd_functions:#__worfy_precmd} __worfy_precmd)
}

# zshaddhistory: zsh runs it for every command it read, before preexec. $1 is all the lines of the
# command as they were typed; the $1 of preexec comes out of the history, where HIST_REDUCE_BLANKS
# has cut the space at the start. Status 0: whether the line is saved is not worfy's to say.
__worfy_zshaddhistory() {
  builtin emulate -L zsh
  [[ $1 == [[:blank:]]* ]] && __worfy_private=1 || __worfy_private=0
  builtin return 0
}

# Says which jobs the shell has in the background, for the question before a Terminal closes (worfy-polish
# ticket 562): only when that changed. A job the shell disowned (&!, disown) is not among them.
__worfy_tell_jobs() {
  builtin emulate -L zsh
  builtin zmodload -i zsh/parameter 2>/dev/null || builtin return 0
  builtin local state part
  builtin local -a pids
  # A state is `running:+:<pid>=<state>:<pid>=<state>…`, one pid for each process of a pipeline.
  for state in "${(@v)jobstates}"; do
    for part in "${(@s.:.)state}"; do
      [[ $part == <->=* ]] && pids+=("${part%%=*}")
    done
  done
  [[ ${(j:,:)pids} == "$__worfy_jobs" ]] && builtin return 0
  __worfy_jobs=${(j:,:)pids}
  __worfy_osc "P;Jobs=$__worfy_jobs"
}

__worfy_precmd() {
  builtin local code=$?
  builtin emulate -L zsh
  __worfy_private=0
  # D only after a command ran: an empty line or Ctrl+C at the prompt ran none.
  if (( __worfy_executed )); then
    __worfy_osc "D;$code"
    __worfy_executed=0
  fi
  __worfy_escape "$PWD"
  __worfy_osc "P;Cwd=$__worfy_escaped"
  __worfy_tell_jobs
  __worfy_wrap_prompt
  __worfy_precmd_last
}

__worfy_preexec() {
  builtin emulate -L zsh
  PS1=${PS1//"$__worfy_prompt_start"/}
  PS1=${PS1//"$__worfy_prompt_end"/}
  __worfy_executed=1
  if (( ! __worfy_private )) && [[ $1 != [[:blank:]]* ]]; then
    __worfy_escape "$1"
    __worfy_osc "E;$__worfy_escaped"
  fi
  __worfy_osc C
}

add-zsh-hook zshaddhistory __worfy_zshaddhistory
add-zsh-hook precmd __worfy_precmd
add-zsh-hook preexec __worfy_preexec
