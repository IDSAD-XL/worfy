# 504 — Команда, которую никто не разрешал, при выходе и после падения; оборванная команда Codex

Type: task
Status: done 2026-12-26T23:41Z
PR: #3523
Branch: worfy-polish/504
Blocked by: None — can start immediately
Source: чтение кода на `92edfe298`, 2026-12-26; test-ы `scans/asks5/asks5-scan.test.ts` (пункты 1 и 2 красные)

Кто: агент. Глубина review — `medium`.

## Что происходит и что делаем

1. **Оборванная команда Codex читается как законченная.** Session на Codex запускает `git push`, worfy падает посреди команды. После старта `codexTranscript` (`src/main/vendors/codex/history.ts:201`) подаёт каждый item как `item/completed`, и `toolResult` (`items.ts:196`) даёт результат при любом статусе. `cutOffTurnCheck` (`src/main/agent/continuity.ts:1324`) не видит неизвестного вызова: нет chip-а «Interrupted by restart», нет Ask, Session (и scheduled run) идёт дальше сама. `docs/features/sessions.md` обещает обратное и для Codex. Item со статусом `inProgress` не даёт результата. Посмотреть, что после этого показывает чат: вызов оборванного хода не должен вечно выглядеть идущим. Все виды item-ов со статусом (`commandExecution`, `fileChange`, `mcpToolCall`, …) — одним правилом. Что настоящий Codex отдаёт после падения, проверить нельзя: записать в «Итог».
2. **Выход ждёт команду, которая не начиналась.** Карточка разрешения на `git push` открыта, человек нажимает Quit или «Restart now». `OpenCalls` (`src/main/quit-grace.ts:101`) считает вызов идущим, хотя его никто не разрешил: до 60 секунд висит окно «worfy waits for this command of the agents to finish», карточка под ним недоступна. Вызов, чей запрос разрешения открыт (`permission_request`, `permission_resolved`), не ждут. Разрешили — ждут, как прежде. То же для вызовов Subagent-ов и для Codex. Не должно выйти так, что worfy закрывается посреди команды, которая идёт.
3. **После падения та же неразрешённая команда названа «may or may not have run»,** и Session не идёт дальше. Запись Session в `live-sessions.json` хранит `needs_permission`, но не вызов. Записывать `toolUseId` открытых запросов и не считать их неизвестными; прежние файлы без поля читаются. Запись о разрешении должна быть на диске раньше, чем ответ «да» уходит агенту: иначе падение сразу после «да» назовёт начатую команду неначатой. Если это не сделать надёжно, пункт не менять и записать почему: ложный повод проверить remote лучше потерянного.

## Готово, когда

- [x] Test на каждый подтверждённый пункт, красный без исправления; для пункта 3 и test на падение сразу после «да».
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 <12 changed test files>` exit 0 · mac - · 14a71ec9241dd8c94473d8b0397fb847f7826bd9
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 <6 test files changed after the review>` exit 0 · mac - · d9c657b905ffc6ce30823f15eea109b8b8c00126
  - evidence: review pass · PR #3521 · - - · eed33450220e42ee2178fee37349457a04c1bedb
