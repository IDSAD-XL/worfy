# 352 — Terminal AI в shell: here-doc, пробел в начале команды, глобальный alias

Type: task
Status: done 2026-12-23T23:45Z
PR: #3350
Branch: worfy-polish/352
Blocked by: None — can start immediately
Source: чтение `src/main/terminal/zsh/` на main `2fa900806`, 2026-12-24; три дефекта, каждый с красным test-ом на настоящем zsh

Кто: агент. Глубина review — `medium`.

## Что происходит

1. **Строка `# …` внутри here-doc уходит модели, а в файл попадает её команда.** `cat > notes.md <<END`, Enter, `# list big files`, Enter:
   появляется «asking Claude…», строку заменяет команда, она и пишется в файл. `rc.d/40-command-request.zsh` не смотрит, первая ли это
   строка команды.
2. **Команда с пробелом в начале попадает к модели**, хотя `docs/features/terminal.md` обещает, что она остаётся в shell.
   (а) Продолжение такой команды (` cat > .env <<END`, следующая строка с паролем) уходит как запрос Suggestion: `rc.d/10-assist.zsh`
   (`_worfy_assist_ask`) смотрит только на текущую строку.
   (б) При `setopt hist_reduce_blanks` в `.zshrc` zsh срезает пробел до preexec: `integration.zsh` и `rc.d/30-next-command.zsh` получают
   `$1` уже без него, и текст команды уходит в контекст.
3. **Глобальный alias с именем `C`** (`alias -g C='| wc -l'`) ломает shell integration: `__worfy_osc C` без кавычек, worfy не узнаёт о старте
   команды, а перед каждым выводом стоит лишнее число.

## Что делаем

- Command request работает только на первой строке команды (`$CONTEXT == start`); строка продолжения принимается как обычная.
- Команда, чья первая строка начинается с пробела, не отдаёт ничего ни одной своей строкой: ни Suggestion, ни Next command, ни контекст.
  Пробел запоминается по тому, что набрано, до того как zsh изменит строку; следующая команда без пробела работает как обычно, и после Ctrl+C тоже.
- Слова в script-ах, которые может раскрыть глобальный alias (одиночные аргументы без кавычек), стоят в кавычках во всех файлах папки.

## Готово, когда

- [x] Test: `# …` внутри here-doc и внутри незакрытой кавычки остаётся текстом, запроса нет; на первой строке Command request работает.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/terminal-ai-request.test.ts` exit 0 · mac - · a9951f8ec2b8864b965e64f770e49bf513d126d8
- [x] Test: продолжение команды с пробелом в начале не уходит; с `hist_reduce_blanks` её текста нет ни в контексте, ни в Next command; следующая команда видна.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/terminal-shell-integration.test.ts test/contract/terminal-ai-suggest.test.ts test/contract/terminal-ai-next-command.test.ts test/contract/terminal-ai-zle.test.ts` exit 0 · mac - · a9951f8ec2b8864b965e64f770e49bf513d126d8
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/terminal-shell-integration.test.ts test/contract/terminal-ai-suggest.test.ts` exit 0 · mac - · 3e6da1eed6bbd1342da530d67eca101ee482298f
- [x] Test: с глобальными alias-ами `C`, `E`, `D` старт и конец команды доходят до worfy, вывод без лишнего.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/terminal-shell-integration.test.ts` exit 0 · mac - · a9951f8ec2b8864b965e64f770e49bf513d126d8
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/terminal-shell-integration.test.ts` exit 0 · mac - · 3e6da1eed6bbd1342da530d67eca101ee482298f
- [x] Документы, где это описано (`docs/features/`), обновлены. Mutant-ы красные.
  - evidence: test-run pass · `pnpm lint` exit 0 · mac - · a9951f8ec2b8864b965e64f770e49bf513d126d8
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3346 · - - · cfc0cc9231df639bf965bde3206b1a3d740a242f

## Где в коде

- `src/main/terminal/zsh/integration.zsh`
- `src/main/terminal/zsh/rc.d/10-assist.zsh`, `30-next-command.zsh`, `40-command-request.zsh`

## Итог

Все три дефекта подтверждены test-ами на настоящем zsh, красными до правки.

**Решения.**

- **Command request** спрашивает только при `$CONTEXT == start`. Внутри here-doc и незакрытой кавычки `# …` — текст команды.
- **Пробел читается в `zshaddhistory`.** zsh вызывает этот hook перед preexec для каждой прочитанной команды и отдаёт ему все её строки, как они
  набраны, до `hist_reduce_blanks`. Черновик запоминал пробел в `zle-line-finish`: этот widget может забрать поздний plugin, тогда
  признак либо терялся бы, либо оставался навсегда. Здесь каждая команда ставит его заново, а precmd сбрасывает.
- **Строки продолжения** смотрят на `PREBUFFER`, строки команды до текущей: here-doc из любого числа строк его не теряет, после Ctrl+C он пуст.
- **Alias-ы: не кавычки, а чтение с выключенными alias-ами** (`zshrc.zsh`), это отступление от «Что делаем». Глобальный alias раскрывает любое
  слово без кавычек (`suggestion`, `bye`, `precmd`), а не только `C`; кавычки пришлось бы ставить в каждой строке и помнить о них дальше.
  Настройка пользователя возвращается сразу после чтения, и после Ctrl+C во время него тоже. Слова, которые выключают и включают
  alias-ы, стоят в кавычках: zsh разбирает этот блок целиком, пока alias-ы ещё включены.
- **Tab в начале строки** значит то же, что пробел, как и в main (`isPrivateLine`).

**Остаётся.** Если `zshaddhistory` самого пользователя обрывается ошибкой (glob без совпадений, запись в readonly-переменную), zsh не
вызывает hook worfy: при `hist_reduce_blanks` пробел тогда не виден, и текст команды уходит в контекст. Код возврата 1 и команда, которой нет,
этого не делают. То же, если пользователь очистил `zshaddhistory_functions`. Слова внутри `$(…)` и `<(…)` в script-ах worfy zsh
разбирает при выполнении, и глобальный alias с таким именем их ещё раскроет. Команда с пробелом, взятая из истории стрелкой при `hist_reduce_blanks`, приходит уже без пробела, и если его не набрать, она
обычная. Команда, где пробел стоит только со второй строки, тоже обычная: правило смотрит на первую. Поздняя Suggestion поверх строки, найденной Ctrl+R
(мелочь из той же проверки), не входит в этот ticket.

Проверка: новые test-ы по 10 повторов, exit 0; 13 mutant-ов и ещё 9 после review, все красные. gate fast не запускался: полный run делает CI. На Linux
здесь не проверялось; на Windows zsh нет, и test-ы там пропускаются.
