# 509 — Остатки: main с другим именем, commit подключения Project-а, вопрос Codex на Linked machine, продолжение Autopilot-а

Type: task
Status: open
Blocked by: 508
Source: review-ы 499–503 и 507, 2026-12-26 и 2026-12-27; номера строк — main `820653d03`

Кто: агент. Глубина review — `medium`.

## Что происходит и что делаем

Всё ниже прочитано в коде, поведение не наблюдалось. По каждому пункту сначала красный test; пункт, который не подтвердился, записать в
«Итог» с причиной и код не менять.

1. **Main с другим именем** (`src/main/workflow/main-ref.ts:98`, `src/main/ipc/runs.ts:90`, `src/main/work-track/ticket-status.ts:33`).
   `mainBranchName` снимает только `origin/`: при `worktree.base: upstream/main` worfy не видит локального merge. Без `worktree.base`
   main всегда считается `main`, хотя в репозитории может быть `master`. Work track читает только `origin/main`, а иначе `HEAD`. Имя main
   брать в одном месте: из Profile, иначе из `refs/remotes/<remote>/HEAD`, иначе `main`; имя remote — из списка remote-ов репозитория, чтобы
   ветка `feature/main` не стала `main`.
2. **Commit подключения Project-а** (`harness/bin/project-connect`, `amendProfile`). Lock снят до qmd, поэтому `--amend` может попасть в commit,
   который за это время сделало подключение другого Project-а. Брать lock на время amend и дополнять commit только тогда, когда последний commit
   — свой; иначе отдельный commit.
3. **Вопрос MCP server-а Codex** (`mcpToolAsk`, `src/main/vendors/codex/approvals.ts:340`). Скрытые знаки разворачиваются в видимые до Masking,
   поэтому слово из Own words сразу после такого знака, возможно, уходит на Linked machine открытым. Исправление как в Ticket-е 507: в event
   идёт исходный текст, видимым его делает карточка.
4. **Autopilot после падения** (`src/main/autopilot/run.ts`, `src/shared/autopilot/checkpoint.ts`, после Ticket-а 508). Сделанный Ticket числится
   среди тех, что можно продолжить, если worfy упал сразу после Stop. Удержанный Ticket, который освободился прямо перед отправкой Wave, ждёт
   следующую Wave: взвесить его ещё раз перед отправкой.
   Ещё два остатка review 508. Ticket, отмеченный «Checked, include», проходит мимо удержания, когда статуса для сравнения нет
   (`status: null`, `run.ts:907`, `checkpoint.ts:336`): отметка перешла из прошлого Run-а, а до старта следующего появился новый claim.
   Без статуса Ticket удерживать, пока жива задача прошлого Run-а. Строка `next.checkedIn.add` в `includeInNext` (`run.ts:3037`) не закрыта
   test-ом. Номера строк этого абзаца — head `b3b678d79`.

## Чего здесь нет

- Вопрос Card, который висит до 10 минут после reload окна Linked machine: редкий случай, цена выше пользы.
- Отметка auto-approved у части вызовов MCP в Codex: предел записан в документации.

## Готово, когда

- [ ] Test на каждый подтверждённый пункт, красный без исправления; неподтверждённый пункт записан в «Итог» с причиной.
- [ ] Прежние test-ы тронутых модулей и shell test-ы `project-connect*` зелёные; страницы `docs/features/` говорят то же, что код.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/main/workflow/main-ref.ts`, `src/main/ipc/runs.ts`, `src/main/work-track/ticket-status.ts`, `harness/bin/project-connect`, `src/main/vendors/codex/approvals.ts`, `src/main/autopilot/run.ts`, `src/shared/autopilot/checkpoint.ts`
