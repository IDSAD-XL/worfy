# 295 — Карточка разрешения: ввод в работающую команду Codex назван своими словами

Type: task
Status: claimed 2026-12-22T17:10Z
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
- [ ] Test: тот же смысл виден в Ask-е, в уведомлении и на Linked machine, где `title` не показан.
- [ ] Test: запрос сети без команды называет host и протокол в status block-е и в уведомлении; для Linked machine host замаскирован.
- [ ] Test: host со скрытым символом в Ask-е, status block-е и уведомлении показан как на карточке.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/main/vendors/codex/approvals.ts`
- `src/main/agent/app-orchestrators.ts` — `requestText`
- `src/main/notify.ts`
- `src/shared/asks/asks.ts`
