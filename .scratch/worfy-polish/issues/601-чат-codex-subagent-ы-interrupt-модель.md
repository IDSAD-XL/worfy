# 601: Чат Codex: Subagent-ы идущего хода, убитая команда, Interrupt после /compact, сменённая модель

Type: task
Status: done 2026-12-30T19:33Z
PR: #3688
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
  - evidence: test-run pass · `vitest test/contract/codex-session.test.ts` with --repeats 9 exit 0 on the rework · mac - · 549448e5c3329796741db8c44ab571be59cc5025
  - evidence: review pass · PR #3680 · - - · 7d806e139e6f2273190005fd9eca0cf2a7c6a9c3
- [ ] Autopilot и Update ждут идущего Subagent-а Codex и не ждут того, чей процесс умер.
  - evidence: test-run pass · `vitest test/contract/codex-orchestrator.test.ts test/contract/codex-session.test.ts` exit 0: the wait for a Subagent, its end, the death of the process · mac - · 95a552dde51dc7a201361a2ac838e5dfeaa15145
  - evidence: test-run pass · `vitest test/contract/codex-orchestrator.test.ts test/contract/codex-session.test.ts` exit 0 on the rework · mac - · 549448e5c3329796741db8c44ab571be59cc5025
  - evidence: review pass · PR #3680 · - - · 7d806e139e6f2273190005fd9eca0cf2a7c6a9c3
- [ ] На каждый верный пункт — test, красный без правки, и mutant в «Итог».
  - evidence: test-run pass · new cases red on the old code: 26 unit, 7 contract, 3 renderer; 17 mutants red · mac - · 95a552dde51dc7a201361a2ac838e5dfeaa15145
  - evidence: test-run pass · after review: 12 new cases red on the first round, 11 more mutants red; 407 test files by name or import exit 0 · mac - · 549448e5c3329796741db8c44ab571be59cc5025
  - evidence: test-run pass · after the second review: the new cases red first, 3 more mutants red; 300 test files by name or import exit 0 · mac - · 285d020aa12185573824b8550efa8233cc3d87b7
  - evidence: review pass · PR #3680 · - - · 7d806e139e6f2273190005fd9eca0cf2a7c6a9c3
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: review pass · PR #3680 · - - · 7d806e139e6f2273190005fd9eca0cf2a7c6a9c3

## Итог

Все четыре пункта верны и исправлены. Настоящий Codex не спрошен: новые скрипты fake app-server (`subagents-turn`, `subagents-no-end`, `compact-interrupt`, `autopilot-subagent`, `thread-read-killed`) написаны по типам протокола в `src/main/vendors/codex/protocol` и по записи `subagent.jsonl`.

1. **Subagent-ы идущего хода.** Codex-driver даёт начало и конец каждого Subagent-а, которого запустила сама Session. Правила — в новом файле `src/main/vendors/codex/subagent-events.ts`.
   - Sequence показывает дорожку, transcript — строку Subagent-а, пока ход идёт. После перезапуска дорожки те же, без дублей.
   - Пока идёт ход Session, ждут сам ход. В его конце Subagent, чей собственный ход ещё идёт, становится background task-ом: его ждут Autopilot, «Restart when idle», Close и Restart. Остальные кончаются вместе с ходом.
   - Конец даёт его собственный ход или thread, прерванный ход Session, смерть процесса. Последний предел — 90 минут без единого признака жизни, дольше часа Autopilot-а, чтобы его правило сработало первым. Открытый запрос разрешения этот счёт останавливает.
   - Вопрос перед Interrupt считает и Subagent-ов идущего хода, и тех, кто остался от прошлого, каждого один раз.
2. **Убитая команда.** Последний ход мёртв, если thread начал worfy и все времена в его ходах и item-ах раньше запуска этого worfy. `thread.updatedAt` не годится: его может сдвинуть Resume. Thread терминала читается как раньше: там долгая команда может идти.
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

### После первого review

Review вернул девять замечаний, исправлены все.

