# 16: Продолжение scheduled run-а после перезапуска worfy (ADR-0108)

Type: task
Status: done 2026-12-05T21:53Z
PR: #2704
Branch: worfy-schedules/16
Blocked by: 05, 08
Source: отступление Ticket-а 05 (PR #2591) от spec-а, раздел «Сбои и что видит пользователь», строка «Перезапуск worfy посреди
run-а»; Ticket 06, «Итог», пункт «Перезапуск (ADR-0108)» — «Зовёт Ticket 05»

Кто: агент. Глубина ревью — `high`.

## Что происходит

- Spec: при перезапуске worfy посреди run-а Session продолжается сама, если обрыв не дольше часа; иначе исход Interrupted.
  Предел 2 часа считается от первого старта.
- Ticket 06 дал `afterRestart(scheduleId, line, resume | null)`: с `resume` run заново открывает свою политику и продолжает
  Session unattended, с `judgePush` и `WORFY_SCHEDULED_RUN`.
- Планировщик Ticket-а 05 всегда зовёт его с `resume = null`: run после перезапуска кончается Interrupted с уведомлением.
  Причина: у Session run-а нет записи о её последнем событии, а проверки continuity.ts (не жив ли прежний процесс, не было
  ли неизвестных побочных эффектов) к ней не применены — `live-sessions.ts` не пишет записи о Session, которую ведёт run.
  В `src/main/schedules/scheduler.ts` это помечено `shortcut:`.

## Что строить

- Для Session run-а — своя запись о последнем событии (или запись `live-sessions.ts` с признаком run-а, которую continuity.ts
  не продолжает сам), чтобы планировщик знал длину обрыва.
- На старте main: обрыв не дольше часа, прежний процесс не жив, неизвестных побочных эффектов нет — `afterRestart` с
  `resume`; иначе Interrupted с уведомлением, как сейчас. Те же проверки, что у continuity.ts, без второй копии их правил.
- Предел 2 часа — от первого старта, не от продолжения. Второй run на ту же дату не стартует.
- Снять `shortcut:` в `scheduler.ts`.

## Где в коде

- `src/main/schedules/scheduler.ts`, `src/main/schedules/app.ts`, `src/main/schedules/run.ts`
- `src/main/live-sessions.ts`, `src/main/continuity.ts`
- `test/unit/schedule-scheduler.test.ts`, `test/unit/live-sessions.test.ts`, `test/unit/continuity.test.ts`
- `docs/features/projects.md`
- `.scratch/worfy-schedules/issues/16-продолжение-run-а-после-перезапуска.md`
- `.scratch/worfy-schedules/stories/16-продолжение-run-а-после-перезапуска.md`

## Готово, когда

- [ ] Обрыв до часа — Session run-а продолжается unattended, с политикой run-а; дольше часа, живой прежний процесс или
      неизвестные побочные эффекты — Interrupted с уведомлением; 2 часа — от первого старта. Test-ы, красные до правки.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/schedule-scheduler.test.ts test/unit/schedule-run-outcome.test.ts test/unit/continuity-rules.test.ts` exit 0 (115 passed; 22 new tests red before the change; 12 mutants killed, the 1-hour and 2-hour boundaries and a second run of the date among them) · mac - · 2f532b042bde08ecf88751063dd2ba751cc89a62
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` over 23 test files of the touched modules exit 0 (533 passed; round 2) · mac - · 1bc3e6e05a1e1e634f83c70e88c517f8c62baa72
  - evidence: review pass · PR #2704 · - - · e701346b5fbbd4e38956ca8591a291669044c063
- [ ] Session человека продолжается continuity.ts как раньше; Session run-а — никогда attended.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/continuity.test.ts test/contract/app-orchestrators-continue.test.ts test/contract/app-orchestrators-pause.test.ts test/contract/update-restart-continuity.test.ts test/unit/live-sessions.test.ts test/contract/live-sessions.test.ts test/unit/schedule-run-outcome.test.ts` exit 0 (person Sessions as before; a run continues only with scheduleLaunch, unattended) · mac - · 2f532b042bde08ecf88751063dd2ba751cc89a62
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/live-sessions.test.ts test/unit/schedule-run-outcome.test.ts` exit 0 (round 2: a resumed run Session never gets a record before it is marked, red before the fix; a failure while quitting leaves the line cut off; mutants R2-M1..M3 red) · mac - · 1bc3e6e05a1e1e634f83c70e88c517f8c62baa72
  - evidence: review pass · PR #2704 · - - · e701346b5fbbd4e38956ca8591a291669044c063
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/47569315888/job/145833158133 · ci - · e701346b5fbbd4e38956ca8591a291669044c063

## Итог

Запись run-а — его же строка истории (`src/shared/schedules/schedule.ts`): `lastEventAt` — время последнего события
Session (`run.ts` пишет его не чаще раза в `TOUCH_MS`, 30 с), `sessionId` после `renamed` пишется сразу, `continuedAt` —
продолжения за последний час. `live-sessions.ts` по-прежнему не пишет записи о Session run-а, и continuity.ts её не
продолжает.

На старте main `ScheduleScheduler.start` ставит каждую строку без исхода первой в очередь (`carryOn`): run продолжается,
если его 2 часа от первого старта не кончились, Project не на паузе и `restart` говорит «да». В приложении `restart` —
`runRestartChecks` из continuity.ts поверх `runRecord(line)`: те же шаги 2–4, что у Session человека (неизвестные
побочные эффекты прерванного хода, правило часа и cap 2, прежний процесс), — функции `cutOffTurnCheck`, `hourAndCap`,
`previousGone`, которыми теперь пользуется и `Continuity.one`. Части машины (транскрипт, прежний процесс, ожидание и
kill) вынесены из `continueAfterRestart` в `restartCheckParts` (`src/main/agent/app-orchestrators.ts`). Дальше
`afterRestart` с `canvasRunResume`: политика run-а открывается заново, Session идёт unattended со `scheduleLaunch`, и это
run в работе как любой другой — keep-awake, остаток 2 часов (deadline от `startedAt`), серия сбоев. Иначе — Interrupted с
уведомлением, как раньше. `shortcut:` в `scheduler.ts` снят.

Test-ы: 22 новых test-а в `schedule-scheduler`, `schedule-run-outcome` и `continuity-rules` были красными до правки;
после — 115 passed, 37 файлов test-ов затронутых модулей — 972 passed. 12 mutant-ов, все красные: граница 2 часов
(`>=` → `>`), 2 часа от продолжения, второй run той же даты вместо продолжения, без правила часа и cap, граница часа в
`continuityRule`, обрыв от старта вместо последнего события, без проверки прежнего процесса, run на паузе Project-а,
закрытие при выходе как Error, `TOUCH_MS` (`>=` → `>`), продолжения старше часа на строке, сбой проверок без конца строки.

Вне «Где в коде» правились (без них Ticket не делается):

- `src/shared/schedules/schedule.ts` — поля `lastEventAt` и `continuedAt` строки: store разбирает строку этой схемой и
  отбросил бы новые ключи.
- `src/main/agent/app-orchestrators.ts` — `restartCheckParts`: иначе проверки прежнего процесса и транскрипта пришлось бы
  копировать.
- `test/unit/schedule-windows-background.test.ts` — заглушка `afterRestart` отвечает `RunStarted`.
- `docs/features/sessions.md` («After a restart») и `docs/features/projects.md` (пауза Project-а); русский перевод не
  правился (ADR-0088).
- Пути в «Где в коде» устарели: `live-sessions.ts` и `continuity.ts` лежат в `src/main/agent/`, test-ы правил — в
  `test/unit/continuity-rules.test.ts`; `live-sessions.ts` правки не потребовал.

Решено по ходу, где Ticket молчит:

- **Своя запись, а не запись `live-sessions.json` с признаком run-а.** Запись run-а в `live-sessions.json` переписала бы
  файл прошлого запуска раньше, чем continuity.ts его прочтёт (catch-up и продолжение стартуют до первого окна), а сборка
  до этой, после Roll back, продолжила бы такую запись как Session человека — attended.
- **Выход из worfy.** Раньше при выходе Session run-а закрывалась, и run кончался Error «The Session closed before its
  turn ended» — продолжать было нечего. Теперь закрытие или сбой Session, пока registry уходит (`isDeparting`), оставляет
  строку без исхода, с `lastEventAt`; политика закрывается, уведомлений нет. Ход, который успел кончиться за 60 секунд
  ожидания выхода, кончает run как обычно.
- **2 часа кончились к перезапуску** (ровно 2 часа тоже) — Interrupted, проверки не спрашиваются; Timed out не ставится:
  run прервал перезапуск, а не предел.
- **Project на паузе** — Interrupted, а не ожидание снятия паузы, как у Session человека.
- **Сбой самих проверок** (не читается Claude home) — «нет», Interrupted.
- **Текст уведомления** Interrupted — «Interrupted in <Project>: worfy restarted during the run and did not continue
  it»: прежний «worfy was closed for over an hour» неверен для неизвестных побочных эффектов и прежнего процесса.
  Причина — в log main.
- **Строка без `lastEventAt`** (сборка до этой) считается оборванной в момент старта run-а.
- **Причина перезапуска** (`update`) в сообщении продолжения run-а не называется: оно говорит просто о перезапуске.
- Порядок: продолжение ждёт в очереди планировщика до дат; ожидание прежнего процесса (до ~10 с) задерживает старт
  других Schedule-ов того же запуска.

Второй раунд (review REJECTED):

- **Session run-а в `live-sessions.json`.** Registry отдаёт событие наблюдателю раньше sink-а run-а. Поэтому продолженная
  (и новая) Session run-а в состоянии `busy` успевала попасть в записи как Session человека до `markRunSession` и
  переписать файл прошлого запуска раньше, чем его прочтёт continuity.ts. Теперь `LiveSessions.records` не пишет
  unattended Session на Session Node вовсе: такая Session бывает только у scheduled run-а. Отданная человеку Session
  становится attended (`becomeAttended`) и снова получает запись. Test был красным до правки.
- **Сбой Session при выходе.** Test на `state: error` при `departing() = true`: строка остаётся без исхода.
- **Текст строки истории** Interrupted (`src/renderer/schedules/words.ts`) — тот же, что у уведомления. Комментарий схемы
  `interrupted` перечисляет причины.
- **ADR-0108** — Amendment 2026-12-05: запись run-а лежит в строке истории, и выход оставляет строку без исхода до
  следующего старта.
- Mutant-ы раунда: «unattended Session Node снова пишется», «проверка без вида Node», «сбой при выходе — Error» —
  красные. 23 файла test-ов затронутых модулей — 533 passed.

Осталось: `pnpm test` целиком и `ci-ok` — CI. Ручной перезапуск приложения посреди run-а не проверялся (без запуска
Electron по брифу).
