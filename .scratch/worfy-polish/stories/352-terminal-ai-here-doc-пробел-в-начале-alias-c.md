# Code story — worfy-polish 352: Terminal AI в shell: here-doc, пробел в начале команды, глобальный alias

Kind: pr · Epic: worfy-polish · Ticket: 352 · PR: - · Language: ru

## 1. Что было не так

Строка `# …` внутри here-doc уходила модели, и в файл попадала её команда. Команда с пробелом в начале должна оставаться в shell, но её
следующие строки уходили как запрос Suggestion, а при `hist_reduce_blanks` в контекст попадала и она сама. Глобальный alias `C` ломал shell integration.

- Требование: [Что происходит](../issues/352-terminal-ai-here-doc-пробел-в-начале-alias-c.md#что-происходит)

## 2. Пробел читается до того, как zsh его срежет

Code: `src/main/terminal/zsh/integration.zsh:69-73` · key lines: 71

```zsh
__worfy_zshaddhistory() {
  builtin emulate -L zsh
  [[ $1 == [[:blank:]]* ]] && __worfy_private=1 || __worfy_private=0
  builtin return 0
}
```

- Что делает: запоминает, начиналась ли команда с пробела или tab-а. `$1` здесь — все её строки, как они набраны.
- Почему здесь: ticket велит помнить набранное до того, как zsh изменит строку; preexec получает строку уже из истории.
- Без него: при `hist_reduce_blanks` текст команды уходит в контекст модели.
- Требование: [Что делаем](../issues/352-terminal-ai-here-doc-пробел-в-начале-alias-c.md#что-делаем)
- Риски и пробелы test-ов: команду из истории, где пробел уже срезан, правило считает обычной. Если `zshaddhistory` пользователя обрывается ошибкой (например, glob без совпадений), zsh этот hook не вызывает.

## 3. Команда без текста и сброс признака

Code: `src/main/terminal/zsh/integration.zsh:90-100` · key lines: 95

```zsh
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
```

- Что делает: печатает E с текстом команды, только если пробела не было ни в набранном, ни в `$1`.
- Почему здесь: `integration.zsh` назван в ticket-е; E — единственный путь текста команды в main.
- Без него: main получил бы текст. Проверка `$1` остаётся на случай, когда пользователь очистил `zshaddhistory_functions`; тогда залипнуть признаку не даёт сброс в precmd.
- Требование: [Что делаем](../issues/352-terminal-ai-here-doc-пробел-в-начале-alias-c.md#что-делаем)
- Риски и пробелы test-ов: если пользователь очистил этот список и включил `hist_reduce_blanks`, пробел не увидит никто.

## 4. Следующие строки той же команды

Code: `src/main/terminal/zsh/rc.d/10-assist.zsh:241-249` · key lines: 243, 248

```zsh
_worfy_assist_private() {
  builtin emulate -L zsh
  [[ $1 == [[:blank:]]* || $PREBUFFER == [[:blank:]]* ]]
}

_worfy_assist_ask() {
  builtin emulate -L zsh
  ! _worfy_assist_private "$2" || builtin return 1
  _worfy_assist_enabled "$1" || builtin return 1
```

- Что делает: не отдаёт строку, если с пробела начинается она или команда, которую она продолжает.
- Почему здесь: `_worfy_assist_ask` назван в ticket-е; через него идут запросы всех трёх функций.
- Без него: пароль, набранный в теле here-doc, уходит модели после паузы.
- Требование: [Что делаем](../issues/352-terminal-ai-here-doc-пробел-в-начале-alias-c.md#что-делаем)
- Риски и пробелы test-ов: проверены here-doc и кавычка; `$(…)` проверен только для текста команды.

## 5. Command request только на первой строке

Code: `src/main/terminal/zsh/rc.d/40-command-request.zsh:30-36` · key lines: 33

```zsh
_worfy_request_ask() {
  builtin emulate -L zsh -o extended_glob
  builtin local REPLY id
  [[ $CONTEXT == start && $BUFFER == '# '*[^[:space:]]* && $BUFFER != *[$'\n\r']* ]] || builtin return 1
  # Fails, and sends nothing, with Command request off in the settings.
  _worfy_assist_ask request "$BUFFER" || builtin return 1
  __worfy_request_id=$REPLY __worfy_request_fresh=1
```

- Что делает: вне первой строки команды отказывается, и Enter работает как обычно.
- Почему здесь: файл и условие названы в ticket-е.
- Без него: комментарий в here-doc заменяется командой модели и пишется в файл.
- Требование: [Что делаем](../issues/352-terminal-ai-here-doc-пробел-в-начале-alias-c.md#что-делаем)
- Риски и пробелы test-ов: not recorded

## 6. Script-ы читаются с выключенными alias-ами

Code: `src/main/terminal/zsh/zshrc.zsh:25-41` · key lines: 26, 39

```zsh
  [[ -o 'aliases' ]] && __worfy_aliases=1 || __worfy_aliases=0
  builtin 'unsetopt' 'aliases'
  {
    builtin 'source' "$__worfy_dir/integration.zsh"
    # Read at the top level, as the user's files are: a script's `typeset` makes a global, not a local.
    () {
      builtin emulate -L zsh
      builtin typeset -ga __worfy_rc_scripts
      __worfy_rc_scripts=("$__worfy_dir"/rc.d/*.zsh(N))
    }
    for __worfy_rc_script in "${__worfy_rc_scripts[@]}"; do
      builtin 'source' "$__worfy_rc_script"
    done
  } always {
    (( __worfy_aliases )) && builtin 'setopt' 'aliases'
    builtin 'unset' __worfy_rc_script __worfy_rc_scripts __worfy_aliases
  }
```

- Что делает: выключает alias-ы на время чтения файлов worfy и возвращает настройку пользователя. Слова самого переключения в кавычках: блок разбирается при включённых alias-ах.
- Почему здесь: zsh подставляет alias при чтении script-а. Ticket просил кавычки; этот способ закрывает все слова сразу, причина записана в «Итог».
- Без него: `__worfy_osc C` превращается в `__worfy_osc | wc -l`, и worfy не узнаёт о старте команды.
- Требование: [Что делаем](../issues/352-terminal-ai-here-doc-пробел-в-начале-alias-c.md#что-делаем)
- Риски и пробелы test-ов: возврат настройки после Ctrl+C проверен руками на настоящем zsh, отдельного test-а нет. Слова внутри `$(…)` и `<(…)` zsh разбирает при выполнении, alias там ещё сработает.

## 7. Что сознательно не меняли

- Suggestion из истории на строке продолжения: она не покидает shell.
- `redact.ts` и Masking: это ticket 353.

## 8. Как проверено

- Test-ы на настоящем zsh с временным HOME: `terminal-shell-integration`, `terminal-ai-zle`, `-suggest`, `-next-command`, `-request`, exit 0. Новые с `--repeats 9`, exit 0.
- 13 mutant-ов и ещё 9 после review, все красные.
- `pnpm lint`, `pnpm typecheck` — exit 0. gate fast не запускался: полный run — CI.

## Проверить себя

### 1. Почему пробел читают в zshaddhistory, а не в preexec?
Ответ: preexec получает строку из истории, где `hist_reduce_blanks` пробел уже срезал. `zshaddhistory` получает набранное.
Строки: `src/main/terminal/zsh/integration.zsh:69-73`

### 2. Команда с пробелом прервана Ctrl+C посреди here-doc. Почему следующая видна?
Ответ: перед каждым prompt-ом precmd сбрасывает признак, а следующая команда ставит его заново по своей первой строке.
Строки: `src/main/terminal/zsh/integration.zsh:75-78`

### 3. Почему возврат alias-ов стоит в блоке always?
Ответ: прерывание во время чтения бросает остаток файла. Без always пользователь остался бы в shell без своих alias-ов.
Строки: `src/main/terminal/zsh/zshrc.zsh:38-41`
