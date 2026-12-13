# Mutation testing 2026-12-13, третий прогон — test-ы, которые не замечают поломку кода

Status: ready-for-agent
Базовый коммит: `76a5016f1`
Источник: mutation testing Orchestrator-а 2026-12-13, три прогона: процесс main (46 mutant-ов), скрипты Harness (45), логика renderer и shared (43); прошлые прогоны — Epic-и mutation-2026-12-13 и mutation-2026-12-13-r2.

Mutant — копия кода с одной намеренной поломкой (условие перевёрнуто, часть условия удалена, граница сдвинута).
Каждый mutant ставился отдельно, после него запускались test-ы того же модуля, потом изменение снималось через
`git checkout`. Если test-ы остаются зелёными, mutant «выжил»: код можно сломать так, и никакой test этого не заметит.
Эквивалентный mutant — тот, с которым код ведёт себя так же, как без него.

Итог трёх прогонов по их отчётам: 134 mutant-а, 104 убиты, 28 выжили, 2 эквивалентных. Находки выживших названы
сквозными номерами H1–H7 (HIGH) и M1–M15 (MED); номера общие для трёх прогонов.

Каждый Ticket этого Epic-а добавляет test, который убивает выживший mutant. Код меняется, только если новый test
покажет, что код и сейчас неверен. Находки HIGH и MED стали Ticket-ами. Находки LOW — только таблица: по правилу
владельца находки LOW Ticket-ами не становятся.

Все `файл:строка` ниже Orchestrator перечитал (`sed -n`) на `68eb751d1` (origin/main на момент записи). Ни один файл
кода из таблиц между `76a5016f1` и `68eb751d1` не менялся (`git diff --stat 76a5016f1 68eb751d1 -- src harness`
пуст), поэтому номера строк кода одни и те же на обоих коммитах. Из test-файлов, которые называют Ticket-ы, за это время
изменился только `test/contract/vendor-account-homes.test.ts` (Ticket 09): его строки ниже даны на `76a5016f1`, а на
`68eb751d1` они на 7 больше. Все 22 находки HIGH и MED по чтению подтвердились; отброшенных нет.

## Файлы

### Процесс main (прогон 3): 46 создано, 33 убито, 12 выжили, 1 эквивалентный

| Файл | создано / убито / выжило |
|---|---|
| `src/main/link/service.ts` | 5 / 3 / 2 |
| `src/main/agent/env.ts` | 4 / 4 / 0 |
| `src/main/claude-home/registry.ts` | 4 / 2 / 2 |
| `src/main/agent/session.ts` | 5 / 3 / 1 (+1 эквивалентный) |
| `src/main/agent/orchestrator.ts` | 4 / 2 / 2 |
| `src/shared/autopilot/journal.ts` | 5 / 4 / 1 |
| `src/main/autopilot/run.ts` | 5 / 4 / 1 |
| `src/main/workflow/watch.ts` | 3 / 3 / 0 |
| `src/main/workflow/stages.ts` | 3 / 1 / 2 |
| `src/main/notify.ts` | 3 / 2 / 1 |
| `src/shared/flight-recorder/journal-walk.mjs` | 3 / 3 / 0 |
| `src/main/vendors/session.ts` | 2 / 2 / 0 |

### Скрипты Harness (прогон 4): 45 создано, 35 убито, 10 выжили

| Файл | создано / убито / выжило |
|---|---|
| `harness/hooks/guard.mjs` | 10 / 5 / 5 |
| `harness/lib/privacy.cjs` | 7 / 3 / 4 |
| `harness/bin/ticket` | 7 / 6 / 1 |
| `harness/bin/epic-status` | 7 / 7 / 0 |
| `harness/lib/evidence.cjs` | 6 / 6 / 0 |
| `harness/hooks/gate-paths.mjs` | 3 / 3 / 0 |
| `harness/hooks/inject-rules.mjs` | 3 / 3 / 0 |
| `harness/lib/verdict.cjs` | 2 / 2 / 0 |

