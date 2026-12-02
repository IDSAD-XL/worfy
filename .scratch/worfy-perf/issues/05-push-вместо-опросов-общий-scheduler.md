# 05 — Push вместо опросов на каждую Session: общий scheduler, слияние ≤ 1/s, без изменений — ничего; окна списка агентов Product Session

Type: task
Status: claimed 2026-12-02T08:46Z
Branch: worfy-perf/05
Blocked by: 04, 06
Source: [spec.md](../spec.md), «Ticket-ы», строка 5; «Решения владельца», Q1 (часть 3 и «сюда же»: окна 2 MB списка
агентов Product Session); «Решения по реализации» («Модули» → scheduler и renderer); «Решения по test-ам», Seam 3;
«Риски» («Push теряет обновление»); истории 1, 4, 17; «Волны», Wave 4

Кто: агент.

Глубина ревью: high (main process: общий scheduler всех push-обновлений).

## Что происходит

- Каждая Session в renderer опрашивает main сама, без общей очереди: `claudeHome.subagents` каждые 2–5 s
  (`src/renderer/claude-home/subagents.ts:33`), `bindings.signals` каждые 3 s (`src/renderer/binding/store.ts:23`),
  `claudeHome.live` каждые 2 s (`src/renderer/claude-home/useClaudeHome.ts:145`), `checks.get` каждые 10 s
  (`src/renderer/canvas/badges/use-checks.ts:32`). Плюс внеочередной вызов на каждое `claudeHome.changed`.
- Повторы сливаются только внутри одного канала. Ответ без изменений всё равно создаёт новые объекты и будит
  подписчиков.
- Список агентов Product Session читает окно 2 MB transcript-а каждого идущего агента каждые 5 s; чтения идут
  внахлёст и не отменяются (`src/renderer/session/ProductAgentsList.tsx:54`, `src/renderer/session/ProductRailPanels.tsx:70`).
- После Ticket-а 04 worker знает, когда дерево Subagent-ов или сигналы Binding-ов изменились.

## Что строить

1. **Общий scheduler в main.** Ключ — канал и его аргументы (Project, Session). Источник — событие файла или worker-а
   (Ticket 04), а не таймер renderer-а. Слияние не чаще 1 раза в секунду на ключ (Q1).
2. **Без изменений — ничего.** Scheduler сравнивает ответ с прошлым по версии или hash и не отправляет его, если он тот
   же.
3. **Renderer подписывается**, а не опрашивает: `claudeHome.subagents`, `bindings.signals`, `claudeHome.live`,
   `checks.get`. Подписка открывается, когда Node или view на экране, и закрывается, когда его нет.
4. **Страховочный тик** — редкий (не чаще раза в 30 s на ключ): на случай пропущенного события файла (spec, «Риски»).
   Он тоже ничего не шлёт без изменений.
5. **`checks.get`** — те же правила, что сейчас: только пока у окна фокус, `gh` не чаще, чем сейчас
   (`docs/features/gate-and-github.md`, бейджи проверок).
6. **Список агентов Product Session:** одно чтение в полёте на агента; окно 2 MB читается только если файл вырос;
   чтение отменяется, когда список закрыт.
7. **Тот же результат.** Пользователь видит те же Subagent-ы, Binding-и, живые Session-ы и бейджи проверок, что раньше,
   с задержкой не больше 1 s после изменения файла.
8. **Budget на heavy-user fixture** (Q2): общий сценарий budget test-а Ticket-а 01 (всё сразу на живом стриминге) —
   p99 блока main thread ≤ 50 ms и ни одного блока > 200 ms (в CI — порог из «Итог» Ticket-а 01); e2e кадров Ticket-а
   02 — кадр ≤ 16 ms. Файлы этих сценариев в `test/perf/known/`, если они ещё есть, удалены.

## Где в коде

- `src/main/push/scheduler.ts` — общий scheduler (новый).
- `src/main/broadcast.ts` — отправка в окна.
- `src/main/ipc/claude-home.ts`, `src/main/ipc/bindings.ts`, `src/main/ipc/checks.ts` — каналы подписки.
- `src/shared/ipc/claude-home.ts`, `src/shared/ipc/bindings.ts`, `src/shared/ipc/checks.ts` — контракты каналов.
- `src/preload/index.ts` — подписка на новые события, если общий путь событий её не даёт.
- `src/renderer/claude-home/subagents.ts`, `src/renderer/claude-home/useClaudeHome.ts` — опросы Subagent-ов и живых
  Session.
- `src/renderer/binding/store.ts` — опрос сигналов Binding-ов.
- `src/renderer/canvas/badges/use-checks.ts` — опрос бейджей проверок.
- `src/renderer/session/ProductAgentsList.tsx`, `src/renderer/session/ProductRailPanels.tsx` — окна 2 MB.
- `test/unit/push-scheduler.test.ts` — test scheduler-а (новый).
- `test/unit/subagents.test.ts`, `test/unit/binding.test.ts`, `test/unit/checks-badges.test.tsx` — test-ы
  подписчиков.
- `test/perf/known/` — удалить файлы общего сценария, если они остались.
- `docs/features/sessions.md`, `docs/features/gate-and-github.md` — где страницы называют интервалы опросов.
- Read only: `src/main/usage/transcript-index/client.ts`, `src/main/claude-home/subagents.ts`,
  `src/main/claude-home/binding-signals.ts`, `test/contract/perf/heavy-user.ts`.

## Test-ы

- Unit test scheduler-а на test-часах: 10 событий одного ключа за 1 s дают одну отправку; ответ без изменений не
  отправляется; разные ключи не мешают друг другу; страховочный тик ловит изменение без события.
- Unit test-ы подписчиков: нет `setInterval` на Session; закрытый Node закрывает подписку.
- Unit test: список агентов Product Session не запускает второе чтение, пока первое в полёте, и не читает файл, который
  не вырос.
- Budget test Ticket-а 01 (общий сценарий) и e2e кадров Ticket-а 02.

## Готово, когда

- [ ] Unit test scheduler-а: 10 событий одного ключа за 1 s — одна отправка; ответ без изменений — ни одной.
- [ ] Unit test: страховочный тик находит изменение, событие которого пропущено, не чаще раза в 30 s на ключ.
- [ ] В renderer нет опроса по таймеру на каждую Session для `claudeHome.subagents`, `bindings.signals`,
      `claudeHome.live` и `checks.get`; unit test-ы подписчиков.
- [ ] Unit test: список агентов Product Session держит одно чтение в полёте на агента и не читает окно, если файл не
      вырос; закрытый список отменяет чтение.
- [ ] Изменение файла агента видно в renderer не позже чем через 1 s; test на test-часах.
- [ ] Общий сценарий budget test-а на heavy-user fixture: p99 ≤ 50 ms, ни одного блока > 200 ms; e2e кадров — кадр
      ≤ 16 ms (пороги CI — по «Итог» Ticket-ов 01 и 02); числа до и после — в «Итог».
- [ ] (вручную) Сделай: в Stable worfy открой большой Project, запусти Session с тремя Subagent-ами и смотри на Canvas
      и на бейджи проверок → Должно быть: Subagent-ы и их статусы появляются и меняются как раньше, бейджи проверок
      обновляются, worfy не замирает.
  - needs: mac stable
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
