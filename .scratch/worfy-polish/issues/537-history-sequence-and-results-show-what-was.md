# 537: Run history, Sequence и Results показывают то, что было

Type: task
Status: open
Blocked by: None — can start immediately
Source: поиск ошибок 2026-12-28, область «product», head `17d054100`

Кто: агент. Глубина review — `medium`. Номера строк — по этому head.

## Что получает человек

Ticket, который открыли снова, не стоит в Run history готовым. Таблица Waves с `\|` в ячейке читается. Ожидания и вызовы, которые давно оборвались, не растут по минутам. Screenshot не пропадает из Results.

## Что делаем

1. **[med] Переоткрытый Ticket — done** (`src/shared/flight-recorder/spans.ts:584`, `:591`): последний `done`, после которого нет другого статуса; Ticket виден в каждой Wave, где над ним работали.
2. **[med] Таблица Waves** (`src/shared/workflow/wave-plan.ts:41-44`, `wavesSection`): делить по неэкранированному `|`, `|` внутри кода — как рисует GitHub; `## Waves` в блоке кода — не заголовок. Harness читает ту же таблицу: проверить и его, правило одно.
3. **[low] Ожидание в старом ходе** (`src/main/usage/transcript-index/turns.ts:71`, `src/renderer/agent-turn/SequenceView.tsx:308-315`): закрывать по правилу Work track.
4. **[low] Вызовы умершего процесса** (`src/main/agent/session.ts:1798-1820`, `src/shared/agent-turn/model.ts`): `error` и `closed` закрывают вызовы и Subagents.
5. **[low] `home.png` рядом с парой тем** (`src/shared/results/rules.ts:138-151`).
6. **[low] Открытый Run после продолжения** (`src/main/flight-recorder/service.ts:332`, `:412`): экран снова следит за ним.
7. **[low] Вызов в двух рамках Sequence** (`src/renderer/agent-turn/sequence.ts:214-240`); порядок строк без времени — постоянный.
8. **Подозрения, проверить:** Subagents живого хода Codex в Sequence; один нечитаемый файл Ticket карты прячет все узлы Mind map (`topic.ts`).

## Готово, когда

- [ ] Пункты 1–7: test, красный без исправления.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/flight-recorder-spans.test.ts test/unit/wave-plan.test.ts test/unit/results.test.ts test/unit/agent-turn-model.test.ts test/unit/sequence-view.test.tsx test/unit/sequence-live.test.tsx test/contract/agent-turn-read.test.ts test/contract/session-states.test.ts test/contract/flight-recorder-service.test.ts` exit 0 · mac - · cdf7e40710b469583881dfe468c72d006aa16402
- [ ] Каждое подозрение подтверждено и исправлено или записано в «Итог».
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/product-topic.test.ts` exit 0; the live Codex turn is in the result section · mac - · cdf7e40710b469583881dfe468c72d006aa16402
- [ ] CI PR-а зелёный, части бюджета кадров не стали медленнее.

## Где в коде

- `src/shared/flight-recorder/`, `src/main/flight-recorder/`, `src/shared/workflow/wave-plan.ts`, `src/shared/agent-turn/`, `src/renderer/agent-turn/`, `src/shared/results/`

## Итог

Пункты 1–7 подтвердились и исправлены. Из двух подозрений оба верны: Mind map исправлена, Subagents живого хода Codex остались следующему Ticket-у.

1. **Переоткрытый Ticket.** Ticket считается `done`, только когда после `done` другого статуса не было. Его строка проходит через каждую Wave, где он не был готов всё время. Открытый снова после последней Wave и не законченный подписан
   `opened again after it was done`, а заблокированный — причиной блокировки. Wave определяется по статусам, а не по коммитам и агентам.
2. **Таблица Waves.** Ячейки делятся так, как их рисует GitHub: `\|` — знак внутри ячейки, тоже внутри кода; `|` без косой черты кончает ячейку даже внутри кода. Строки блока кода не читаются. В Harness нет кода, который разбирает эту таблицу: агент
   читает её как текст, менять было нечего. Все 99 `spec.md` репозитория старый и новый код читают одинаково.
3. **Ожидание в старом ходе.** У Work track и Sequence теперь одно правило, `journalWaits` в `src/main/agent/session-states.ts`. Ожидание без конца продолжается, только пока worfy ведёт эту Session; это знает main и передаёт в worker.
4. **Вызовы умершего процесса.** Модель хода читает состояния `error`, `closed` и `starting` из потока, поэтому `session.ts` менять не пришлось. В старом ходе то же говорит журнал состояний (`processGaps`). Вызов без результата отвечает строкой
   `no result: the agent stopped first`. Время без процесса не считается тишиной агента.
5. **`home.png` рядом с парой.** Пара — это `-light` и `-dark`; `home.png` рядом с ними — отдельный screenshot. Без `-light` он остаётся светлым снимком для `-dark`: так названы файлы в Evidence этого репозитория.
6. **Продолженный Run.** За открытым на экране Run-ом без `run-stopped` смотрит тот же таймер, раз в 5 секунд. Шкала вычисляется снова, когда вырос journal или Autopilot работает над Epic-ом этого, самого нового Run-а.
7. **Рамки Sequence.** Повторённый вызов стоит только в `retry`. Если в `parallel` остался один вызов, рамки нет. Строка без времени стоит за той, после которой пришла.

Подозрения:

- **Нечитаемый Ticket карты** — подтверждено и исправлено: узлы остаются, сам Ticket назван среди ошибок темы. Когда не читается вся папка `issues/`, узлы на её Ticket-ах по-прежнему не видны.
- **Subagents живого хода Codex** — подтверждено чтением кода, не исправлено: `follow()` в `src/main/vendors/codex/items.ts` даёт только шаги Subagent-а, а событий о его начале и конце не даёт, поэтому дорожки в живом ходе нет; в ходе, прочитанном
  из файлов, она есть. Исправление меняет поток событий Codex, на который смотрят список задач и ожидания Autopilot-а, ему нужен свой Ticket.

Что стоит знать:

- Если worfy упал посреди вызова и Session больше не запускали, в старом ходе вызов остаётся идущим: журнал не говорит, что процесса нет, а разговор мог продолжиться в терминале.
- Не запускались: приложение, e2e, бюджет кадров, Windows, Linked machine, настоящие Claude и Codex.
