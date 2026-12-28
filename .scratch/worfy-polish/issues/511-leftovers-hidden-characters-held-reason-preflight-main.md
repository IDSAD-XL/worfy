# 511 — Остатки review 509: скрытые знаки в уведомлениях, причина удержания на экране, порядок main в preflight

Type: task
Status: done 2026-12-28T03:03Z
PR: #3554
Branch: worfy-polish/511
Blocked by: 509
Source: review 509, 2026-12-27 (PR #3537); номера строк — head `72ab982c3`

Кто: агент. Глубина review — `high` (решает, что берёт Wave).

## Что происходит и что делаем

Всё ниже прочитано в коде, поведение не наблюдалось. По каждому пункту сначала красный test; пункт, который не подтвердился, записать в
«Итог» с причиной и код не менять.

1. **Скрытые знаки разворачиваются до Masking** ещё в трёх местах: `mcpInputNotice` (`src/main/vendors/codex/approvals.ts:309`), путь изменённого
   файла (`src/main/vendors/codex/items.ts:192`), `notStartedText` (`src/main/agent/permissions.ts:130`). Слово из Own words рядом с таким знаком не
   узнаётся и уходит на Linked machine открытым. Как в Ticket-е 509: в event идёт исходный текст, знаки разворачивает тот, кто показывает.
2. **Системное уведомление** (`src/main/notify.ts:415`) показывает имя tool-а MCP server-а как есть: скрытый знак или bidi меняет вид строки.
   Разворачивать после Masking.
3. **Причина удержания на экране** (`src/main/autopilot/run.ts`, `heldField`). Человек нажал «Checked, include», а Wave пошла без этого Ticket-а: фоновая
   задача его Session-а ещё жива. Причина есть только в журнале. Показать её строкой в состоянии Run-а, пока Ticket удержан: какой
   Ticket и чего он ждёт.
4. **Порядок main в `harness/bin/preflight`** (`checkOrigin`, `:481`). Без `origin`, без `worktree.base` и без `main` worfy берёт ветку, на которую указывает HEAD
   единственного remote, а preflight — `master`. Привести к порядку `mainBranch` из `src/main/workflow/main-ref.ts`.
5. **`harness/bin/profile-set`** делает commit в Harness home вне lock-а `project-connect`: между чтением HEAD и `--amend` остаётся промежуток. Брать тот
   же lock на время commit-а; занятый lock — тот же отказ, что у `project-connect`.
6. **Fetch ветки, которую назвал Profile** (`src/main/workflow/watch.ts`, `followFetch` и `FetchTarget.too`, head `9d74f2881`). Два случая: Profile изменили, пока
   worfy открыт, а читаемая ветка осталась той же — новую ветку никто не попросит до перезапуска; первый fetch упал — второй идёт всё равно и задерживает
   notice до 60 с. Сравнивать обе ветки цели; после неудачного первого fetch второй не начинать.
7. **Два выживших mutant-а review 509:** проверка `signal.aborted` между двумя fetch (`watch.ts:554`); `local-green` без локальной main, когда папка стоит не на том
   commit-е, что remote (`src/main/work-track/ticket-status.ts:178`). Нужны test-ы.
8. **Wave берёт чужой Ticket** (`src/shared/autopilot/cycle.ts:561`, probe review 509). Autopilot ждёт с продолжением Ticket-а; за это время Ticket закрыли и заново занял
   кто-то другой. Без Stop следующая Wave всё равно берёт его. Ticket 509 исправил только список после Stop (`stillLeft` в `src/main/autopilot/run.ts`): то же
   правило, вместе с его исключением для непрочитанной ветки, нужно и здесь.
9. **Остатки списка после Stop** (review 509, head `3bc016a40`). `src/main/autopilot/run.ts:942`, `:972`: новый claim, сделанный, пока ветка не читалась, считается старым, и
   следующий Run берёт чужой Ticket; запоминать, что claim сменился. `src/shared/autopilot/checkpoint.ts:262`: приложение упало между двумя соседними строками
   журнала при Stop, и Ticket со статусом `open` пропал из продолжения; не убирать Ticket по `open`. Обратный порядок (ветка не читалась при Stop и
   прочиталась в последних чтениях, затем падение) — тот же test.

## Чего здесь нет

- Слово из Own words рядом с `_` в имени `mcp__<server>__<tool>`: граница слова в Masking общая для всех текстов, её смена — отдельное решение.

## Готово, когда

- [ ] Test на каждый подтверждённый пункт, красный без исправления; неподтверждённый пункт записан в «Итог» с причиной.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs <new tests of 511> --repeats 9` exit 0 · mac - · 5f636f6dcdfe4ac9c3b2584818ca98e807e5f7d5
  - evidence: test-run pass · `node scripts/vitest-electron.mjs <new and changed tests of 511> --repeats 9` exit 0 · mac - · 1dbac2965af63df5f261817e2f8e372a711efd9c
  - evidence: review pass · PR #3548 · - - · 2f1317f52257815083d5d82a1d8772d1e57e8570
- [ ] Прежние test-ы тронутых модулей и shell test-ы `preflight*`, `profile-set*`, `project-connect*` зелёные; страницы `docs/features/` говорят то же, что код.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs <251 test files of the touched modules>` exit 0 · mac - · 5f636f6dcdfe4ac9c3b2584818ca98e807e5f7d5
  - evidence: test-run pass · `bash harness/bin/tests/{preflight,profile-set,profile-set-move,profile-set-move-recover,project-connect}.test.sh` exit 0 · mac - · 5f636f6dcdfe4ac9c3b2584818ca98e807e5f7d5
  - evidence: test-run pass · `node scripts/vitest-electron.mjs <433 test files of the touched modules>` exit 0 · mac - · 1dbac2965af63df5f261817e2f8e372a711efd9c
  - evidence: test-run pass · `bash harness/bin/tests/{preflight,profile-set,profile-set-move,profile-set-move-recover,project-connect}.test.sh` exit 0 · mac - · 1dbac2965af63df5f261817e2f8e372a711efd9c
  - evidence: review pass · PR #3548 · - - · 2f1317f52257815083d5d82a1d8772d1e57e8570
- [ ] CI PR-а зелёный.

## Где в коде

- `src/main/vendors/codex/approvals.ts`, `src/main/vendors/codex/items.ts`, `src/main/agent/permissions.ts`, `src/main/notify.ts`, `src/main/autopilot/run.ts`, `src/shared/autopilot/cycle.ts`, `src/shared/autopilot/checkpoint.ts`, `src/main/workflow/watch.ts`, `harness/bin/preflight`, `harness/bin/profile-set`

## Итог

Подтвердились все пункты, кроме первого случая пункта 6: у него другая причина, см. ниже.

1. **Скрытые знаки до Masking.** Подтверждено в трёх местах. Уведомления MCP server-а и отложенного вызова собирает
   `src/shared/agent/quoting-notices.ts`: в event идёт исходный текст и поле `quotes`, знаки разворачивает `shownNotice` при показе. Путь изменённого файла идёт в event
   как есть, кроме перевода строки: он записан как `\u{A}`, чтобы путь остался одной строкой, и заканчивается знаком, после которого Masking узнаёт
   слово. Поиск по transcript-у ищет в том же тексте, что видит человек.
2. **Системное уведомление.** Подтверждено. После Masking разворачиваются имя tool-а и вся строка входных данных: в ней те же знаки меняли вид так же.
3. **Причина удержания.** В состоянии Run-а поле `held`: Ticket-ы и живые фоновые задачи, которых они ждут. Под кнопкой Autopilot chip
   `Ticket 01 waits for "Run the e2e suite"`, целое предложение — в tooltip. Для Linked machine описание задачи проходит Masking. Названы все живые задачи
   Session-а: Run ждёт конца каждой.
4. **Порядок main в preflight.** Подтверждено. Без `origin`: названная в Profile, иначе `main`, ветка из HEAD единственного remote, `master`.
5. **`profile-set` и lock.** Подтверждено. Lock `project-connect` берётся, если Harness home — git-репозиторий; занятый lock — exit code 6,
   ничего не записано. Он берётся прямо перед записью и держится до конца commit-а; на него и на lock Profile-а один срок, 10 с. Перенос файлов между
   Full и Silent mode берёт его после переноса, а занятый lock возвращает файлы на место. Profile, который изменился до записи, не затирается.
6. **Fetch ветки, которую назвал Profile.**
   - После неудачного первого fetch второй не начинается. Исключение: сервер ответил, что читаемой ветки у него нет. Так бывает, когда ветку по
     умолчанию переименовали и именно новую записали в Profile; без исключения список остался бы на старом commit-е. Ответ узнаётся по
     тексту git, поэтому fetch просит сообщения без перевода (`LC_ALL=C`), и ищется во всём stderr.
   - `followFetch` сравнивает обе ветки. Test ловит случай, где читаемая ветка имени не меняет, а вторая уже пришла.
   - **Не подтвердилось как описано:** новый `worktree.base` не доходит до `followFetch`. Profile читается один раз, при старте watch-а Project-а, и до
     перезапуска не действует ни одно поле, от которого зависит список: ни `worktree.base`, ни `workflow.finish`, ни `tickets.root`. Сравнение веток этого не
     меняет; нужно перечитывать Profile, это отдельный Ticket. Страница `workflow.md` теперь говорит об этом.
7. **Два mutant-а review 509.** На оба есть test: Project закрыт во время первого fetch; `local-green` без локальной main в папке на своей ветке.
8. **Чужой Ticket в Wave** и 9. **остатки после Stop.** Подтверждены оба. Чей Ticket, решает одно правило, `src/shared/autopilot/claims.ts`; его вызывают
   следующая Wave, список после Stop и checkpoint. Ticket принадлежит Run-у по тому claim-у, который был, когда работа Run-а над ним кончилась. Если claim,
   сделанный в работе, могли не прочитать (падение, shutdown, Force stop, непрочитанная ветка), он считается неизвестным, и Ticket остаётся у Run-а: потерять свой Ticket хуже, чем
   взять занятый. Непрочитанную ветку, за которой виден прежний claim, журнал отмечает полем `unread`. При выходе из worfy посреди Wave статусы читаются ещё раз, не дольше 5 с, после остановки Session-а. Таблица
   цепочек статусов (не прочитан, открыт, наш claim, новый claim, blocked, done) для перезапуска, продолжения и Stop — в
   `test/unit/autopilot-claims.test.ts` и `test/contract/autopilot-boundary-wait.test.ts`.

Что стало другим:

- Ticket, который человек вернул через «Checked, include», а потом кто-то занял заново, считается чужим. В 508 он удерживался. Статус на момент нажатия читается и
  пишется в журнал; если workflow не читается, пометка остаётся, и Run говорит почему.
- Чтение в конце хода Wave пишет в журнал claim-ы (`ticket-status`) до `wave-finished`. После падения или перед `side-effects-checked` строка `claimed` может
  повторить прежний claim: она говорит, по какому claim-у Ticket принадлежит Run-у.
- Ticket со статусом `done` не попадает в список, который Stop оставляет следующему Run-у, и после падения тоже.
- Конец ожидания перед Wave заново читает статусы: в журнале строки `ticket-status` встают перед `wave-started` или следующим `budget-stop`.

Что стоит знать:

- Claim, сделанный в те секунды, пока для Wave стартует новый Session, заново не читается.
- Claim, который человек поставил между Force stop или падением посреди Wave и следующим Run-ом, Run примет за свой, как и до этого Ticket-а.
- После Force stop до первой Wave `run-stopped` может назвать чужой Ticket; `resumable` его не содержит, и следующий Run его не берёт.
- Chip в обеих темах снимает `test/e2e/autopilot.spec.ts` (`autopilot-held-1400`, `autopilot-held-900`) на CI. gate fast, e2e и окно Electron здесь не
  запускались.
- 97 mutant-ов первого прохода, 96 красные, и 63 mutant-а после review, все красные. Выжил один: сброс claim-ов при переходе Run-а к следующему Epic-у (`run.claims = new Claims()`). Без сброса номера
  прошлого Epic-а остались бы в памяти, но пути, где это меняет выбор Ticket-а, я не нашёл; строка стоит рядом с такими же сбросами `held` и `checkedIn`.
