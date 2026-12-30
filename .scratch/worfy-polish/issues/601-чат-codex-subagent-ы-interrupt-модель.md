# 601: Чат Codex: Subagent-ы идущего хода, убитая команда, Interrupt после /compact, сменённая модель

Type: task
Status: open
Blocked by: None — can start immediately
Source: остатки worfy-polish 529 и 537, проверены по коду 30 декабря 2026

Кто: агент. Глубина review — `high`. Номера строк — по head-у batch 68 (6a15402ea), места искать по словам.

## Что получает человек

Sequence идущего хода Codex показывает дорожки его Subagent-ов, как у Claude. Команда, которую убил перезапуск, больше не числится идущей. Interrupt сразу после `/compact` останавливает ход. Шапка и расход называют ту модель, которая ответила на самом деле.

## Что строить

1. `src/main/vendors/codex/items.ts:396` (`follow`): Subagent идущего хода не даёт событий начала и конца, поэтому дорожки появляются только в истории. Дать их из уведомлений его thread-а в том же виде, что у Claude. Проверить всех читателей этих событий: список задач, вопрос о фоновой работе при Interrupt и Close, ожидание Autopilot, Update, которое ждёт конца работы. Subagent, чей конец Codex не прислал (процесс умер, ход прерван), не остаётся идущим.
2. `src/main/vendors/codex/history.ts:190`: после перезапуска worfy команда, убитая вместе с процессом, числится идущей до следующего хода. Признак мёртвого хода — `thread.updatedAt`, время старта процесса или другой, который есть в протоколе.
3. `src/main/vendors/codex/session.ts:528` и `:689`: Interrupt между `/compact` и `turn/started` ничего не делает. Запомнить его и отправить, как только ход назван.
4. `src/main/vendors/codex/items.ts:580`: после `model/rerouted` шапка и usage ledger называют запрошенную модель. Хранить модель на каждый ход.

По каждому пункту: сначала красный test. Красным не стал — пункт неверен, в «Итог» — почему, и код не меняется.

План хода Codex в чате сюда не входит: режим плана worfy для Codex не предлагает.

## Где в коде

- `src/main/vendors/codex/items.ts`, `session.ts`, `history.ts`, `subagents.ts`
- `src/shared/sequence/`, `src/main/agent/` (читатели событий Subagent-ов)
- `docs/features/sessions.md` и русская страница

## Готово, когда

- [ ] Contract test на fake app-server: ход с двумя Subagent-ами даёт две дорожки, пока он идёт, и те же две после перезапуска, без дублей.
- [ ] Autopilot и Update ждут идущего Subagent-а Codex и не ждут того, чей процесс умер.
- [ ] На каждый верный пункт — test, красный без правки, и mutant в «Итог».
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
