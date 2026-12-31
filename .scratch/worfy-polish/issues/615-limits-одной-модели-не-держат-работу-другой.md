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
- [ ] Список вызовов из пункта 5 стоит в «Итог».
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.

