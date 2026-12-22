# 287 — Autopilot: сбой при продолжении оборванного Run-а оставляет Resume и Discard

Type: task
Status: done 2026-12-22T15:56Z
PR: #3280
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
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/autopilot-faults-restart.test.ts --repeats 9` exit 0 · mac - · e7958c90badd9601f9b39ed4d469b779e3f947f4
- [ ] Test: отказ после ожидания занятого Orchestrator-а оставляет Run оборванным, и Resume проходит, когда Epic
      свободен; или в «Итог» названо, почему это не сделано.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/autopilot-faults-restart.test.ts --repeats 9` exit 0 · mac - · e7958c90badd9601f9b39ed4d469b779e3f947f4
- [ ] Test: выход приложения во время чтения отметок оставляет Run оборванным, Journal не меняется.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/autopilot-faults-restart.test.ts --repeats 9` exit 0 · mac - · e7958c90badd9601f9b39ed4d469b779e3f947f4
- [ ] Test: автоматическое продолжение коротко (предел назван) ждёт первого соединения с Linked machine; без Linked machine
      не ждёт ничего.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/autopilot-faults-restart.test.ts --repeats 9` exit 0 · mac - · e7958c90badd9601f9b39ed4d469b779e3f947f4
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/link-first-connection.test.ts --repeats 9` exit 0 · mac - · e7958c90badd9601f9b39ed4d469b779e3f947f4
- [ ] `docs/features/autopilot-faults.md` описывает эти случаи.
  - evidence: commit pass · worfy-polish/287, 279: a lifted pause waits for the Linked machines; a cut-off Run of an added Project is told · - - · e7958c90badd9601f9b39ed4d469b779e3f947f4
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3275 · - - · e6c03d7c7db88e1bfa44df7328fe97c155cee6ad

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
- Отказ пишет в Journal новую строку `continue-refused` (`after`, `cutAt`, `message`): время и причина обрыва остаются
  первыми и после следующего перезапуска, поэтому Run, оборванный давно, сам не идёт. Старая версия worfy такую строку
  пропускает и считает Run оборванным сбоем на строке перед ней. Бриф запрещал менять формат; строку попросили после review.
- Journal-ы всех проектов читаются до ожидания, а start человека сам читает Journal своего проекта, если тот ещё не прочитан.
- Run, который пойдёт сам, говорит об этом: `cut off by restart · 14:05 · goes on`, Resume и Discard работают и решают сразу,
  toast и Ask не появляются. Отказ, который пришёл после ожидания, показывает toast с причиной.
- Снятие паузы ждёт Linked machines так же: остаток того же ожидания от запуска приложения, потом ещё раз смотрит на решение
  человека, новую паузу и выход.
- В проекте, добавленном после запуска worfy, Run сам не идёт: start отказывает, и окно получает состояние с Resume и Discard.
- Выход приложения проверяется ещё раз перед первой строкой: при чтении отметок или открытии Journal он остаётся прежним.
- Автоматическое продолжение ждёт Linked machines не дольше `LINK_WAIT_MS` (5 секунд), один раз за запуск; без Linked machine
  и для Resume ожидания нет. Подключено через `src/main/link/first-connection.ts` и `src/main/index.ts`.
- Ограничение: машина, которая соединяется дольше 5 секунд, не спрошена, как и раньше.

gate fast не запускался: полный run делает CI.
