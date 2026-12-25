# 444 — Autopilot: ожидание на границе не останавливает очередь и не теряет Ticket, агенты workflow-скрипта видны при выходе

Type: task
Status: done 2026-12-25T16:09Z
PR: #3468
Branch: worfy-polish/444
Blocked by: 425
Source: глубокий review Autopilot (Opus, Fable), 2026-12-25; показано чтением кода на ee1f15a52, test-ов ещё нет

Кто: агент. Глубина review — `high`: Run без человека.

## Что происходит и что делаем

Сначала покажи каждый пункт красным test-ом. Если пункт не подтвердился, исправления не делай и напиши почему.

1. Run с очередью A, B, C ждёт Start window или budget, чтобы отправить последний ready Ticket Epic-а A. За это время Ticket закрыли. После ожидания Run останавливается с `send-failed` («No ready wave»), B и C не начинаются. `cycle.ts:531-533`, `run.ts:3831`, `:3576`, `epic-queue.ts:44`, `:99`. После ожидания Run читает workflow заново и решает, как в обычном конце Wave: нечего отправлять — Epic закончен, очередь идёт дальше. Настоящий сбой отправки по-прежнему останавливает.
2. Wave оставила Ticket в `claimed`, его продолжение ждёт budget или Start window, и Run остановился (Force stop, `session-error`). `run-stopped` Ticket-а не называет, следующий Run его не берёт, зависимые стоят. `run.ts:3533-3540`, `:3803-3807`, `:930-938`, `:4378`, `checkpoint.ts:287`. `autopilot-faults.md:119-123` обещает обратное. При ожидании продолжения Ticket-ы Wave остаются известны Run-у. Мягкий Stop и выход из worfy — тоже.
3. После crash-а время обрыва берётся из последней строки журнала, а в долгом ожидании Run часами ничего не пишет: Run сам не продолжается и называет неверное время (`checkpoint.ts:280-281`, `run.ts:2374`). Редкая отметка «Run жив» в папке данных, не строка журнала; время обрыва — более позднее из двух. Правило часа (ADR-0108) не меняется. Сон компьютера отметку не подделывает.
4. Агенты инструмента `Workflow` лежат в `<session>/subagents/workflows/<runId>/agent-*.jsonl` (ADR-0035), а `subagentsBeside` (`held-tickets.ts:90`, `:111-115`) читает только `<session>/subagents/`. При выходе посреди их `git push` или `gh pr merge` worfy не ждёт, а после старта Ticket продолжается сам без метки unknown side effects. Читать оба места, одним общим способом с `src/main/claude-home/subagents.ts:55-58`; то же в `src/main/agent/continuity.ts:1188-1193`.

## Готово, когда

- [x] Test-ы на каждый пункт, красные без исправления; для 1 также: Ticket закрыт в ожидании budget, осталось продолжение без ready Ticket-ов, последний Epic очереди.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/autopilot-boundary-wait.test.ts test/contract/autopilot-journal.test.ts test/contract/restart-check-long-session.test.ts test/unit/autopilot-checkpoint.test.ts test/unit/autopilot-cycle.test.ts test/unit/autopilot-restart.test.ts test/unit/quit-grace.test.ts --repeats 9` exit 0 · mac - · 0433f09ac1f3c4b4f1b1c4996f594202442c0373
- [x] Прежние test-ы Autopilot, checkpoint-а, quit и continuity зелёные, mutant-ы красные. `docs/features/autopilot.md`, `autopilot-faults.md` говорят то же, что код.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` over the 80 test files of the touched modules exit 0, 23 mutants red · mac - · 0433f09ac1f3c4b4f1b1c4996f594202442c0373
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3452 · - - · 0128561ac7404f72322c6baa87addd35fbe2b42c

## Где в коде

- `src/main/autopilot/run.ts`, `held-tickets.ts`, `src/shared/autopilot/cycle.ts`, `checkpoint.ts`, `src/main/quit-grace.ts`, `src/main/agent/continuity.ts`

