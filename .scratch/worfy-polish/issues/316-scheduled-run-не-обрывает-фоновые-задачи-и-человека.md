# 316 — Scheduled run не обрывает свои фоновые задачи и не теряет слова человека

Type: task
Status: done 2026-12-23T15:44Z
PR: #3326
Branch: worfy-polish/316
Blocked by: —
Source: чтение Schedules и Autopilot на main `f936f05b8` агентом Orchestrator-а, 2026-12-23; test на fake agent, который это показывает, красный

Кто: агент. Глубина review — `medium`.

## Что происходит

Run по расписанию кончается на первом `result` агента (`src/main/schedules/run.ts`, `RunWatch.take`, `finish`). Отсюда три ошибки:

1. **Фоновые задачи убиты, а строка — Done.** Агент запустил фоновых Subagent-ов или команду и закончил ход словами «жду».
   worfy закрывает Session вместе с ними, чистый worktree удаляет и пишет Done без уведомления. Autopilot в том же
   случае ждёт (ADR-0029). `docs/features/schedules.md` о таком пределе не говорит.
2. **Interrupt человека не завершает run.** `event.interrupted` пропускается, Session стоит в `idle`, run — Running до 2
   часов; даты за это время — Skipped, в конце Timed out, который идёт в счёт трёх неудач до паузы.
3. **Сообщение человека теряется.** Он написал в Session, пока шёл ход: после `result` сообщение ушло агенту, и Session тут же
   закрылась. Ответа нет, и в очереди сообщения тоже нет.

## Что делаем

1. Пока у Session есть живые фоновые задачи, `result` run не кончает: worfy ждёт их конца и следующего `result`. Предел 2
   часа остаётся. Как Autopilot узнаёт о живых задачах — ADR-0029; взять то же, а не второй счётчик.
2. Прерванный человеком ход: Session отдаётся человеку (`giveBack`), worktree остаётся, строка кончается сразу. Исход —
   из тех, что уже есть; неудачей для паузы не считается.
3. В очереди Session есть сообщение человека, или его ход уже начался: Session отдаётся человеку, а не закрывается.

## Готово, когда

- [ ] Contract test на каждый из трёх путей на Claude Code, на Codex — там, где он даёт те же события; красные до правки.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/schedule-run-handover.test.ts test/unit/schedule-run-outcome.test.ts test/unit/schedule-scheduler.test.ts test/unit/schedule-store.test.ts --repeats 9` exit 0 · mac - · 7d2a43e82db8bbcfcfd1e8ae1df5b69ede77378f
- [ ] Задача, которая не кончается, упирается в предел 2 часа; test.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/schedule-run-handover.test.ts test/unit/schedule-run-outcome.test.ts test/unit/schedule-scheduler.test.ts test/unit/schedule-store.test.ts --repeats 9` exit 0 · mac - · 7d2a43e82db8bbcfcfd1e8ae1df5b69ede77378f
- [ ] Interrupt самого worfy по пределу времени ведёт себя, как сейчас.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/schedule-run-handover.test.ts test/unit/schedule-run-outcome.test.ts test/unit/schedule-scheduler.test.ts test/unit/schedule-store.test.ts --repeats 9` exit 0 · mac - · 7d2a43e82db8bbcfcfd1e8ae1df5b69ede77378f
- [ ] Run без фоновых задач и без человека кончается, как сейчас: Session закрыта, чистый worktree удалён.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/schedule-run-handover.test.ts test/unit/schedule-run-outcome.test.ts test/unit/schedule-scheduler.test.ts test/unit/schedule-store.test.ts --repeats 9` exit 0 · mac - · 7d2a43e82db8bbcfcfd1e8ae1df5b69ede77378f
- [ ] Mutant-ы красные, по одному на каждый путь.
  - evidence: test-run pass · 41 mutants of run.ts, store.ts and node-sessions.ts, 40 red and one equivalent (exit 0): `node scripts/vitest-electron.mjs test/contract/schedule-run-handover.test.ts test/unit/schedule-run-outcome.test.ts test/unit/schedule-scheduler.test.ts test/unit/schedule-store.test.ts` exit 1 · mac - · 7d2a43e82db8bbcfcfd1e8ae1df5b69ede77378f
