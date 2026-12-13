# 03 — Сообщение, отправленное в конце хода Codex, начинает новый ход

Type: task
Status: done 2026-12-13T08:51Z
PR: #3027
Branch: mutation-2026-12-13-r10/03
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — HIGH», находка S12-H2

Кто: агент. Глубина review — `medium`.

## Что происходит

На коммите `2f3568507` Session Codex (`src/main/vendors/codex/session.ts`) доставляет сообщение человека так
(`deliver`, `:532`): если ход идёт, сообщение вливается в него запросом `turn/steer`; если `steer` вернул false —
стартует новый ход (`:540`–`:541`).

`steer` (`:599`) возвращает false, когда Codex отказал `turn/steer`, потому что ход уже кончился: пока ответ шёл,
`turn/completed` этого хода дошёл до Session, и `turnEnded` (`:698`) очистил `activeTurn`. Проверка —
`if (this.activeTurn !== turn) return false` (`:605`). Отказ во время идущего хода — другое: notice
«Codex did not take the message into the running turn: …» (`:606`).

Выживший mutant S12-H2: `return false` на `:605` → `return true`. Test-ы `test/contract/codex-session.test.ts`
проверяют steer, принятый Codex (`:376`, `:388`), и отказ во время идущего хода (`:420`); отказа после конца хода
нет ни в одном. С mutant-ом сообщение, отправленное ровно в момент, когда ход заканчивается, пропадает молча: нового
хода нет, notice и ошибки нет, Session стоит idle, человек ждёт ответа на сообщение, которого агент не получил.

## Что делаем

Добавить test в `test/contract/codex-session.test.ts`, блок «a Codex Session: start and turns» (`:328`; `fake`, `:208`),
на fake app-server (`test/fixtures/codex-app-server/fake-app-server.mjs`, script-ы в `test/fixtures/codex-scripts/`;
образец — `steer.jsonl`).

Сценарий: ход turn_1 идёт; человек шлёт «Mind the tests»; Session шлёт `turn/steer` с `expectedTurnId: 'turn_1'`;
`turn/completed` хода turn_1 доходит до Session раньше, чем отказ `turn/steer` (JSON-RPC error). Ожидание: ровно
один запрос `turn/start` после turn_1, его `input` — текст «Mind the tests»; notice «Codex did not take the message
into the running turn» нет. С mutant-ом запроса `turn/start` нет.

Порядок «`turn/completed` раньше отказа» должен быть детерминированным, без гонки со временем. Если нынешних шагов
fake-а для этого не хватает, допустимо добавить в `fake-app-server.mjs` новый вид шага (например, ответ на
`expect`-шаг, который уходит после следующих `notify`-шагов) и описать его в заголовочном комментарии файла. Это
вспомогательный код test-ов, а не существующий test; новый script проходит JSON Schema закреплённой версии Codex
(`test/contract/codex-fake.test.ts`). Если так сделано — сказать в «Итог».

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Новый test в `test/contract/codex-session.test.ts`: с mutant-ом «`if (this.activeTurn !== turn) return false`
      → `if (this.activeTurn !== turn) return true`» (`src/main/vendors/codex/session.ts:605`) красный, без mutant-а —
      зелёный. Исполнитель ставит mutant в своём worktree, запускает test
      (`node scripts/vitest-electron.mjs test/contract/codex-session.test.ts`), снимает mutant
      (`git checkout -- src/main/vendors/codex/session.ts`) и записывает оба exit code как evidence.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/codex-session.test.ts` with mutant S12-H2 (session.ts:605 return true) exit 1 (new test red, 46 others green); without the mutant exit 0 (47 passed) · mac - · d7f51d465f72b22020af75c60a86f95e24614181
- [ ] Test без mutant-а зелёный пять запусков подряд (порядок сообщений не зависит от времени); exit code каждого
      записан.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/codex-session.test.ts -t "has just ended"` five runs in a row: exit 0, 0, 0, 0, 0 · mac - · d7f51d465f72b22020af75c60a86f95e24614181
- [ ] Ни один существующий test не изменён; остальные test-ы файла и `test/contract/codex-fake.test.ts` зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/codex-session.test.ts` exit 0 (47 passed); `node scripts/vitest-electron.mjs test/contract/codex-fake.test.ts` exit 0; codex-compat exit 0 · mac - · d7f51d465f72b22020af75c60a86f95e24614181
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: test-run pass · `pnpm lint` exit 0; `pnpm typecheck` exit 0 · mac - · d7f51d465f72b22020af75c60a86f95e24614181

## Тесты

- `test/contract/codex-session.test.ts` — критерии 1 и 2 (extend: блок «a Codex Session: start and turns», `:328`; образцы — test-ы steer `:376` и отказа `:420`)

## Где в коде

- `src/main/vendors/codex/session.ts` — `deliver` (`:532`, новый ход на `:540`–`:541`), `steer` (`:599`, возврат на `:605`), `turnEnded` (`:698`).
- `test/contract/codex-session.test.ts` — `fake` (`:208`), test-ы steer (`:376`, `:420`).
- `test/fixtures/codex-scripts/steer.jsonl` — образец script-а хода со steer.
- `test/fixtures/codex-app-server/fake-app-server.mjs` — шаги script-а (заголовочный комментарий).

## Итог

- Только test-ы: код верен, новый test без mutant-а зелёный; `src/main/vendors/codex/session.ts` не тронут.
- Fake app-server получил новый вид шага: `notify`-шаг с ключом `"after":"<request>"`
  (`test/fixtures/codex-app-server/fake-app-server.mjs:12`, `:179`, `:428`) уходит, только когда worfy уже прислал
  запрос `<request>`; сам запрос остаётся без ответа до следующего `expect`-шага. Прежние шаги ведут себя как раньше:
  без `after` ветка не выполняется. Вариант из Ticket-а (отложенный ответ `expect`-шага с `error`) отвергнут:
  `test/contract/codex-compat.test.ts` требует, чтобы каждая форма сообщения fake-а была в записях настоящего Codex,
  а отказа `turn/steer` в записях нет — пришлось бы править список исключений существующего test-а. С `after` отказ
  даёт сам fake (ошибка «waits for turn/start»), как в прежнем test-е отказа во время хода.
- Script `test/fixtures/codex-scripts/steer-after-turn-end.jsonl`: `item/completed` хода turn_1 ждёт `turn/steer`,
  затем уходит `turn/completed`, и только на шаге `expect turn/start` fake отказывает `turn/steer`. Порядок не зависит
  от времени.
- Test `test/contract/codex-session.test.ts:433`: после «Mind the tests» — один `turn/steer` с
  `expectedTurnId: 'turn_1'`, второй `turn/start` с «Mind the tests», результат второго хода, notice «Codex did not take
  the message into the running turn» нет. С mutant-ом S12-H2 (`session.ts:605` `return true`) — exit 1, без него —
  exit 0; пять запусков подряд — exit 0.
- Ещё два mutant-а красные на этом test-е: `turnEnded` не очищает `activeTurn` (`session.ts:700`) — exit 1; fake
  пропускает ожидание `after` — exit 1.
- Существующие test-ы не менялись; все test-ы, которые запускают fake (19 contract, 4 unit), — exit 0.
