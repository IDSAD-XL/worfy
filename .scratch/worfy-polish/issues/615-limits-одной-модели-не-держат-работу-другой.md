# 615: Limits одной модели не держат работу другой в остальных местах

Type: task
Status: open
Blocked by: None — can start immediately
Source: остатки worfy-polish 610 (review)

Кто: агент. Глубина review — `high`. База — `refs/orch/m70`. Номера строк — по `4cf6c7eb6`, места искать по словам.

## Что получает человек

Исчерпана неделя одной модели — и worfy по-прежнему делает всё, что работает на другой: проверяет источники Assistant-а, пишет Summary, ищет причину сбоя, подсказывает команды в Terminal. Надпись «Limits reached until 14:20» уходит, когда это время прошло.

## Что строить

1. `src/main/terminal-ai/limits-gate.ts:13`: `limitsCheck` получает окна всех моделей. Считать по окнам той модели, на которой идёт запрос (`limitsOfModel`), а для другого Vendor-а — по его окнам, как сделано в 610 (`src/main/assistant/actions/app.ts:82`).
2. То же: `src/main/assistant/schedule/app.ts:47` (проверки источников), `src/main/assistant/summary/app.ts:91` (Summary), `src/main/insights/diagnose/app-causes.ts:39` (поиск причины сбоя). Модель брать из того места, где её задают запросу, а не писать второй раз. Проверка не ходит к модели вовсе — в «Итог», почему её держат Limits, и ничего не менять.
3. Надпись о Limits в Terminal (`TerminalNode.tsx`, около `:235`) и в панели ⌘I остаётся после сброса: она считается один раз. Убирать её в момент сброса, без опроса раз в секунду.
4. `src/main/assistant/actions/closed-list.ts`, `heldForModel`: ждут две модели, первая уже свободна, а пробуждение держится до второй. Проверить: после сброса первой одно пробуждение должно пройти.
5. Пройти остальные вызовы `limitsCheck` и `limitsOfModel` (`grep -rn` по `src/`) и записать в «Итог» одной строкой каждый: чьи окна он считает и почему это верно.

По каждому пункту: сначала красный test. Красным не стал — пункт неверен, в «Итог» — почему, и код не меняется.

## Где в коде

- места из списка; `src/shared/agent/limits.ts` (`limitsOfModel`, `limitsOfWindows`, `usesWindow`)
- `docs/features/transcripts-and-usage.md`, `terminal.md`, `assistant.md` и русские страницы, если меняется сказанное там

## Готово, когда

