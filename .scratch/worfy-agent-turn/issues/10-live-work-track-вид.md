# 10: Live Work track — вид: дорожки до «сейчас», ожидания и ошибки из журнала

Type: task
Status: done 2026-12-09T05:27Z
PR: #2820
Branch: worfy-agent-turn/10
Blocked by: 02, 09
Source: [spec.md](../spec.md), «Ticket-ы», 10; «Решение», 8; «Решено советником» («Live Work track», «Privacy»);
«Решения по реализации» («Work track»); «Решения по test-ам», e2e; история 5; «Волны», Wave 2

Кто: агент. Глубина ревью — `medium`.

## Что происходит

- Вид Work track — `src/renderer/work-track/WorkTrackView.tsx`, дорожки — `Lanes.tsx`; их строят чистые
  `lanesBySession` и `lanesByEpic` (`src/shared/work-track/lanes.ts`).
- Service шлёт обновления (Ticket 09). Журнал состояний пишет Ticket 02: ожидания человека и итоги разделов.
- Текст на дорожках — только имена (`docs/features/work-track.md`).

## Что строить

1. Day и Week, в которые входит «сейчас», принимают push: дорожки растут до линии «сейчас», новые Session-ы и
   Subagent-ы появляются сами.
2. На дорожках Session — ожидание тебя (штриховка) и ошибки из журнала. Текст — только имена.
3. Service подключает журналы состояний как сигнал пересчёта.
4. Пересчёт не сбивает раскрытые Session-ы и прокрутку. Линия «сейчас» держится в кадре, пока человек не прокрутил в
   сторону.

## Где в коде

- `src/renderer/work-track/WorkTrackView.tsx`, `Lanes.tsx`, `store.ts`, `work-track.css`
- `src/shared/work-track/lanes.ts` — ожидания и ошибки на дорожках
- `src/main/work-track/service.ts` — журнал состояний как сигнал (модуль Ticket-а 02, только вызов)
- `test/unit/work-track-view.test.tsx`, `test/unit/work-track-lanes.test.ts`
- `test/e2e/work-track.spec.ts` — Work track Day live

## Test-ы

- Unit: `lanesBySession` с ожиданиями и ошибками из журнала; без журнала — дорожки как раньше.
- Component: push сохраняет раскрытые Session-ы и прокрутку; линия «сейчас» в кадре, пока не прокрутили в сторону;
  на дорожках нет текста, кроме имён.
- e2e на fake agent: Work track Day открыт, Session на fake agent работает и ждёт permission — дорожка растёт,
  появляется штриховка.

## Готово, когда

