# 10: Live Work track — вид: дорожки до «сейчас», ожидания и ошибки из журнала

Type: task
Status: claimed 2026-12-09T03:11Z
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
- [ ] e2e Work track Day live зелёный в `ci-ok`.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
- [ ] (вручную) Сделай: в Stable worfy держи открытым Work track Day, пока идёт волна, запущенная вручную → Должно быть:
      дорожки растут, видно, кто ждёт твоего ответа и где ошибка; раскрытые Session-ы и прокрутка не сбиваются.
  - needs: mac stable