### Логика renderer и shared (прогон 5): 43 создано, 36 убито, 6 выжили, 1 эквивалентный

| Файл | создано / убито / выжило |
|---|---|
| `src/shared/layout/free-place.ts` | 4 / 4 / 0 |
| `src/shared/agent/status-block.ts` | 4 / 4 / 0 |
| `src/renderer/project-panel/needs-you.ts` | 5 / 4 / 1 |
| `src/renderer/canvas/ticket-card.ts` | 4 / 3 / 1 |
| `src/renderer/canvas/epic-layout.ts` | 5 / 3 / 1 (+1 эквивалентный) |
| `src/shared/workflow/pipeline.ts` | 5 / 5 / 0 |
| `src/shared/autopilot/forecast.ts` | 4 / 4 / 0 |
| `src/shared/autopilot/epic-queue.ts` | 5 / 4 / 1 |
| `src/renderer/canvas/badges/review-threads.ts` | 4 / 2 / 2 |
| `src/shared/layout/derived.ts` | 3 / 3 / 0 |

Расхождение в отчёте прогона 5: для `src/renderer/canvas/epic-layout.ts` таблица даёт одного выжившего, а находок по
этому файлу две (M1 на `:198` и M2 на `:486`). По чтению подтверждаются обе, поэтому обе стали частью Ticket-а 12.
Выживших в прогоне 5 по списку находок 7, а не 6; какое из чисел таблицы прогона («убито» или «эквивалентный») сбито на
единицу, отчёт не говорит.

## Выжившие — HIGH

