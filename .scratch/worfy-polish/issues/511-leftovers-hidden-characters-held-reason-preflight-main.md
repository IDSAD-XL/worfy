# 511 — Остатки review 509: скрытые знаки в уведомлениях, причина удержания на экране, порядок main в preflight

Type: task
Status: claimed 2026-12-27T20:11Z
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
- [ ] Прежние test-ы тронутых модулей и shell test-ы `preflight*`, `profile-set*`, `project-connect*` зелёные; страницы `docs/features/` говорят то же, что код.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/main/vendors/codex/approvals.ts`, `src/main/vendors/codex/items.ts`, `src/main/agent/permissions.ts`, `src/main/notify.ts`, `src/main/autopilot/run.ts`, `src/shared/autopilot/cycle.ts`, `src/shared/autopilot/checkpoint.ts`, `src/main/workflow/watch.ts`, `harness/bin/preflight`, `harness/bin/profile-set`
