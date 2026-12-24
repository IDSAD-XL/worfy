# 358 — Terminal AI: ответ не забирает фокус и не стирает новую строку, панель не теряет слова, обрыв ssh не отключает функции

Type: task
Status: done 2026-12-24T01:06Z
PR: #3356
Branch: worfy-polish/358
Blocked by: None — can start immediately
Source: чтение `src/main/terminal-ai/`, `src/main/terminal/osc.ts` и панели ⌘I на main `1c6ffd717`, 2026-12-24; красные test-ы

Кто: агент. Глубина review — `medium`.

## Что происходит

1. Человек спросил в панели ⌘I или нажал Fix и, пока ответа нет, печатает в поле другой Session. Приходит ответ, фокус прыгает в Terminal:
   остаток текста дописывается к вставленной команде, Enter её запускает. `closeRequest` и `useFix` в
   `src/renderer/canvas/nodes/TerminalNode.tsx` зовут `focus()`, не глядя, где фокус сейчас.
2. Полноэкранная программа умерла вместе с ssh. Локальный prompt вернулся, но панель, Fix и `# …` отвечают «Terminal is busy», а
   Suggestion и Next command молчат до перезапуска Terminal-а. `src/main/terminal/osc.ts` снимает `altScreen` только по `CSI ?1049l`.
3. Вопрос задан в панели, затем в Terminal-е выполнена новая команда и набирается следующая: ответ на старый вопрос стирает набранное. Если
   команда ещё идёт, панель пишет «The shell is gone», хотя shell жив. Fix в том же случае отменяет запрос, панель
   (`src/main/ipc/terminal-ai-request.ts`) — нет.
4. Canvas сдвинули так, что Node ушёл за край: панель размонтирована, слова и запрос пропали без сообщения.

## Что делаем

- Фокус идёт в Terminal, только если к приходу ответа человек никуда не ушёл: фокус в панели (для Fix — там, где был при нажатии) или ни на чём.
  Esc в панели возвращает фокус, как раньше.
- Конец команды в shell снимает `altScreen`.
- Начало новой команды отменяет запрос панели этого Terminal-а; панель говорит «Cancelled», слова в поле остаются.
- Node ушёл с экрана и вернулся: панель открыта, слова на месте. Запрос, который шёл, по-прежнему отменяется, и панель говорит об этом. Esc,
  удачный ответ, удаление Node и Restart Terminal-а стирают слова. Слова живут только в памяти renderer-а.

## Готово, когда

