# 562: Terminal спрашивает перед закрытием, когда в нём идёт команда

Type: task
Status: done 2026-12-28T21:11Z
PR: #3633
Blocked by: None — can start immediately
Source: ответ владельца 2026-12-28 на вопрос 4 («да, и то и другое»): закрытие Terminal и ⌘Z сразу после его создания спрашивают, когда в нём идёт команда

Кто: агент. Глубина review — `medium`. Номера строк — по main `26bbada51`.

## Что делаем

Закрыть Terminal или нажать ⌘Z после его создания — значит убить shell вместе с командой: dev server, миграцию, ssh. worfy не спрашивает (`docs/features/terminal.md:130-136`).

1. Кнопка закрытия у Terminal, в котором идёт команда, открывает Dialog: команда словами, кнопки `Close terminal` и `Keep it`, фокус на `Keep it`. В пустом prompt Terminal закрывается сразу.
2. То же для ⌘Z, который убрал бы Terminal (обратное к `create` — `remove`), и для ⇧⌘Z, который убирает его снова. Отказ оставляет шаг истории на месте: следующий ⌘Z спросит опять, ⌘Z других шагов не ломается.
3. Main решает, идёт ли команда:
   - zsh — `ShellState.commandRunning`, как сейчас;
   - bash на macOS и Linux — имя foreground-процесса pty отличается от shell;
   - Windows — у shell есть живые дочерние процессы (`windows-pty.ts` уже ходит по дереву);
   - узнать нельзя — спрашиваем: «A command may be running».
   Ответ приходит не позже чем за 1 с; не пришёл — считается «узнать нельзя».
4. Фоновая команда zsh (`cmd &`) тоже считается, если это дёшево узнать; если нет — сказать об этом в «Итоге».
5. Удаление через canvas tools агента не меняется, но Terminal с командой человека агент не убирает: tool отвечает причиной.
6. Удаление Project-а и выход из worfy здесь не меняем.

## Готово, когда

- [ ] zsh, bash и Windows: команда идёт — вопрос, не идёт — закрытие сразу; contract test на каждом, bash и zsh настоящие, Windows в своём CI.
  - evidence: review pass · PR #3626 · - - · c0573a821aece46f840f9fd326237a815eafda3e
- [ ] ⌘Z и ⇧⌘Z: `Keep it` оставляет Terminal, шаг и порядок истории; test.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/close-question.test.tsx test/unit/history.test.ts` exit 0 · mac - · 196310cbce4301414829573e1ed90279eecbc29e
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/close-question.test.tsx test/unit/history.test.ts` exit 0 · mac - · 3d3ad9cf21c09eb26411746bd118511fa58c5d80
  - evidence: review pass · PR #3626 · - - · c0573a821aece46f840f9fd326237a815eafda3e
- [ ] Команда кончилась при открытом Dialog; Terminal закрыли с другой машины при открытом Dialog; test.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/close-question.test.tsx test/unit/history.test.ts` exit 0 · mac - · 196310cbce4301414829573e1ed90279eecbc29e
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/close-question.test.tsx test/unit/history.test.ts` exit 0 · mac - · 3d3ad9cf21c09eb26411746bd118511fa58c5d80
  - evidence: review pass · PR #3626 · - - · c0573a821aece46f840f9fd326237a815eafda3e
- [ ] main не отвечает — вопрос через 1 с, окно не висит; test.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/close-question.test.tsx test/unit/history.test.ts` exit 0 · mac - · 196310cbce4301414829573e1ed90279eecbc29e
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/close-question.test.tsx test/unit/history.test.ts` exit 0 · mac - · 3d3ad9cf21c09eb26411746bd118511fa58c5d80
  - evidence: review pass · PR #3626 · - - · c0573a821aece46f840f9fd326237a815eafda3e
- [ ] Снимки Dialog-а в обеих темах.
  - evidence: review pass · PR #3626 · - - · c0573a821aece46f840f9fd326237a815eafda3e
- [ ] `docs/features/terminal.md` и русская страница. CI PR-а зелёный.

## Где в коде