- [ ] Unit и component test-ы live Work track зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/work-track-view.test.tsx test/unit/work-track-panel.test.tsx test/unit/work-track-lanes.test.ts test/unit/work-track-summary.test.ts test/contract/work-track-service.test.ts` exit 0 · mac - · b16547dcf930b39b605f5fbc91b716a2fed59e49
  - evidence: test-run pass · node scripts/vitest-electron.mjs test/unit/work-track-view.test.tsx test/unit/work-track-panel.test.tsx test/unit/work-track-lanes.test.ts test/unit/work-track-summary.test.ts test/contract/work-track-service.test.ts exit 0 · mac - · 12132a662a5ed3f9d5c068e73b066941e3ba2d7e
  - evidence: review pass · PR #2820 · - - · 4c1a1cd0f3870a7db25dfd271569d700d2fec42e
- [ ] e2e Work track Day live зелёный в `ci-ok`.
  - evidence: review pass · PR #2820 · - - · 4c1a1cd0f3870a7db25dfd271569d700d2fec42e
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/48228736414/job/148054350436 · ci - · 4c1a1cd0f3870a7db25dfd271569d700d2fec42e
- [ ] (вручную) Сделай: в Stable worfy держи открытым Work track Day, пока идёт волна, запущенная вручную → Должно быть:
      дорожки растут, видно, кто ждёт твоего ответа и где ошибка; раскрытые Session-ы и прокрутка не сбиваются.
  - needs: mac stable

## Итог

- Вид (`src/renderer/work-track/store.ts`) читает период через `workTrack.watch`. Для Day или Week, в которые входит
  «сейчас», main следит за периодом (`live`), медленные источники и каждое изменение приходят push-ем
  `workTrack.changed`; второго чтения с `wait` нет. Month и прошлый период читаются как раньше. Push берётся только
  для Project-а и периода на экране и меняет только вид: развёрнутые Session-ы, плотность, выбранный Span и прокрутка
  остаются. Уход вида (`WorkTrackView.tsx`) зовёт `workTrack.unwatch`.
- Между push-ами вид раз в 15 с (`LIVE_TICK_MS`) подставляет текущее время в `now` дорожек: открытые полосы и линия
  «сейчас» растут. Прокрутки вбок у Work track нет (позиции в процентах), поэтому линия «сейчас» всегда в кадре.
- Service (`src/main/work-track/service.ts`) читает журнал состояний каждой Session периода только через
  `readSessionStates` (Ticket 02): Session-ы, которые называет работа периода, знают transcript-ы или держит Canvas.
  Из журнала — факты источника `session-state`: `wait` (ожидание ответа на permission или вопрос) и новый вид `error`
  (состояние `error` или `result` с ошибкой, не прерванный). Заголовки — постоянные слова worfy (`Waits for you ·
  permission`, `Turn ended with an error`, `Agent stopped with an error`); id запросов, tool и текст ошибки в факты не
  попадают. Session с Canvas без transcript-а, у которой в периоде есть ожидание или ошибка, получает дорожку с именем
  своего Node. Журнал, который не прочитался, — пробел в сводке.
- Ожидание без конца в журнале кончается, когда Session запустилась заново (`starting`), стала `idle`, `closed` или
  `error` или пришёл `result`. Иначе оно идёт, пока приложение держит Session в реестре (новая опция service
  `sessionLive`, в `src/main/ipc/work-track.ts` — `find` реестра), и кончается на последней строке журнала, если не
  держит: после падения worfy или выключения Machine ожидание не тянется до «сейчас» (ревью, раунд 1).
- Если пересчёт followed периода в main не удался, пока вид ждёт медленные источники, main присылает тот же вид без
  `loading`, а каждый недочитанный источник — пробелом «Work track could not read again: …»: строка `Reading …` не
  висит вечно (ревью, раунд 1). Сбой более позднего пересчёта, когда `loading` уже пуст, только пишется в log.
- Сигнал пересчёта `states` (`src/main/ipc/work-track.ts`): событие реестра, которое журнал пишет и дорожки рисуют,
  зовёт пересчёт после того, как журнал дописал файл (`sessionStatesWritten` в `src/main/agent/app-registry.ts`).
- Дорожки (`src/shared/work-track/lanes.ts`): ожидания и ошибки — в новых полях дорожки Session `waits` и `errors`;
  дорожка Run-ов берёт только Wait-ы journal-ов Run-ов; часы и дорожки Epic-ов их не считают. `Lanes.tsx` рисует
  ожидание штриховкой поверх turn-ов, ошибку — тонкой чертой; текста на дорожке нет, слова и время — в tooltip-е.
  В легенде добавлены `waits for you` и `error`.
- Вне «Где в коде»: `src/shared/work-track/facts.ts` (вид `error`, источник `session-state`),
  `src/renderer/work-track/SpanPanel.tsx` (слово `Error`), `src/main/ipc/work-track.ts` и
  `src/main/agent/app-registry.ts` (сигнал), `src/shared/ipc/work-track.ts` (комментарий),
  `test/contract/work-track-service.test.ts` и `test/unit/work-track-panel.test.tsx` (fake main отвечает на `watch`).
- e2e `test/e2e/work-track.spec.ts`: стаб отвечает и на `workTrack.watch`; новый test — Session на fake agent
  (`permission-interrupt`) ждёт permission, Day показывает её дорожку со штриховкой без текста, штриховка растёт после
  сдвига часов окна. Локально не запускался.
- Страница `docs/features/work-track.md` обновлена; русский перевод не правился (правило ADR-0088: в PR с поведением —
  только английская страница; перевод уже отстаёт).
- Code story: [10-live-work-track-вид.md](../stories/10-live-work-track-вид.md).