- [x] Test: фокус в другом поле к приходу ответа панели и Fix остаётся там; фокус в панели, на кнопке Fix и на `body` — идёт в Terminal.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/terminal-ai-request.test.tsx test/unit/terminal-ai-fix-button.test.tsx` exit 0 · mac - · 40ab4e9dda185e0c1cc0016bd082cb2daff2e995
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/terminal-ai-request.test.tsx test/unit/terminal-ai-fix-button.test.tsx` exit 0 · mac - · df7c4afb5ee735f802b219f188afd1b951232e81
- [x] Test на настоящем zsh: включённый alternate screen и конец команды без его выключения: панель, Fix и Suggestion отвечают.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/terminal-ai-request.test.ts test/contract/terminal-ai-fix.test.ts test/contract/terminal-ai-suggest.test.ts` exit 0 · mac - · 40ab4e9dda185e0c1cc0016bd082cb2daff2e995
- [x] Test на настоящем zsh: новая команда после вопроса: строка не меняется, ответ «Cancelled», слова в панели на месте.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/terminal-ai-request.test.ts test/unit/terminal-ai-request.test.tsx` exit 0 · mac - · 40ab4e9dda185e0c1cc0016bd082cb2daff2e995
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/terminal-ai-request.test.ts test/unit/terminal-ai-request.test.tsx` exit 0 · mac - · df7c4afb5ee735f802b219f188afd1b951232e81
- [x] Test: Node размонтирован и смонтирован снова: панель открыта со словами, запрос отменён с сообщением; после Esc, ответа, удаления Node и Restart слов нет.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/terminal-ai-request.test.tsx` exit 0 · mac - · 40ab4e9dda185e0c1cc0016bd082cb2daff2e995
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/terminal-ai-request.test.tsx` exit 0 · mac - · df7c4afb5ee735f802b219f188afd1b951232e81
- [x] Mutant-ы красные.
  - evidence: test-run pass · 19 mutants, one at a time, each red: `node scripts/vitest-electron.mjs` on the tests of its rule exit 1 · mac - · 40ab4e9dda185e0c1cc0016bd082cb2daff2e995
  - evidence: test-run pass · 9 mutants of review round 1, one at a time, each red: `node scripts/vitest-electron.mjs` on the tests of its rule exit 1 · mac - · df7c4afb5ee735f802b219f188afd1b951232e81
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3353 · - - · d9960f25aaf19c349e4cd7a2e54e63dd65c1eb1f

## Где в коде

- `src/renderer/canvas/nodes/TerminalNode.tsx`, `src/renderer/canvas/nodes/TerminalAiRequest.tsx`, `src/main/terminal/osc.ts`, `src/main/ipc/terminal-ai-request.ts`
- По ходу работы: `src/renderer/canvas/nodes/terminal-request-draft.ts` (новый), `src/renderer/canvas/nodes/terminal-focus.ts` (новый),
  `src/renderer/canvas/nodes/terminal-line.ts`,
  `src/renderer/canvas/useLayout.ts`, `src/shared/ipc/terminal-ai-request.ts`, `docs/features/terminal.md`

## Итог

Четыре дефекта исправлены.

**Решения.**

- **Фокус, панель.** После ответа фокус идёт в Terminal, если он в поле этой же панели, ни на чём или на обёртке этого Node (туда его
  ставит щелчок по заголовку или по «Asking Claude…»). Поле панели и обёртка другого Terminal-а считаются чужими.
- **Фокус, Fix.** Правило ticket-а («там, где был при нажатии») оставляло дыру: кнопка не отдавала себе фокус, поэтому после щелчка по Fix
  из поля другой Session фокус оставался в том поле, и ответ всё равно его забирал. Теперь щелчок из поля вне этого Node забирает фокус на
  кнопку, как у любой кнопки. Щелчок, когда фокус в самом Terminal-е, ничего не меняет. Из поля
  панели этого же Terminal-а ответ фокус не забирает: человек может там печатать.
- **Alternate screen.** Его снимает конец команды (`D` с nonce своей shell). Prompt после этого стоит на alternate screen, поэтому и строка для
  панели читается с того экрана, на котором нарисован prompt, а не всегда с обычного.
- **Новая команда** отменяет запрос панели сразу, с какого бы экрана её ни набрали. Пока команда идёт, панель пишет «Cancelled. Terminal is
  busy», потом «Cancelled». Shell, которая ещё подключена, но не приняла вставку, тоже даёт «Cancelled», а не «The shell is gone».
- **Слова** лежат в памяти renderer-а, пока панель открыта. Они привязаны к pid shell, поэтому после Restart, в том числе на другом экране, их
  нет. Удаление Node любым путём стирает их через тот же вызов, что и черновики сообщений.
- **Вернувшаяся панель не берёт фокус**: иначе повторился бы первый дефект. ⌘I при открытой панели ставит фокус в её поле.

**Canvas и tile Focus mode.** У каждой копии Node своя панель и свои слова. Слова, оставленные в tile, вернутся при следующем показе этого
Terminal-а в Focus mode, на Canvas их не будет. Запрос, который шёл из tile, при выходе отменяется.

**Экран Linked machine.** Фокус каждое окно решает само, слова не покидают окно, где их набрали, и на другом экране не появляются. Команда с
любого экрана отменяет запрос панели на всех.

**Как раньше.** Когда панель закрывается, потому что zsh ушла или Command request выключен, слова пропадают. То же, если его
выключили, пока Node был за краем Canvas. Пустой Enter команду не начинает и запрос не отменяет.

**Не проверено.** Приложение не запускалось: переход фокуса на кнопку Fix в настоящем Chromium и место вернувшейся панели видны только в
Electron. Windows здесь не проверялась. Русский перевод `terminal.md` не менялся.

Проверка: 19 mutant-ов первого круга и 9 второго, все красные; test-ы модуля зелёные, изменённые ещё и с `--repeats 9`. gate fast не запускался: полный run делает CI.
