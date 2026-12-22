# 295 — Карточка разрешения: ввод в работающую команду Codex назван своими словами

Type: task
Status: done 2026-12-22T18:20Z
PR: #3288
Branch: worfy-polish/295
Blocked by: 290
Source: review PR #3272 (worfy-polish/282, 284), сосед вне diff-а, 2026-12-22

Кто: агент. Глубина review — `low`.

## Что происходит

Codex просит разрешение не только на новую команду, но и на ввод в уже работающую (`kind` со значением `writeStdin`).
Карточка в обоих случаях пишет «Codex wants to run a command» (`src/main/vendors/codex/approvals.ts`, ветка
`item/commandExecution/requestApproval`), и `kind` в `input` не попадает. Человек решает о вводе, думая, что решает о
запуске. Auto-approval эти два случая уже различает.

Рядом то же с запросом сети без команды: карточка и Ask называют host и протокол (282, 290), а строка status block-а
(`requestText`) и уведомление пишут только «Codex wants to run a command».

Скрытые символы host-а карточка показывает как `\uXXXX` (`PermissionCard.tsx`), а Ask берёт host как есть
(`src/shared/asks/asks.ts`). Host с U+202E читается в Needs you в другом порядке, чем на карточке. Нужна та же `visible()`.

## Готово, когда

- [ ] Test: запрос с `kind: writeStdin` даёт заголовок о вводе в работающую команду; запрос без `kind` и с `command` — прежний заголовок.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/codex-items.test.ts test/unit/permission-card.test.tsx --repeats 9` exit 0 · mac - · 3cf0cb44fc3afd03c9181bf870c399fa34adae89
- [ ] Test: тот же смысл виден в Ask-е, в уведомлении и на Linked machine, где `title` не показан.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/linked-texts.test.ts test/unit/permission-card.test.tsx --repeats 9` exit 0 · mac - · 3cf0cb44fc3afd03c9181bf870c399fa34adae89
- [ ] Test: запрос сети без команды называет host и протокол в status block-е и в уведомлении; для Linked machine host замаскирован.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/linked-texts.test.ts test/contract/app-orchestrators.test.ts --repeats 9` exit 0 · mac - · 3cf0cb44fc3afd03c9181bf870c399fa34adae89
- [ ] Test: host со скрытым символом в Ask-е, status block-е и уведомлении показан как на карточке.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/linked-texts.test.ts test/contract/app-orchestrators.test.ts test/unit/permission-card.test.tsx --repeats 9` exit 0 · mac - · 3cf0cb44fc3afd03c9181bf870c399fa34adae89
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3284 · - - · 6f641a6302467c37ce480a3a64835fe504ecc08d

## Где в коде

- `src/main/vendors/codex/approvals.ts`
- `src/main/agent/app-orchestrators.ts` — `requestText`
- `src/main/notify.ts`
- `src/shared/asks/asks.ts`

## Итог

- Запрос Codex на ввод в работающую команду назван своими словами. `approvalAsk` ставит заголовок «Codex wants to send
  input to a running command» и кладёт в `input` признак `stdin: true`. Это boolean, а не текст `writeStdin`: на Linked
  machine Masking меняет тексты.
- Слова одни на все места, `src/shared/agent/codex-request.ts`: карточка (строка «Input to a running command», видна и
  когда Codex назвал причину и заголовка на карточке нет), Ask, уведомление, status block.
- Запрос сети без команды в status block-е и в уведомлении назван как на карточке: `Network access to <host> (<protocol>)`.
  Для Linked machine host сначала маскируется, потом скрытые символы пишутся как `\uXXXX`.
- Уведомление о запросе, который Auto-approval отложил, говорит «Parked: Input to a running command in …» или «Parked:
  Network access in …»: ни ввода, ни host-а в нём нет, как не было и команды.
- Запрос сети с командой в Ask-е, уведомлении и status block-е назван командой, как раньше; host и протокол — на карточке.
- Кроме «Где в коде» изменены: `src/shared/agent/codex-request.ts` (новый), `src/main/asks/sources.ts`,
  `src/renderer/session/PermissionCard.tsx`, страницы `docs/features/` (`vendors.md`, `notifications.md`, `sessions.md`).