| № | Адрес | Mutant и что теряет человек | Test, который его убивает | Куда |
|---|---|---|---|---|
| H1 | `src/main/agent/orchestrator.ts:872` (событие `init`, с `:856`) | `event.sdkSessionId !== entry.savedSessionId` → `entry.savedSessionId === null`. Когда resume сохранённой сессии получает в `init` новый id, Node Orchestrator-а оставляет старый id в своих данных. После перезапуска приложения открывается старый разговор; последние turn-ы молча потеряны | сохранённый id `a`, fake `init` при resume приходит с id `b`: в данных Node `sessionId` — `b` | Ticket 04 |
| H2 | `src/main/autopilot/run.ts:4387` (`write`, с `:4385`) | из условия убрано `\|\| run.sealed`. После `run-suspended` (`suspendEnd`, `:2605`, строка `:2609`, `sealed` на `:2610`) journal run-а принимает ещё строки, например `run-stopped` с `orchestrator-returned` при закрытии Session на выходе. После перезапуска Run читается как остановленный, а не прерванный выходом, и сам не продолжается | `recordQuit('quit')`, потом закрыть Session или закончить turn: последняя строка journal — всё ещё `run-suspended` | Ticket 05 |
| H3 | `harness/hooks/guard.mjs:270` (раздел 1, «Destroying uncommitted work», с `:244`) | `/^-[a-zA-Z]*f/` → `/^-f/`: `git clean -df` больше не отказывается, неотслеживаемые файлы удаляются без следа. Раздел 1 проверен test-ами почти только на `git reset --hard` | `git clean -df` → deny с причиной про force flag | Ticket 01 |
| H4 | `harness/hooks/guard.mjs:275` | убрано `first === "pop"`: `git stash pop` проходит и может забрать запись stash другой Session (стек общий для всех worktree-ов) | `git stash pop` → deny | Ticket 01 |
| H5 | `harness/hooks/guard.mjs:2548` (раздел 6, `add` в разборе refspec-ов push) | убрано `\|\| r === "@"`: `git push origin @` на ветке main уходит в main мимо `land` | этот push на ветке main → deny, правило `push-main` | Ticket 02 |
| H6 | `harness/lib/privacy.cjs:111` (`standInName`, с `:110`) | regex теряет `^`: любое имя домашней папки с точкой (путь `/Users/` + имя вида `jane.roe`, или `C:\Users\` + такое имя) читается как stand-in, и имя человека уходит в PR | `findings` на пути с таким выдуманным именем → `home-path` | Ticket 03 |
| H7 | `harness/lib/privacy.cjs:99` | `gh[pousr]_` → `gh[pous]_`: test есть только для `ghp_`; правила для `gho_`, `ghu_`, `ghs_`, `ghr_` можно потерять незаметно | по одному fixture на каждый префикс → `token` | Ticket 03 |

## Выжившие — MED

| № | Адрес | Mutant и что теряет человек | Test, который его убивает | Куда |
|---|---|---|---|---|
| M1 | `src/renderer/canvas/epic-layout.ts:198` (`deps`) | убрано `&& !own.has(blocker)`. Ticket цикла, у которого ещё есть blocker с неразобранной строкой «Blocked by», получает в графе ребро на Ticket, которого в графе нет; `ownProblem` (`src/shared/workflow/waves.ts:143`) называет это `missing-blocker`, а не `cycle`, и Ticket встаёт в Level 1 вместо «Needs attention: blocking cycle» | `epicColumns`: 1 (blocked by 2, 3), 2 (blocked by 1), 3 (`blockedParsed: false`) → у 1 attention `cycle` | Ticket 12 |
| M2 | `src/renderer/canvas/epic-layout.ts:486` (`frameColumnX`, с `:484`) | `-FRAME_GAP < node.y + node.h` → `0 < node.y + node.h`: Node, который кончается чуть выше y = 0, стоит вплотную к первой рамке Epic-а (`FRAME_GAP` = 48, `:32`) | `frameColumnX(300, 500, [{ x: 0, y: -30, w: 100, h: 25 }]) > 0` | Ticket 12 |
| M3 | `src/shared/autopilot/epic-queue.ts:74` (`behindOwnerOnly`, с `:72`) | убрано `if (!ticket.blockedParsed) return false`: Ticket с неразобранной строкой «Blocked by» позади Ticket-а владельца считается ждущим владельца, и очередь Autopilot переходит к следующему Epic-у вместо остановки | `epicOutcome('no-ready-wave', [1 blocked, Waits: owner; 2 open, blockedParsed: false, blockedNums: [1]])` → `{ kind: 'stop' }` | Ticket 13 |
| M4 | `src/renderer/canvas/badges/review-threads.ts:61` (`reviewsByTicket`, с `:40`) | `reviews.changesRequested \|\| pull.changesRequested` → `pull.changesRequested`: у Ticket-а два PR, changes requested на первом пропадает с badge и с Pipeline board | `reviewsByTicket`, два PR одного Ticket-а, первый `CHANGES_REQUESTED` → `changesRequested: true` | Ticket 14 |
| M5 | `src/main/link/service.ts:1076` (`onHello`, с `:1075`) | `hello.id !== machineId` → `false`: связанная Machine, которая в `hello` называет чужой id, не отключается | `hello` с чужим id → соединение закрыто с причиной `wrong machine` (`:1078`) | Ticket 08 |
| M6 | `src/main/claude-home/registry.ts:1274` (`each`, с `:1264`) | account не снимается, когда запись папки становится `account: null`: Sessions этой папки продолжают показывать старый account | `homes()` сначала `{ X, 'a1' }`, потом `{ X, null }` → у Sessions нет `account` | Ticket 09 |
| M7 | `src/main/claude-home/registry.ts:1334` (`live`, с `:1333`) | `live()` без `withAccount` (`:1281`): живые Sessions второго account-а выглядят как Sessions первого | две папки, живая Session во второй → у неё есть `account` | Ticket 09 |
| M8 | `src/main/agent/session.ts:1369` (событие `result`, с `:1366`) | `(this.interrupted && event.isError)` → `this.interrupted`: turn, который после Stop всё же закончился нормально, помечен прерванным | `interrupt()`, потом `result` с `isError: false` → `interrupted: false` | Ticket 10 |
| M9 | `src/main/agent/orchestrator.ts:959` (`relaunch`, с `:952`) | убрано `!launch.unattended`: сообщения человека, которые Start now отложил (`takeNow`, `:543`; `keep`, `:572`), попадают в очередь Session Autopilot-а | Start now с непустой очередью → `queued()` Session без человека пуст | Ticket 07 |
| M10 | `src/main/workflow/stages.ts:234` | `pull?.state === 'OPEN' ? pull : null` → `pull`: Ticket в работе показывает headSha и marks влитого или закрытого PR | Ticket в работе, PR `MERGED`, у ветки новый head → headSha ветки, marks `[]` | Ticket 11 |
| M11 | `src/main/workflow/stages.ts:95` (`inWork`) | `inWork` без `'blocked'`: Ticket, который ждёт владельца, теряет PR, checks и headSha | blocked Ticket с `OPEN` PR → `pr` и marks есть | Ticket 11 |
| M12 | `harness/hooks/guard.mjs:2262` (флаги `gh pr merge`) | `long[2] !== "false"` → `=== "true"`: `gh pr merge 1 --admin=1` и `--auto=t` не считаются флагами merge | `gh pr merge 1 --admin=1` → deny, правило `merge-flag` | Ticket 02 |
| M13 | `harness/hooks/guard.mjs:1243` (тексты `gh pr …`, раздел 3) | из списка убран `-b`: тело `gh pr create/comment -b "…"` не проверяется на следы workflow в проекте Silent mode, и имя Epic-а уходит в PR | проект Silent mode, `gh pr comment 5 -b "<epic>/03"` → deny | Ticket 06 |
| M14 | `harness/lib/privacy.cjs:214` (`mask`, с `:212`) | `> 3` → `>= 3`: маска значения из 3 символов показывает 2 из 3 | `mask("abc") === "a…(3)"` | Ticket 03 |
| M15 | `harness/lib/privacy.cjs:95` (правило `tailscale-ip`) | `6[4-9]` → `6[5-9]`: адреса Tailscale 100.64.x.x пропускаются; границы диапазона test-ами не проверены | первый (100.64.x.x) и последний (100.127.x.x) адреса диапазона → `tailscale-ip` | Ticket 03 |

H2: по чтению `write` — единственное место, которое не пускает строки после `run-suspended` в journal; события Session
(закрытие, конец turn-а) зовут `write` и после `suspendEnd`. Какое событие пишет строку первым, решает test.

## Выжившие — LOW (только таблица)

Правило владельца: находки LOW Ticket-ами не становятся.

| Адрес | Что выживший mutant меняет (по отчёту прогона) |
|---|---|
| `src/main/link/service.ts:1031` | гонка в `onFrame` (проверка, что Machine соединения ещё связана) |
| `src/shared/autopilot/journal.ts:603` | `<=` → `<` в проверке `attempt` против `of` |
| `src/main/notify.ts:426` | ветка `'agent'` в условии `waits` |
| `harness/bin/ticket:234` | `MARK_KIND` без `^` |
| `src/renderer/project-panel/needs-you.ts:66` | пустой Question |
| `src/renderer/canvas/ticket-card.ts:447` | done Ticket с «waiting on NN» |
| `src/renderer/canvas/badges/review-threads.ts:61` | порядок `short` у двух PR одного Ticket-а |

## Эквивалентные

| Файл | Что известно |
|---|---|
| `src/main/agent/session.ts` | один mutant; отчёт прогона 3 не называет строку |
| `src/renderer/canvas/epic-layout.ts` | один mutant; отчёт прогона 5 не называет строку |

## Заметки прогона

- `src/main/link/service.ts:1147` (проверка token-а и сертификата при upgrade) ловит только
  `test/contract/link-server.test.ts`, а он `service.ts` не импортирует.
- `test/contract/workflow-reader.test.ts:1573` один раз упал на прогоне без mutant-а (flaky test watcher-а: fseventsd).
- `harness/lib/privacy.cjs:198` (поиск слова из deny list без флага `i`) ловит только
  `test/contract/eval-pilot.test.ts:655`.
- test-ы `harness/bin/ticket` в `harness/bin/tests/multi-repo.test.sh` и `harness/bin/tests/ticket-header.test.sh`
  повторяют друг друга.
- Раздел 1 `harness/hooks/guard.mjs` (уничтожение незакоммиченной работы) не имеет своего test-файла; его проверяют
  отдельные строки в `harness/hooks/tests/guard-silent.test.sh:323-325`, `guard-areas.test.sh:349`,
  `guard-marks.test.sh:126`. Ticket 01 дописывает test-ы рядом с `guard-silent.test.sh:323`.

## Дубликаты

Открытые Ticket-ы (`Status: open`, `claimed`, `blocked` в `.scratch/*/issues/`) на main искали по путям выживших
mutant-ов и их test-файлов.

| Находка | Вердикт | Где |
|---|---|---|
| H1 … H7, M1 … M15 | new | открытых Ticket-ов, которые меняют эти строки или test-ы, нет. Пути упоминают только Ticket-ы приёмки владельцем (`worfy-project-panel/13`, `worfy-code-stories/17`) и разбор flaky test-а `worfy-polish/47`; они ссылаются на эти файлы, но их не меняют |

## Волны

| Ticket | Файлы (Где в коде) | Migration | Волна |
|---|---|---|---|
| 01 | `harness/hooks/guard.mjs`, `harness/hooks/tests/guard-silent.test.sh` | no | 1 |
| 02 | `harness/hooks/guard.mjs`, `harness/hooks/tests/guard-merge.test.sh` | no | 2 |
| 03 | `harness/lib/privacy.cjs`, `test/unit/privacy-host.test.ts` | no | 1 |
| 04 | `src/main/agent/orchestrator.ts`, `test/contract/orchestrator.test.ts` | no | 1 |
| 05 | `src/main/autopilot/run.ts`, `test/contract/autopilot-faults-restart.test.ts` | no | 1 |
| 06 | `harness/hooks/guard.mjs`, `harness/hooks/tests/guard-silent.test.sh` | no | 3 |
| 07 | `src/main/agent/orchestrator.ts`, `src/main/autopilot/run.ts`, `test/contract/autopilot-background.test.ts` | no | 2 |
| 08 | `src/main/link/service.ts`, `test/contract/link-connections.test.ts` | no | 1 |
| 09 | `src/main/claude-home/registry.ts`, `test/contract/vendor-account-homes.test.ts` | no | 1 |
| 10 | `src/main/agent/session.ts`, `test/contract/agent-session.test.ts`, `test/fixtures/agent-scripts/` | no | 1 |
| 11 | `src/main/workflow/stages.ts`, `test/contract/workflow-stages.test.ts` | no | 1 |
| 12 | `src/renderer/canvas/epic-layout.ts`, `src/shared/workflow/waves.ts`, `test/unit/epic-layout.test.ts` | no | 1 |
| 13 | `src/shared/autopilot/epic-queue.ts`, `test/unit/epic-queue.test.ts` | no | 1 |
| 14 | `src/renderer/canvas/badges/review-threads.ts`, `test/unit/review-threads-badge.test.tsx` | no | 1 |

Общие пути: `harness/hooks/guard.mjs` у Ticket-ов 01, 02 и 06 (и `guard-silent.test.sh` у 01 и 06) — Волны 1, 2 и 3;
`src/main/agent/orchestrator.ts` у 04 и 07, `src/main/autopilot/run.ts` у 05 и 07 — 07 во Волне 2. `Blocked by` нет
ни у одного Ticket-а, миграций в проекте нет.

Ticket-ы 01, 02, 03 и 06 проверяют скрипты Harness (`guard.mjs`, `privacy.cjs`): для них, кроме `ci-ok`, должен быть зелёным CI job Windows
harness-scripts.