- [x] Прежние test-ы тронутых модулей зелёные; страницы `docs/features/` говорят то же, что код.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs <112 test files of the touched modules>` exit 0 · mac - · 14a71ec9241dd8c94473d8b0397fb847f7826bd9
  - evidence: test-run pass · `node scripts/vitest-electron.mjs <212 test files of the touched modules>` exit 0 · mac - · d9c657b905ffc6ce30823f15eea109b8b8c00126
  - evidence: review pass · PR #3521 · - - · eed33450220e42ee2178fee37349457a04c1bedb
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3521 · - - · eed33450220e42ee2178fee37349457a04c1bedb

## Где в коде

- `src/main/vendors/codex/history.ts`, `src/main/quit-grace.ts`, `src/main/agent/continuity.ts`, `src/main/agent/live-sessions.ts`, `src/shared/agent/live-sessions.ts`

## Итог

Все три пункта подтвердились и исправлены.

1. **Оборванная команда Codex.** Item со статусом `inProgress` больше не читается как законченный. Правило одно для всех видов item-ов, которые worfy показывает вызовом: `commandExecution`, `fileChange`, `mcpToolCall`. В чате такой вызов кончается словами «Cut off before it had a result: it may or may not have run.», вывод до обрыва остаётся перед ними. Для рестарта это вызов без результата: Session не идёт дальше сама и спрашивает. В последнем ходе, который Codex сам ещё считает идущим, вызов показан идущим.
2. **Выход ждёт неначатую команду.** Вызов с открытым запросом разрешения не ждут, в том числе у Subagent-а и у Codex. Любой ответ, и «нет» тоже, возвращает вызов в ожидаемые до его результата. Если Codex спрашивает из середины уже идущей команды (ввод в неё, сеть, команда внутри команды), она остаётся идущей. После конца ожидания «да» ничего не запускает: иначе команда началась бы и сразу оборвалась.
3. **Неразрешённая команда после падения.** `live-sessions.json` хранит `waitingCalls`, id вызовов с открытым запросом. «Да» уходит агенту только после того, как файл на диске этот вызов больше не называет. Если файл держит другая программа или диск полон, запись, а потом и удаление с новой записью повторяются с растущими паузами 10 секунд; Interrupt, Clear, закрытие, отзыв запроса и выход кончают ожидание сразу. Не удалось: вызов не запускается, а ход идёт дальше. Claude читает отказ без прерывания хода и с настоящей причиной, Codex получает `decline`, запрос из park записан как `park-answered` с этой причиной, человек видит notice с командой. Файлы без поля читаются как раньше, то есть с лишним вопросом.

Чего проверить нельзя или что осталось:

- Что настоящий Codex отдаёт в `thread/read` после падения, не проверено. Если он не отдаёт сам item, worfy об оборванной команде не узнает.
- Вызов, которым запущен Subagent (`Agent`, у Codex ожидание агентов), сам уже начался, и выход его ждёт, даже если Subagent стоит на разрешении. Такое ожидание у Codex (`collabAgentToolCall`) в истории по-прежнему идёт событиями Subagent-ов и неизвестным вызовом не считается: иначе ни один Orchestrator на Codex не пошёл бы дальше сам.
- Scheduled run и Ticket-ы, которые держит Autopilot, `waitingCalls` не получают: там вопрос по-прежнему может быть лишним.
- Файл не проталкивается на диск через fsync, как и раньше. Падение worfy это не затрагивает; при отключении питания сразу после «да» мог бы вернуться прежний файл, где вызов ещё ждёт.
- Пока «да» ждёт файл, карточка уже показывает «Allow»; о неудаче говорит notice. Codex слов с отказом не принимает: ему причину не передать.

Review, раунд 1 (REJECTED). Файл, занятый на 0,2 секунды в момент «Allow», превращал «да» в отмену: Claude останавливал ход со словами, что его прервал человек, Codex получал `cancel`, запрос из park кончался как оставшийся без ответа. Теперь ждём до 10 секунд, а окончательная неудача — отдельный исход (`NOT_STARTED`), описанный в пункте 3. Удалённый файл сразу пишется снова, при неудаче попытки продолжаются рядом, а при выходе делается ещё одна: записи других Session не теряются. Удаление идёт в той же очереди, что и записи, поэтому рядом с ним ничего не пишется.

Файлов не было в «Где в коде»: `src/main/agent/waiting-calls.ts` (новый), `src/main/agent/permissions.ts`, `src/main/agent/session.ts`, `src/main/agent/session/registry.ts`, `src/main/agent/session/types.ts`, `src/main/agent/app-registry.ts`, `src/main/agent/auto-approve/park.ts`, `src/main/agent/product-guard.ts`, `src/main/agent/profile-change.ts`, `src/main/vendors/session.ts`, `src/main/vendors/claude/session.ts`, `src/main/vendors/claude/options.ts`, `src/main/vendors/codex/approvals.ts`, `src/main/vendors/codex/session.ts`, `src/shared/agent/events.ts`, `src/shared/agent/continue-plan.ts`, `src/shared/agent/unknown-side-effects.ts`. `continuity.ts` не менялся: он берёт правило из `unknownSideEffects`.