- [ ] На каждый верный пункт — test, красный без правки, и mutant в «Итог».
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/terminal-ai-assist.test.ts test/unit/assistant-closed-list.test.ts test/unit/assistant-summary-app.test.ts test/unit/assistant-wake-app.test.ts test/unit/insights-causes-app.test.ts test/unit/insights-causes.test.ts test/unit/terminal-ai-fix-button.test.tsx test/unit/terminal-ai-limits-gate.test.ts test/unit/terminal-ai-request.test.tsx test/unit/toasts.test.ts` exit 0, each file with --repeats 9; 28 red on the code before the change · mac - · 83bf871c75093a16a9b8b51477bcd479d1836053
- [ ] Список вызовов из пункта 5 стоит в «Итог».
  - evidence: commit pass · docs(615): the result of the ticket and its Code story · - - · 83bf871c75093a16a9b8b51477bcd479d1836053
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.

## Итог

- **До кода.** Один запрос qmd: решений против нет, ближайшее — worfy-polish 610 (Limits по модели и Vendor-у для Orchestrator-а).
- **Что меняется для человека.** Исчерпана неделя одной модели — работа на других идёт: подсказки, Command request и Fix в Terminal, проверки Slack и Jira, Summary, поиск причины сбоя. Надпись «Limits reached until 14:20» в панели ⌘I и в toast-е Fix уходит сама в 14:20. Если ждут две модели и первая сбросилась раньше срока, Orchestrator просыпается сразу.

По пунктам:

1. **Terminal AI — верно.** Считаются окна модели самой функции (`featureModel`): Suggestion — Haiku, Next command — модель из Settings, Command request и Fix — Sonnet. Terminal AI работает только на Claude, поэтому ветки для другого Vendor-а нет.
2. **Проверки источников, Summary, поиск причины — верно.** Модель берётся там, где её задают запросу: `CONNECTOR_CHECK_MODEL` (Haiku; ею идут обе платные проверки, Slack и Jira), `NARRATOR_MODEL` (Haiku), у поиска причины — модель шага: Sonnet, на втором заходе Haiku. Проверка CI основной ветки к модели не ходит, и Limits её не держат и не держали: scheduler спрашивает их только для Slack и Jira (`BACKOFF_KINDS`). Там ничего не изменено.
3. **Надпись остаётся после сброса — верно.** `src/renderer/wall-time.ts` ведёт один таймер до сброса, но кусками не длиннее минуты: пока компьютер спит, таймер стоит, поэтому часы читаются снова. Опроса раз в секунду нет. В панели таймер уходит вместе с ней; toast Fix переживает свой Node, поэтому таймер держит сам toast. Toast под указателем закрывается, когда указатель ушёл.
4. **Две модели ждут — верно только для сброса раньше срока.** Сброс первой по расписанию будил и раньше, test на это уже был зелёный. Держал сброс раньше срока: любая ждущая модель считалась прежней причиной. Теперь держит только та, чей сброс записан при прошлом пробуждении или раньше; запас — час, в пределах которого два источника называют один и тот же сброс.
5. **Все вызовы `limitsCheck` и `limitsOfModel` в `src/`:**
   - `terminal-ai/limits-gate.ts` — модель функции, см. пункт 1.
   - `assistant/schedule/app.ts` — Haiku: её спрашивают проверки Slack и Jira.
   - `assistant/summary/app.ts` — Haiku: на ней пишется текст Summary; дальше этот отбор читает `assistantSummaryGate`.
   - `assistant/budget/wake-gate.ts`, два вызова — получают уже отобранные окна: пробуждение и сжатие чата — модели Assistant-а, Summary — Haiku.
   - `assistant/wake/app.ts` и `assistant/session/app.ts` — модель, на которой работает сама Session Assistant-а.
   - `assistant/wake/planner.ts` — те же окна, что дал `wake/app.ts`: вопрос о той же Session.
   - `assistant/actions/app.ts` и `closed-list.ts` — Session, которую будят: для Codex окна Codex, для Claude — окна её модели, по аккаунту этой Session.
   - `insights/diagnose/app-causes.ts` — модель, которую спросит этот шаг.
   - `autopilot/limits-wait.ts` — модель последнего хода Session, которая ждёт: её же и продолжат.
   - `shared/autopilot/resume-at.ts` — та же модель, что у ожидания: время сброса считается по окнам, которые его держат.

- **Неизвестная модель** — как раньше, считаются все окна. Из изменённых здесь мест модель знает каждое.
- **`src/shared/agent/limits.ts` не изменён**, из него только взяты `limitsOfModel` и `SAME_WINDOW_RESET_GAP_S`.
- **Красные без правки.** Десять файлов test-ов на прежнем коде: exit 1, 28 красных, 245 зелёных. Часть красных в двух файлах — из-за нового параметра функции; причину по существу держат mutant-ы ниже.
- **Mutant-ы: 16, все пойманы.**
  - Без отбора по модели: Terminal AI; проверки источников; Summary; поиск причины.
  - Не та модель: Terminal AI всегда считает по Next command; поиск причины на втором заходе спрашивает Limits первой модели — в каждой из двух проверок отдельно.
  - `heldForModel`: прежнее правило; без часа запаса.
  - Toast не смотрит на `until`; закрывается и под указателем.
  - Таймер без куска в минуту: после сна надпись остаётся.
  - Панель: без таймера; таймер не снимается; надпись с прошедшим сроком возвращается вместе с Node.
  - Надпись, чей срок по часам этого окна уже прошёл, получает конец и пропадает сразу.
- **Проверки.** Типы и eslint изменённых файлов — exit 0. 415 файлов test-ов (все, что берут `resume-at`, `limits-wait`, `limits-gate`, `agent/limits`; contract test-ы с Autopilot; те, что называют изменённые файлы или сканируют репозиторий) — exit 0, с `WORFY_TEST_TIMEOUT_SCALE=6`. Каждый изменённый файл test-ов отдельно, десять раз — exit 0.
- **Не проверено.** Окно Electron, e2e, Windows, настоящий отказ Limits и настоящий сон компьютера; весь `pnpm lint`, весь `pnpm test` и gate fast (весь набор на этом Mac агентам запрещён) — их держит `ci-ok`.
- **Известные пределы.**
  - Две модели, чьи сбросы ближе часа друг к другу, не различаются: сбросится одна раньше срока — пробуждение пойдёт в записанное время.
  - Если часы окна спешат и сброс для него уже прошёл, надпись остаётся до следующего нажатия: это единственный ответ на него.
  - Серую строку в самом shell рисует zsh, она стоит до следующего prompt-а.
- **Замечено, не тронуто.** Schedule (`src/main/schedules/limits.ts`) не запускается, пока исчерпано любое окно Claude, в том числе неделя модели, на которой он не работает; это держит `schedule-limits.test.ts`, и `docs/features/schedules.md` говорит то же об окне, в котором Vendor отказал. `limitsCheck` он не зовёт, в список ticket-а не входит.