- [ ] `docs/features/schedules.md` описывает все три случая.
  - evidence: test-run pass · `node scripts/check-feature-docs.mjs` exit 0 · mac - · 7d2a43e82db8bbcfcfd1e8ae1df5b69ede77378f
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3303 · - - · 052b74b0b42be76514686c1fa700b9055b7de4a7

## Где в коде

- `src/main/schedules/run.ts` — `RunWatch.take`, `observe`, `finish`
- `docs/adr/0029-*.md`, `docs/adr/0118-schedules.md`

## Итог

- **Фоновые задачи держат run.** Конец хода при живых задачах — в том числе с ошибкой — запоминается, а не кончает run
  (`RunWatch.take`, `src/main/schedules/run.ts`). Судит следующий ход, который начал конец задачи. Задач не осталось, а ход
  за `TASKS_GRACE_MS` (2 минуты) не начался — run кончается исходом последнего хода. Задача кончилась ещё внутри хода — то же
  ожидание: её ход может прийти следом. Ход без фоновых задач кончает run сразу. Счёт задач — тот же, что у Autopilot
  (ADR-0029): событие `background_tasks` самой Session. Предела в 60 минут без событий, как у Autopilot, нет: хватает 2 часов.
- **Interrupt человека** — сразу Needs you «its turn was interrupted». Interrupt самого worfy — по пределу времени и при
  выходе из worfy — ведёт себя, как раньше: Timed out и оборванный run, который ADR-0108 продолжает.
- **Сообщение человека** в очереди к концу хода, или ход, который он начал, пока run ждёт задач, — Needs you «you wrote in
  its Session». Ход при этом упал — причина падения стоит там же. Очередь выходит из Session и возвращается в неё, когда
  Session уже отдана: сообщение не начинает ход без человека.
- **Сообщение самого run-а — не слова человека.** Текст Schedule-а и сообщение продолжения идут с `own: true`
  (`startScheduled`, `resumeScheduled`, `src/main/agent/node-sessions.ts`). Agent упал до первого хода — run кончается Error и
  идёт в счёт трёх неудач, чистый worktree уходит. В Session остаётся notice, что сообщение не отправлено снова.
- **Причина у запроса в park — настоящая.** «got no answer in 60 minutes» — только когда 60 минут прошли. Прерван ход —
  «its turn was interrupted», упал — причина падения; ход или Subagent кончился раньше ответа — «stopped waiting before you
  answered». Запрос, который ещё открыт при чистом конце хода, — тоже Needs you, а не Done.
- **`busy` после запроса — не новый ход.** Запрос фонового Subagent-а, открытый к концу основного хода, Session снимает уже после
  `result`: run по-прежнему ждёт задач и кончается в срок, а не висит до 2 часов.
- **Attention item запроса закрывается**, когда run кончился Error или Timed out (`closeItem`, `src/main/schedules/run.ts`).
- **Причина длиннее 2000 знаков** обрезается там, где пишется строка (`putRun`, `src/main/schedules/store.ts`): раньше такая
  строка не записывалась и оставалась без исхода.
- **Исход — Needs you, нового нет.** По ADR-0118, пункт 8, это и есть «дальше продолжает человек». В счёт трёх неудач он не
  идёт и ряд обрывает, как Done. Attention item и уведомление — по таблице, которую подтвердил владелец; уведомление не
  показывается, пока окно worfy в фокусе.
- Отданная Session — больше не run: политика закрыта, worktree и задачи остаются, следующая дата свободна.
- Run, который ждёт задач, при перезапуске worfy считается оборванным, как посреди хода: правила ADR-0108 те же.
- Codex о фоновых задачах worfy не сообщает, поэтому run на Codex по-прежнему кончается с ходом. Interrupt и сообщение
  работают на обоих Vendor-ах.

Не менялось: по пределу 2 часа Session закрывается, и сообщение, которое в этот момент ждёт в очереди, уходит вместе с
ней. `src/main/agent/session.ts` не тронут: взяты готовые `handOverQueue` и `adoptQueue`. ADR-0118 получил Amendment к пункту 8.

Осталось: пока у Schedule-а за последние 14 дней есть более ранний run с исходом Needs you, item «waits for your answer»
run-а, который кончился Error или Timed out, остаётся открытым: ядро внимания закрывает items всего Schedule-а разом, а item,
который ещё ждёт человека, закрывать нельзя.

gate fast не запускался: полный run делает CI.
