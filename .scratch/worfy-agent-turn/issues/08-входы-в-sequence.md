# 08: Входы в Sequence — ход в OpenedSession, Run history и Work track

Type: task
Status: done 2026-12-09T09:44Z
PR: #2839
Blocked by: 05
Source: [spec.md](../spec.md), «Ticket-ы», 8; «Решение», 7; «Решения по реализации» («`OpenedSession`»); «Решения по
test-ам», e2e; история 4; «Риски» («Ручная волна без Run history»); «Волны», Wave 4

Кто: агент. Глубина ревью — `medium`.

## Что происходит

- `OpenedSession` — Node, Project и Session, без хода (`src/renderer/session/navigation.ts`).
- Run history внутрь хода не заходит: вкладка Links детальной панели (`src/renderer/flight-recorder/DetailPanel.tsx`,
  `Links`) открывает transcript с конца.
- Work track: Span panel хода Session или Subagent-а (`src/renderer/work-track/SpanPanel.tsx`) кнопки в Sequence не
  имеет.
- У волны, запущенной вручную, Run history нет: её входы — Session view и Work track.

## Что строить

1. `OpenedSession` получает ход: время начала или id сообщения; Session view открывает Sequence на этом ходе и
   прокручивает к разделу.
2. Run history, вкладка Links: Sequence открывается на ходе выбранного хода Orchestrator-а или агента и прокручивается к
   его разделу.
3. Work track, Span panel хода Session или Subagent-а: кнопка «Open in Sequence».
4. «Back» из Sequence возвращает туда, откуда открыли, как у других входов в Session view.

## Где в коде

- `src/renderer/session/navigation.ts` — `OpenedSession`, ход
- `src/renderer/flight-recorder/DetailPanel.tsx`, `src/renderer/flight-recorder/open.ts` — вход из Links
- `src/renderer/work-track/SpanPanel.tsx` — «Open in Sequence»
- `src/renderer/session/SessionView.tsx` — открыть Sequence на ходе
- `test/unit/flight-recorder-detail.test.tsx`, `test/unit/work-track-panel.test.tsx`, `test/unit/view-return.test.tsx`
- `test/e2e/flight-recorder-detail.spec.ts` — Run history → Links → Sequence на нужном разделе

## Test-ы

- Component: Links открывает Sequence с ходом и разделом; Span panel — «Open in Sequence»; «Back» возвращает назад.
- e2e на fake agent: Run history → Links → Sequence на нужном разделе.

## Готово, когда

- [ ] Component test-ы входов зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/sequence-view.test.tsx test/unit/flight-recorder-detail.test.tsx test/unit/work-track-panel.test.tsx test/unit/view-return.test.tsx test/contract/agent-turn-run-history.test.ts test/contract/agent-turn-read.test.ts` exit 0 · mac - · 0fe877ee73e0d8b64c74d3de913c7be67d6eb912
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/sequence-view.test.tsx test/unit/flight-recorder-detail.test.tsx test/unit/work-track-panel.test.tsx test/unit/view-return.test.tsx test/contract/agent-turn-run-history.test.ts test/contract/agent-turn-read.test.ts test/unit/agent-turn-model.test.ts` exit 0 · mac - · a801043c57c5db53b1bc3cc9f515798a595b6b1f
  - evidence: review pass · PR #2839 · - - · 3d78a09f22ae14a23e773a9c077e32316f212885
- [ ] e2e Run history → Links → Sequence зелёный в `ci-ok`.
  - evidence: review pass · PR #2839 · - - · 3d78a09f22ae14a23e773a9c077e32316f212885
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/48264978235/job/148185762106 · ci - · 3d78a09f22ae14a23e773a9c077e32316f212885
- [x] (вручную) Сделай: в Stable worfy в Run history выбери ход Orchestrator-а и открой его из Links → Должно быть:
      Sequence на этом ходе, прокручен к разделу.
  - needs: mac
  - evidence: owner-check pass · 2026-12-09: Delegated by the owner 2026-12-09 (Q4 «оставь только то, что требует меня»); checked by the Orchestrator on 0d185422c: e2e test/e2e/flight-recorder-detail.spec.ts:391 (macos-e2e green on PR run 48264978235) picks an Orchestrator turn in Run history, opens it from Links with «Open in Sequence», and gets the Sequence on that turn with its section lit and in the viewport; «Back» returns to Run history. · mac dev · 0d185422cd1caf286b1bed9ab2cbf801c40e196b

## Итог

**Ход в `OpenedSession`.** `src/renderer/session/navigation.ts`: у `OpenedSession` новое поле `turn` (`OpenedTurn`) —
момент `at` (мс), счётчик просьб `seq` и `back` — вид, откуда открыли, с его именем. Ход задаётся временем, не id
сообщения: оба входа знают только начало span-а. `openSessionTurn` открывает Session view и запоминает текущий вид как
место «Back» (из самой Session view — без него). `backFromTurn` возвращает туда один раз и убирает `back`; ход у
Session остаётся. Esc Run history после этого ведёт туда, откуда Run history открыли впервые.

**Sequence на ходе.** `session-mode.ts`: панель, открытая с новым `seq`, переключается на Sequence и держит `aim`,
пока вид не скажет, что раздел в кадре. `SequenceView.tsx`: ход — последний с сообщением человека не позже момента;
если Transcript ещё не дочитал до него, вид сам читает ранний кусок transcript-а, пока ход не появится. Чтение, после
которого событий не прибавилось (ошибка, файл сдвинулся), не повторяется: открывается первый прочитанный ход. Раздел —
тот, что начался последним не позже момента (`sectionAt` в `src/shared/agent-turn/model.ts`). Раздел разворачивается, прокручивается наверх и подсвечивается (`data-aimed`, полоса слева). Одна просьба —
одно прицеливание: дальше ‹ и › человека не сбиваются. Кнопка `← Run history` / `← Work track` слева от выбора хода.
Обе панели — `SessionView.tsx` (живая Session) и `ExternalSessionPanel.tsx` (read-only из файла) — передают ход виду.

**Входы.** Run history, вкладка Links (`DetailPanel.tsx`): у хода Orchestrator-а и у агента строка «Sequence» с
«Open in Sequence» — Session Orchestrator-а read-only из файла, момент — начало span-а; у агента это его запуск, то есть
раздел, где его запустили. Work track, Span panel (`SpanPanel.tsx`): у Session turn и Subagent-а кнопка «Open in
Sequence» — та же Session, что у Open Session, момент — начало Span-а; у Wave, PR, CI run её нет. Ход Orchestrator-а в
Run history начинается и с отчёта Subagent-а, а ход модели — только с сообщения человека: такой момент попадает в
раздел отчёта внутри хода (contract test на ночном Run-е).

**Test-ы.** Component: `sequence-view.test.tsx` (ход и раздел по моменту, чтение ранней части, повторная просьба,
«Back», режим панели, read-only Session с «Back» в Run history), `flight-recorder-detail.test.tsx` (Links хода и агента,
у Wait и Ticket строки нет), `work-track-panel.test.tsx` (Subagent и Session turn, у Wave кнопки нет),
`view-return.test.tsx` («Back» один раз, Esc Run history после него). Contract: `agent-turn-run-history.test.ts` —
начало хода 3 и агента ночного Run-а попадает в раздел отчёта хода, который читает main. e2e:
`flight-recorder-detail.spec.ts` — Run history → Links → «Open in Sequence» → раздел отчёта подсвечен и в кадре →
«Back»; локально не запускался, решает `ci-ok`. Feature pages (только английские): Flight Recorder, Work track,
Transcripts and usage.
