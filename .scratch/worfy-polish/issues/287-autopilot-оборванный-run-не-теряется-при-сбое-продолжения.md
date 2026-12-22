# 287 — Autopilot: сбой при продолжении оборванного Run-а оставляет Resume и Discard

Type: task
Status: claimed 2026-12-22T13:35Z
Branch: worfy-polish/273
Blocked by: None — can start immediately
Source: отчёт исполнителя и review audit-2026-12-21/26 (PR #3254), находки вне diff-а, 2026-12-22

Кто: агент. Глубина review — `medium`. Начинать после merge PR #3254: тот же код.

## Что происходит

- `src/main/autopilot/run.ts`, `continueCutOff`: если при старте приложения `continueRun` не отказал, а бросил ошибку
  (например, из чтения отметок), Run не попадает в `cutOffs`. До следующего запуска worfy кнопок Resume и Discard нет, а
  проект уже отмечен прочитанным. Journal цел.
- Там же, `begin()` → `startChecks()` → `refuse()`: продолженный Run ждал занятый Orchestrator, а Epic за это время пошёл
  в другом месте. Run заканчивается `run-stopped` `start-refused`, и продолжить его уже нельзя, хотя отказ временный.
- `continueRun`: после проверки выхода (`quitting`) идут чтение отметок и открытие Journal, повторной проверки нет, хотя в
  `start()` она есть. Выход приложения в этот момент пишет `run-continued`, и Wave уходит уже при выходе (reviewer
  воспроизвёл).
- Автоматическое продолжение начинается до того, как поднялась связь с Linked machine: вопрос уходит раньше соединения,
  и тот же Epic может пойти на двух машинах. `unasked` при этом пуст.

Первую находку reviewer воспроизвёл; вторую — нет: начать с test-а.

## Готово, когда

- [ ] Test: `continueRun` бросает при старте приложения — состояние `cutOff` с текстом ошибки, Resume и Discard работают.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/autopilot-faults-restart.test.ts --repeats 9` exit 0 · mac - · 1a095d1e137da87a03003cb406ac80e8a78dd92c
- [ ] Test: отказ после ожидания занятого Orchestrator-а оставляет Run оборванным, и Resume проходит, когда Epic
      свободен; или в «Итог» названо, почему это не сделано.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/autopilot-faults-restart.test.ts --repeats 9` exit 0 · mac - · 1a095d1e137da87a03003cb406ac80e8a78dd92c
- [ ] Test: выход приложения во время чтения отметок оставляет Run оборванным, Journal не меняется.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/autopilot-faults-restart.test.ts --repeats 9` exit 0 · mac - · 1a095d1e137da87a03003cb406ac80e8a78dd92c
- [ ] Test: автоматическое продолжение коротко (предел назван) ждёт первого соединения с Linked machine; без Linked machine
      не ждёт ничего.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/autopilot-faults-restart.test.ts --repeats 9` exit 0 · mac - · 1a095d1e137da87a03003cb406ac80e8a78dd92c
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/link-first-connection.test.ts --repeats 9` exit 0 · mac - · ca8ac3dedb6555704c1c3b08192b4495d5cd8c44
- [ ] `docs/features/autopilot-faults.md` описывает эти случаи.
  - evidence: commit pass · worfy-polish/287, 279: describe the runs that stay cut off and the messages of a dead process · - - · 1a095d1e137da87a03003cb406ac80e8a78dd92c
- [ ] CI PR-а зелёный.

## Где в коде

- `src/main/autopilot/run.ts` — `continueCutOff`, `continueRun`, `leaveCutOff`, `begin`
- `test/contract/autopilot-faults-restart.test.ts`

## Итог

- Продолжение, которое бросило ошибку при старте приложения или после снятия паузы, оставляет Run в `cutOff` с её текстом;
  Resume и Discard работают.
- Вторая находка воспроизвелась: до правки
  `node scripts/vitest-electron.mjs test/contract/autopilot-faults-restart.test.ts -t "ticket 287"` дал exit 1, Run заканчивался
  `start-refused`. Теперь отказ после ожидания занятого Orchestrator-а, как и Orchestrator, который не удалось взять, оставляет
  Run оборванным без `run-stopped`, и Resume проходит, когда Epic свободен. Каждая попытка пишет `run-continued`, и правило
  часа её считает.
- Выход приложения проверяется ещё раз перед первой строкой: при чтении отметок или открытии Journal он остаётся прежним.
- Автоматическое продолжение ждёт Linked machines не дольше `LINK_WAIT_MS` (5 секунд), один раз за запуск; без Linked machine
  и для Resume ожидания нет. Подключено через `src/main/link/first-connection.ts` и `src/main/index.ts`: `src/main/ipc/**` в этой
  Wave правит соседний Ticket.
- Ограничение: машина, которая соединяется дольше 5 секунд, не спрошена, как и раньше.

gate fast не запускался: полный run делает CI.
