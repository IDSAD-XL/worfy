# 09: Маленький сервер для push

Type: task
Status: open
Blocked by: None — can start immediately
Source: [spec.md](../spec.md), «Push»; вопрос 1 («да», владелец 2026-12-30)

Кто: агент; выкладывает и проверяет с Apple Orchestrator. Глубина review — `high` (открыт в сеть).

## Что получает человек

Ничего сам по себе: через него пойдут уведомления Ticket-а 10.

## Что строить

Папка `push-server/`, отдельный Cloudflare Worker, устроен как `insights-server/` (тот же `cloudflare.config.ts`, те же проверки типов и test-ы в CI). Базы нет, ничего не хранит.

1. `POST /v1/push`: device token (64–200 hex), зашифрованный текст (до 3 KB, base64), вид (`alert` обычный или срочный), `collapse` (до 64 байт), подпись отправителя. Сервер добавляет подпись APNs (JWT ES256, живёт до 50 минут в памяти) и отправляет Apple. Открытым текстом уходит только строка «worfy: something waits for you».
2. Кто может слать. Общего секрета в открытом коде быть не может. Решение: компьютер владельца держит ключ отправителя (как OWNER_KEY в `insights-server/`), сервер — его hash в секретах Worker-а. Без ключа 401 до разбора тела.
3. Ответы Apple приводятся к коротким: `sent`, `gone` (410, `BadDeviceToken`: компьютер забывает token), `later` (429, 5xx, с `retry-after`), `refused` (наш ключ или topic неверен). Тексты Apple в ответ не попадают.
4. Log: путь и вид ошибки. Ни token, ни IP, ни размер. `invocationLogs: false`, как в `insights-server/`.
5. Предел: 60 push-ей в минуту на device token, средствами Cloudflare без базы; если без базы нельзя — написать в «Итог» и оставить предел отправителю.
6. Sandbox и production Apple — настройкой, а не кодом. Team ID, Key ID, topic и ключ — секреты Worker-а, в репозитории их нет.
7. README по шагам для человека: что создать, чем проверить, как убрать, что видит сервер и Apple.
8. `scripts/try-apns.mjs` в этой же папке: запрос к `api.sandbox.push.apple.com` без ключа из Worker-а должен вернуть отказ самого APNs (403 `MissingProviderToken`). Так до аккаунта Apple видно, говорит ли `fetch` Worker-а по HTTP/2. Запускает Orchestrator.
9. Папка не выглядит как новый Update (`src/main/update/check.ts`) и стоит в `scripts/ci-scope.mjs`.

Ни одного настоящего запроса, аккаунта и секрета в работе агента: Apple — местная подмена.

## Где в коде

- `push-server/` (новая), образец — `insights-server/`
- `test/contract/insights-server.test.ts` — образец test-а с настоящим Worker-ом
- `docs/adr/` — ADR «Push: что уходит с машины» (0134)

## Готово, когда

- [ ] Contract test с настоящим Worker-ом и подменой Apple: подпись JWT верна и берётся из памяти, все четыре ответа, отказ без ключа, слишком большое тело, чужой путь.
- [ ] Test: в ответах и log-е нет token-а, ключа и текста Apple.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