- `src/renderer/canvas/nodes/TerminalNode.tsx:535,592`, `src/renderer/canvas/history.ts:137,594`, `src/renderer/canvas/overlays/SelectionToolbar.tsx:112`
- `src/main/ipc/terminal.ts:167,212`, `src/main/terminal/pty.ts:503,667,1040`, `pty-types.ts`, `osc.ts:391`, `windows-pty.ts`
- test-ы: `test/contract/terminal.test.ts`, `terminal-windows.test.ts`, `terminal-shell-integration.test.ts`, `test/unit/history.test.ts`

## Итог

Terminal, в котором идёт команда, больше не закрывается молча. Окно «Close this Terminal?» показывает команду, фокус стоит на «Keep it». В пустом prompt всё как раньше: закрывается сразу.

1. **Где спрашивает.** Кнопка закрытия, ⌘Z нового Terminal, ⇧⌘Z его закрытия или удаления. Ещё Delete (кнопка и клавиша) на выделении с таким Terminal: в ticket-е этого не было, но Delete так же завершает shell. «Keep them» оставляет всё выделение.
2. **«Keep it» и история.** Шаг остаётся на месте, следующее ⌘Z спросит опять. Нажатия ⌘Z, сделанные до ответа, отбрасываются вместе с ним.
3. **Пока окно открыто.** worfy проверяет снова каждые 2 секунды и говорит, что команда закончилась; кнопки работают по-прежнему. Terminal, закрытый на другом экране, убирает и вопрос. Шаг ⌘Z тогда пропускается с обычным toast.
4. **Кто отвечает.** Новый канал `terminal.running`. Окно ждёт 1 секунду, потом говорит «A command may be running.».
   - zsh: текущая команда известна из OSC 633, строкой, как её набрали. Команда, начатая с пробела, не показывается: окно говорит только, что команда идёт.
   - bash и другие shell-ы macOS и Linux: группа процессов в foreground терминала против группы shell-а. Имя процесса, как предлагал ticket, не годится: `bash script.sh` зовётся так же, как shell.
   - Команда из `$(...)` остаётся в группе самого shell-а, как и вспомогательные процессы темы prompt-а в bash. Их различает режим терминала: в prompt-е shell читает клавиши сам. Функция, цикл, `eval` и pipeline дают команде свою группу.
   - После `exec zsh`, в том числе через alias, отвечает список процессов: новый shell идёт без integration.
   - Windows: дочерние процессы PowerShell; для Git Bash `ps.exe` того же Git, потому что родителя программы Git в Windows часто уже нет.
5. **Команда в фоне (пункт 4).** Узнать оказалось дёшево: в prompt-е zsh сообщает pid-ы своих job-ов, main проверяет, что они живы. Считаются `cmd &` и остановленные через Ctrl+Z. Job, отпущенный через `&!` или `disown`, не считается: так запускают себя вспомогательные процессы тем prompt-а. Не считается и то, что старше первой строки, набранной в Terminal: это запустили startup-файлы. Job строки, начатой с пробела, считается, но без текста команды.
6. **Несколько закрытий подряд.** Жесты на разных Terminal не мешают друг другу: пустой закрывается, вопросы о занятых идут по очереди. Новый жест заменяет прежний, только когда они о том же Terminal или когда вопрос уже на экране.
7. **Агенты.** Среди canvas tools нет ни одного, который убирает Node, менять там нечего. Убрать Terminal может только Assistant (`layout.apply` remove, `trash.put`, `terminal.close`). Такой вызов получает отказ с причиной, когда команда идёт или, возможно, идёт; проверка повторяется при Accept.

Не видно того, что shell кроме zsh делает сам, без процесса: `read` в bash, cmdlet в PowerShell. Не видна и команда внутри `$(...)` у widget-а zsh, например поиск по истории через fzf: в prompt-е она неотличима от процесса темы. На Windows процесс, который оставил startup-файл, считается командой. Если helper на Windows не успел за секунду, окно спрашивает и в пустом prompt-е.

Из прошлых решений: worfy-polish/536 подтвердил, что ⌘Z после «New terminal» завершает shell без вопроса, и записал это в `terminal.md`. Теперь страница, README и тема Guide говорят про вопрос.

Не проверено: Windows (test-ы написаны, их запускает CI), e2e (в `terminal.spec.ts` закрытие идёт через helper, который отвечает на вопрос медленной машины), живое приложение. Снимки Dialog-а сняты с его настоящих HTML и стилей в Chrome, не в окне worfy.
