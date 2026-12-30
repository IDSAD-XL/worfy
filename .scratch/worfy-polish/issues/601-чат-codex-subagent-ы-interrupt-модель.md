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
  - evidence: test-run pass · `vitest test/contract/codex-session.test.ts` exit 0: two lanes while the turn runs, the same two after a restart · mac - · 95a552dde51dc7a201361a2ac838e5dfeaa15145
- [ ] Autopilot и Update ждут идущего Subagent-а Codex и не ждут того, чей процесс умер.
  - evidence: test-run pass · `vitest test/contract/codex-orchestrator.test.ts test/contract/codex-session.test.ts` exit 0: the wait for a Subagent, its end, the death of the process · mac - · 95a552dde51dc7a201361a2ac838e5dfeaa15145
- [ ] На каждый верный пункт — test, красный без правки, и mutant в «Итог».
  - evidence: test-run pass · new cases red on the old code: 26 unit, 7 contract, 3 renderer; 17 mutants red · mac - · 95a552dde51dc7a201361a2ac838e5dfeaa15145
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.

## Итог

Все четыре пункта верны и исправлены. Настоящий Codex не спрошен: новые скрипты fake app-server (`subagents-turn`, `subagents-no-end`, `compact-interrupt`, `autopilot-subagent`, `thread-read-killed`) написаны по типам протокола в `src/main/vendors/codex/protocol` и по записи `subagent.jsonl`.

1. **Subagent-ы идущего хода.** Codex-driver даёт начало и конец каждого Subagent-а, которого запустила сама Session. Правила — в новом файле `src/main/vendors/codex/subagent-events.ts`.
   - Sequence показывает дорожку, transcript — строку Subagent-а, пока ход идёт. После перезапуска дорожки те же, без дублей.
   - Пока идёт ход Session, ждут сам ход. В его конце Subagent, чей собственный ход ещё идёт, становится background task-ом: его ждут Autopilot, «Restart when idle», Close и Restart. Остальные кончаются вместе с ходом.
   - Конец даёт его собственный ход или thread, прерванный ход Session, смерть процесса. Последний предел — 90 минут без единого признака жизни, дольше часа Autopilot-а, чтобы его правило сработало первым. Открытый запрос разрешения этот счёт останавливает.
   - Вопрос перед Interrupt считает и Subagent-ов идущего хода, и тех, кто остался от прошлого, каждого один раз.
2. **Убитая команда.** Ход мёртв, если thread начал worfy и последнее время в его ходах и item-ах раньше запуска этого worfy. `thread.updatedAt` не годится: его может сдвинуть Resume. Thread терминала читается как раньше: там долгая команда может идти.
3. **Interrupt после `/compact`.** Запоминается и уходит, как только `turn/started` назвал ход. Следующий ход он не трогает. Отказ Codex виден в чате.
4. **Сменённая модель.** Модель хранится на ход: её называют tooltip пикера модели и расход этого хода, у Subagent-а тоже. Следующий ход снова на выбранной.

Каждый новый test сначала был красным на прежнем коде: 26 в `test/unit`, 7 в `test/contract`, 3 у читателей в renderer. Чтение убитой команды через `thread/read` и ход, который Subagent не закончил до Interrupt, добавлены позже: второй test был красным до правки, первый держит mutant 2c.

Mutants, все красные:

| Пункт | Что сломано |
| ----- | ----------- |
| 1 | прерванный ход никого не кончает; Subagent без своего хода остаётся; background task не назван; конец собственного хода не слышен; незаконченный ход переживает своего Subagent-а; нет предела 90 минут; признак жизни не начинает счёт заново; в истории нет конца открытых Subagent-ов |
| 2 | ход не бывает мёртвым; правило действует и на thread терминала; время запуска не передаётся в чтение |
| 3 | Interrupt не запоминается; старое желание прерывает следующий ход |
| 4 | `init` называет выбранную модель; расход называет выбранную модель; `init` приходит и после конца хода |
| Вопрос перед Interrupt | число согласованных задач не уходит в main |

Что стоит знать:

- Что настоящий Codex делает с Subagent-ами при Interrupt, неизвестно. worfy считает их остановленными, поэтому тот, кто на деле продолжил, больше никого не держит.
- Конец Subagent-а, который работал после хода, Codex в thread не записывает. После перезапуска его дорожка та же, но кончается словом `stopped`, даже если он успел закончить.
- Subagent, которого запустил Subagent, и дети, которых Codex запускает сам, событий не дают, как и в истории.
- Команда Subagent-а, которая молчит дольше 90 минут после конца хода, будет принята за потерянную.
- Thread worfy, который продолжили в терминале или в другом работающем worfy, с молчаливой командой покажется прерванным до следующего item-а.
- После конца последнего background task-а Autopilot ждёт две минуты хода с отчётом и у Codex, хотя такого хода может и не быть. Не менялось.
- qmd: worfy-polish 537 оставил именно этот пробел, ADR-0029 решил, что Autopilot ждёт background task-ов.
- Не запускались: приложение, e2e, Windows, бюджет главного потока, `gate fast` (весь набор test-ов на этом Mac по правилам ночной линии не запускается).
