# 508 — Остатки batch-ей 51 и 52: удержанные Ticket-ы Autopilot-а, слова отката переноса, форма Profile после отказа

Type: task
Status: claimed 2026-12-27T09:15Z
Branch: worfy-polish/508
Blocked by: None — can start immediately
Source: review-ы 493, 503 и 505, 2026-12-26 и 2026-12-27; номера строк — main `225fe6286`

Кто: агент. Глубина review — `medium`.

## Что происходит и что делаем

1. **Background-задача, начатая во время ожидания** (`src/main/autopilot/run.ts`, около `:3043` и `:3694`; показано probe-ом). Живые задачи Session-а смотрят один раз, в начале Run-а. Run ждёт Start window, человек в это время запускает Subagent на Ticket этого Run-а, и Wave всё равно отправляет Ticket. Удерживать Ticket и в этом случае, по состоянию на момент отправки Wave.
2. **Удержанный Ticket и Unknown side effects** (около `:3009`). Continued Run не передаёт удержанные Ticket-ы в `heldTickets`, и внешний вызов без результата у такого Ticket-а остаётся без отметки.
3. **Test-ы без исправления кода, если он верен:** Wave, взявшая Ticket, кончает удержание в журнале (`checkpoint.ts`, mutant, который складывает жизни); удержанный Ticket рядом с Ticket-ом из «Checked, include»; `sayHeld` говорит только тогда, когда Run действительно останавливается.
4. **Падение между `run-stopping` и `run-stopped` при красном main** (около `:2445`, прочитано в коде). Ticket остаётся claimed, и никто его не называет. Ожидающие Ticket-ы Wave-продолжения писать уже в `run-stopping`. Сначала красный test.
5. **Слова отката переноса** (`harness/lib/workflow-move.cjs`). «delete it first» → удалить обычным `rm`: после `git rm -f` напечатанная команда commit-а падает. «its files are back in X», когда ничего не пропадало, → что на стороне X ничего не пропало.
6. **Форма Profile после отказа переноса** (`src/renderer/projects/EditProfile.tsx`). Пока Profile читается заново, поля открыты, и набранное в эту долю секунды теряется: держать поля закрытыми до конца чтения. Неудачное повторное чтение не заменяет форму, которая была, а показывает причину над ней.

## Готово, когда

- [ ] Test на каждый подтверждённый пункт, красный без исправления; неподтверждённый пункт записан в «Итог» с причиной.
- [ ] Прежние test-ы тронутых модулей и shell test-ы `profile-set*` зелёные; страницы `docs/features/` говорят то же, что код.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/main/autopilot/run.ts`, `src/main/autopilot/checkpoint.ts`, `src/main/autopilot/held-tickets.ts`, `harness/lib/workflow-move.cjs`, `src/renderer/projects/EditProfile.tsx`
