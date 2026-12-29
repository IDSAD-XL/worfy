# 587: Terminal и предупреждение о памяти: точнее узнать, чья это команда

Type: task
Status: done 2026-12-29T20:04Z
PR: #3648
Blocked by: None — can start immediately
Source: остатки review batch-ей 62 и 63, 2026-12-28 (номера строк — по голове batch-а 63, перечитать перед правкой)

Кто: агент. Глубина review — `low`.

## Что случилось

- `src/main/terminal/running-command.ts`: `exec zsh` с helper-ом в `.zshrc` — вопрос о фоновой команде у пустого prompt-а.
- `src/main/terminal/pty.ts`: строка набрана раньше, чем прочитан `.zshrc`, и его helper считается командой человека.
- `src/main/diagnostics/memory-watch.ts`: `git clone …/claude` назван «claude», а `node -e` с путём `node_modules` в коде — именем из этого пути.

## Что получает человек

Close не спрашивает зря, предупреждение не называет чужую программу.

## Что делаем

1. После строки с `exec` ждать первой набранной строки заново.
2. Команды человека считаются с конца чтения startup-файлов.
3. Имя агента — только у самой программы, не у аргумента; код `-e` не читается.

## Готово, когда

- [ ] Test на каждый пункт с настоящими zsh и bash, красный без исправления.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/terminal-shell-integration.test.ts test/contract/terminal-running.test.ts test/contract/memory-watch-list.test.ts` exit 0 · mac - · 0f54fe4380e8689c1759eea1b87f4e7ed58da059
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/terminal-shell-integration.test.ts test/contract/terminal-running.test.ts test/contract/memory-watch-list.test.ts` exit 0 · mac - · 12bf4459e1765d8ad46a65e42998aef54ec3037c
  - evidence: review pass · PR #3636 · - - · b4dfae37d23a0e1a7c17c5aee98f7b2ea128473f
- [ ] CI PR-а зелёный.

## Итог

Terminal закрывается без вопроса, когда в фоне только то, что запустили startup-файлы zsh. Предупреждение о памяти больше не принимает аргумент чужой программы за агента.

1. **`exec zsh`.** После строки, в которой только `exec …`, worfy ждёт первой строки человека заново. Job, запущенный до `exec`, по-прежнему считается.
2. **Строка набрана до конца `.zshrc`.** Job-ы, о которых zsh сообщает к первому prompt-у, принадлежат startup-файлам: до первого prompt-а zsh не выполняет ни одной набранной строки. Время здесь не сравнивается.
3. **Имя агента.** `claude` и `codex` — это сама программа или скрипт, который запустил `node`. Путь собственного агента Session известен целиком, поэтому папка с пробелом (`Application Support`) не мешает. Код после `node -e` и `node -p` не читается. Пакет из `node_modules` берётся только из пути самого скрипта, а раньше — из любого места строки.

Где worfy не может узнать точно:

- Terminal спрашивает, если `exec` спрятан в alias-е, если в строке есть вторая команда (`server & exec zsh`), если строка начата с пробела, если `exec` набран раньше prompt-а, если сразу за ним отправлена ещё одна строка и если `exec zsh` набран в bash. Так же, если первая строка в новом shell-е набрана в первую секунду-две после запуска его helper-а: `ps` считает целыми секундами.
- Предупреждение говорит «another program», если путь с пробелом не отличить от аргумента (`/opt/tools/git clone work/claude`), и «node», если опция перед скриптом ему незнакома.

**bash.** Пункты 1 и 2 для него не были ошибкой: startup-файлы bash идут без job control, их процессы остаются в группе shell-а, и в prompt-е worfy их уже отличала. Test на настоящем bash был зелёным и до исправления, он оставлен как защита. Test-ы на zsh и test-ы имён программ (их запускают настоящие bash и zsh) до исправления были красными.

Из прошлых решений (qmd): worfy-polish/562 ввёл вопрос перед закрытием и правило «старше первой набранной строки»; оно осталось, к нему добавлены два случая выше.

**После review.** Исправлены три случая: job, набранный при медленном prompt-е вслед за набранным заранее `exec zsh`, снова вызывает вопрос; собственный Codex Session назван и в папке с пробелом (`codex app-server`); script без расширения в `bin` даёт «node», а не кусок имени папки. Остаётся промежуток, пока работают hook-и preexec, между готовым prompt-ом и началом набранного заранее `exec`: Enter, попавший точно туда, worfy не отличит.

Не проверено: Windows (правила имён проверены на строках, настоящие shell-ы там пропускаются с причиной), живое приложение, e2e, gate fast.