1. **Чат терял ходы, когда Subagent получал второе задание.** Id Subagent-а Codex — его thread, один на все задания, а стык прошлого и живых событий искался по первому его старту. Теперь старт раньше первого живого события места не указывает. Id задач Claude Code указывает место, как раньше.
2. **Прежний конец в строке Subagent-а.** Новый старт стирает `status`, `summary` и `endedAt`. Остальные читатели тех же событий (раздел Agents, статус хода, background task-и, Autopilot, дорожка в Sequence) прежнего конца не держат. Открытый Sequence держал его в своём списке кончившихся Subagent-ов, это исправлено после второго review.
3. **Умерший Subagent снова числился идущим.** Смерть решается по ходам, а не по всему thread-у: открытые Subagent-ы кончаются вместе с последним ходом до запуска worfy, даже если разговор пошёл дальше.
4. **Ожидание отчёта, которого Codex не пришлёт.** Свойство Vendor-а `noReportTurn` в `SessionHandle`. Сообщение человека, который взял run на себя, уходит сразу, scheduled run кончается вместе с последним Subagent-ом.
5. **`stopped` вместо `completed`.** worfy помнит, чем кончился последний ход каждого thread-а Subagent-а, и берёт это слово, если ход Session кончился раньше.
6. **`model/rerouted` во время `/review`.** `init` приходит, какой бы из двух ходов Codex ни назвал.
7. **Вопрос перед Interrupt.** Обещание, что Interrupt остановит всех, даёт только Vendor, про которого это известно, — Claude Code. Пустое дерево Subagent-ов его больше не даёт.
8. **Открытый запрос останавливает счёт 90 минут.** Добавлен test.
9. **Пробел в названии test-а** возвращён.

12 новых test-ов были красными на коде первого круга: 10 в `test/unit`, 2 в `test/contract`. Test к пункту 8 сразу был зелёным, его держит mutant.

Mutants второго круга, все 11 красные:

| Замечание | Что сломано |
| --------- | ----------- |
| 1 | время старта Subagent-а не смотрится; время смотрится и у id Claude Code |
| 2 | прежний конец не стирается |
| 3 | открытые Subagent-ы кончаются, только когда мёртв весь thread |
| 4 | Session ждёт отчёта Codex; scheduled run ждёт отчёта Codex |
| 5 | конец прежнего хода не помнится; `idle` не считается концом хода |
| 6 | годится только ход, который назвал `turn/started` |
| 7 | обещание даёт пустое дерево |
| 8 | счёт идёт и при открытом запросе |

### После второго review

Второй review ничего крупного не нашёл, четыре мелких замечания исправлены.

1. **Второе задание при открытом Sequence.** Новый старт убирает Subagent-а из списка кончившихся (`useHeldEnded` в `store.ts`). Поэтому его status line видна, а шаги не пропадают, когда Sequence закрывают.
2. **Запас в секунду на стыке прошлого и живых событий** теперь держит test.
3. **Vendor, которого окно не знает.** О Session из Project-а, который в этом окне не открывали, вопрос перед Interrupt пишет «may stop».
4. **`model/rerouted` для давно кончившегося хода** не даёт `init`, и Session не остаётся занятой. Идущий ход хранится отдельно: `startedTurns` нужен и после конца хода, по нему считается расход, о котором Codex сообщил позже.

Три новых test-а и новые проверки в test-е о `/review` были красными до правки: по одному test-у на пункты 1 и 3, остальное на пункт 4. Test к пункту 2 держит mutant без запаса в секунду. Ещё два mutant-а красные: конец любого хода снимает идущий; кончившийся ход убирается из `startedTurns`.

### Что стоит знать

- Что настоящий Codex делает с Subagent-ами при Interrupt, неизвестно. worfy считает их остановленными, поэтому тот, кто на деле продолжил, больше никого не держит.
- Конец Subagent-а, который работал после хода, Codex в thread не записывает. После перезапуска его дорожка та же, но кончается словом `stopped`, даже если он успел закончить.
- Subagent, которого запустил Subagent, и дети, которых Codex запускает сам, событий не дают, как и в истории.
- Команда Subagent-а, которая молчит дольше 90 минут после конца хода, будет принята за потерянную.
- Thread worfy, который продолжили в терминале или в другом работающем worfy, с молчаливой командой покажется прерванным до следующего item-а.
- Если Session закрыли и открыли снова, не перезапуская worfy, Subagent без записанного конца стоит в истории идущим до перезапуска worfy.
- После конца последнего background task-а Autopilot ждёт две минуты хода с отчётом и у Codex, хотя Codex такого хода не начинает. Не менялось.
- Дерево Subagent-ов Codex в разделе Agents после перезапуска показывает кончившихся идущими (`src/main/vendors/codex/subagents.ts`). Это старше этого ticket-а, для него будет свой.
- qmd: worfy-polish 537 оставил именно этот пробел, ADR-0029 решил, что Autopilot ждёт background task-ов.
- Не запускались: приложение, e2e, Windows, бюджет главного потока, `gate fast` (весь набор test-ов на этом Mac по правилам ночной линии не запускается).
