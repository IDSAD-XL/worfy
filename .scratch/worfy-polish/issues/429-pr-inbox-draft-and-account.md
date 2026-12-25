# 429 — PR inbox: правка ответа сохраняется, когда PR ушёл, а сбой Profile не переключает аккаунт

Type: task
Status: claimed 2026-12-25T04:13Z
Branch: worfy-polish/429
Blocked by: —
Source: scan inbox, 2026-12-25; пункты 1–3 показаны красными test-ами на ee1f15a52

Кто: агент. Глубина review — `medium`.

## Что происходит и что делаем

1. Человек правит ответ в «Draft replies», PR в это время слит или закрыт, и панель показывает другой PR. Правка пропала: `DraftThread.tsx:422` сохраняет только по `onBlur`, при unmount его нет, а `PrInboxView.tsx:814` создаёт панель заново для каждого PR. Несохранённый текст сохраняется и при unmount. Возьми способ Review mode (ticket 327), не второй свой.
2. `github.account` задан, а `bin/profile` один раз не ответил: `src/main/ipc/pr-inbox.ts:97` отдаёт null, и `src/main/github/inbox.ts:873` читает inbox аккаунтом, под которым вошёл gh. Человек видит чужой или пустой список без ошибки, а потом старые запросы приходят как новые. Profile, который не прочитался (timeout, сбой script-а), — неудачное чтение: прежние строки остаются, причина показана. Пустое поле и Project без Profile работают как сейчас. Решение Orchestrator-а: ticket 351 оставлял чтение как есть, не разбирая этот случай; комментарий у `readGithubAccount` поправь.
3. Удалённый Project остаётся в `seen` (`src/main/notify.ts:773`, `:808`) и глушит уведомление о повторном запросе review в другом Project-е того же репозитория. Убирать id, которых нет в списке.
4. После Send ответов inbox не перечитывается, и «Answer N open threads» стоит до 5 минут (прочитано, test-а нет). Проверь test-ом и перечитай PR сразу, без лишних запросов к GitHub.

Test не даёт gh и git дойти до github.com.

## Готово, когда

- [ ] Test-ы на каждый пункт, красные без исправления; для 2 также: timeout дважды подряд, Profile без поля, Project без Profile, смена аккаунта человеком.
- [ ] Прежние test-ы PR inbox, уведомлений и ответов зелёные, mutant-ы красные. `docs/features` о PR inbox говорит то же, что код.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/renderer/pr-inbox/DraftThread.tsx`, `PrInboxView.tsx`, `src/main/ipc/pr-inbox.ts`, `src/main/github/inbox.ts`, `src/main/notify.ts`
- test-ы scan-а: `scans/inbox/`