## Итог

1. **Подтверждено.** Run вставал с `send-failed` («No ready wave»), Epic B не начинался. Теперь после ожидания Run читает workflow заново, и cycle решает, как в конце Wave: новое событие `wait-over`. Отправлять нечего — начинается следующий Epic, а в последнем Run кончается с `no-ready-wave`, `blocked-tickets` или `tickets-done`. Перед этим применяются отложенные правки очереди. Настоящий сбой отправки по-прежнему даёт `send-failed`. Если workflow не читается, причина теперь `workflow-error`.
2. **Подтверждено.** Ticket, чьё продолжение ждёт budget или Start window, теперь называют `run-stopped` и `run-suspended`, и следующий Run его берёт. Так при Force stop, мягком Stop, `session-error` и выходе из worfy, в том числе после рестарта. При выходе Ticket и раньше не терялся: Run продолжался по журналу, пустым был только список в `run-suspended`.
3. **Подтверждено.** Раз в 5 минут Run пишет время в файл `<run>.alive` рядом с журналом. После crash-а время обрыва — более позднее из последней строки и этого файла. Во сне таймер не срабатывает. Файл исчезает вместе с `run-stopped`.
4. **Подтверждено** для выхода, продолжения Run-а и проверки Session после рестарта. Список Subagent-ов теперь один: `subagentTranscripts` в `src/main/claude-home/subagents.ts`. Проверка Session ещё читает `journal.jsonl` запуска: агент скрипта кончает без `end_turn` (ADR-0035) и иначе выглядел бы оборванным.

Доработка после review PR #3452:

- Run, продолженный после рестарта в Wave 1 Epic-а A, терял ждущий продолжения Ticket в Wave 1 Epic-а B: номер оборванной
  Wave переходил в новый Epic. Теперь он сбрасывается вместе с остальным при начале Epic-а.
- Продолжаемый Ticket, закрытый за ожидание, больше не стоит в строке статуса как `continuing`, если Wave ждёт снова.
- Stop или Force stop, нажатый в момент конца ожидания, останавливает Run со своей причиной и тогда, когда workflow не читается.
- Выход больше не читает transcript-ы агентов скрипта, которых закончил `journal.jsonl` их запуска. Правило общее с
  проверкой Session: `endedInWorkflow` в `src/main/claude-home/subagents.ts`.
- Test-ы на два правила, которых никто не держал: сброс продолжения перед чтением красного main и больше 200 запусков
  workflow в одной Session. 15 mutant-ов на доработку красные; один сначала выжил, test усилен.

ADR-0005, 0051 и 0108 получили по записи в Amendments.

После второго review: агент скрипта, начавший заново после своего конца, снова считается работающим; Stop или Force stop,
нажатый, пока Run читает workflow, чтобы закончить Epic и пойти к следующему, останавливает Run со своей причиной.

Не исправлено, вне ticket-а:

- Ticket, закрытый за время ожидания его продолжения, `run-stopped` всё ещё называет, если Run остановили в этом ожидании.
- Продолжали два Ticket-а, один закрыли в ожидании: строка о продолжении для Orchestrator-а всё ещё называет оба.
- После `main-red` застрявший Ticket в `run-stopped` не назван, и следующий Run его не берёт. Так было и раньше.
- Crash в первые 5 минут после долгого сна датируется временем до сна.

Не проверено: настоящий сон и crash, настоящий запуск инструмента `Workflow`, e2e, окно приложения.

Проверено после merge-а последнего commit-а ветки 425: 80 test-файлов затронутых модулей, изменённые test-файлы с `--repeats 9`, `pnpm typecheck`, `eslint` изменённых файлов — exit 0. Test-ы пунктов 1, 2 и 4 были красными до исправления. Пункт 3 проверен иначе: код написан раньше test-ов, а без отметки test-ы красные (mutant-ы). 23 mutant-а, все красные; пять сначала выжили, для них добавлены test-ы. gate fast не запускался: brief его запрещает, полный run делает CI.
