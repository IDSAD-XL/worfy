# 09: Маленький сервер для push

Type: task
Status: done 2026-12-30T21:57Z
PR: #3700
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
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/push-server.test.ts --repeats 9` exit 0 · mac - · 3fc71f2adee9204a792fdd1b99706115af4b5c7e
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/push-server.test.ts --repeats 9` exit 0 · mac - · e5a0ef71ff4b872bb7e91031d4c0f96afc27a8d4
  - evidence: review pass · PR #3689 · - - · 98bce1f6428a0cc0d966bd4b5a6da9fbcbaa3090
- [ ] Test: в ответах и log-е нет token-а, ключа и текста Apple.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/push-server.test.ts --repeats 9` exit 0 · mac - · 3fc71f2adee9204a792fdd1b99706115af4b5c7e
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/push-server.test.ts --repeats 9` exit 0 · mac - · e5a0ef71ff4b872bb7e91031d4c0f96afc27a8d4
  - evidence: review pass · PR #3689 · - - · 98bce1f6428a0cc0d966bd4b5a6da9fbcbaa3090
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: review pass · PR #3689 · - - · 98bce1f6428a0cc0d966bd4b5a6da9fbcbaa3090

## Итог

Сервер написан: `push-server/`, отдельный Cloudflare Worker без базы. Компьютер присылает зашифрованный текст, сервер подписывает запрос ключом Apple и передаёт его. worfy пока ничего туда не шлёт (Ticket 10).
**Сам сервер ещё не выложен.** Но путь годится: 2026-12-30 Orchestrator запустил `npm run try-apns`, и Apple ответила Worker-у 403 `MissingProviderToken`. Значит, `fetch` Worker-а говорит с ней по HTTP/2. Пробный Worker удалён.

**Что сделать Orchestrator-у:** когда будет ключ Apple — README, «Set it up, once», 16 шагов.

**Как решено**

- **Все четыре исхода приходят с HTTP 200** и `{"result": …}`. Коды 400, 401, 404, 408, 413 и 500 говорят о самом запросе или сервере.
- **`later`** — 429 (60 секунд, а при слишком частых новых подписях 20 минут), 5xx (15 минут, так просит Apple) и нет ответа за 10 секунд (60). Свой предел отвечает так же, через 60. Ещё через 60 — отказы, которые проходят
  сами: `ExpiredProviderToken`, `UnrelatedKeyIdInToken`, `IdleTimeout`. После первого из них подпись в памяти забывается, если её ещё не сменил другой запрос.
- **Тело ждут 10 секунд, всё целиком,** потом 408.
- **Пробный Worker удаляется при любом исходе:** и после неудачного deploy-а, и по Ctrl+C или SIGTERM. Не вышло — скрипт печатает команду. Закрытое окно (SIGHUP) он не ловит, об этом сказано в README.
- **`refused`** — всё остальное: ключ, topic, незаданный секрет. Что именно, видно только в log-е, словами сервера.
- **Предел текста — 3072 знака base64,** а не 3 KB до кодирования: иначе push не поместится в 4096 байт Apple.
- **Предел 60 в минуту — binding Cloudflare, без базы.** Он считает в каждом месте отдельно и приблизительно. Ключ счётчика — hash от device token-а.
- **Обычный и срочный push уходят сразу** (`apns-priority: 10`): агент стоит, пока человек не ответит. Срочный отличается `interruption-level: time-sensitive`; для него приложению нужно право Time Sensitive Notifications.
- **`collapse`** — латиница, цифры, `-` и `_`: Apple его видит, поэтому там место hash-у, а не имени.
- **Подпись живёт 50 минут в памяти одного экземпляра.** Cloudflare может держать несколько, у каждого своя. Два запроса сразу получают одну подпись.
- **Кто может слать, решает одна функция,** `isSender` в `push-server/src/sender.ts`.
- **`APNS_ENVIRONMENT` — тоже секрет:** Apple сейчас советует отдельный ключ на каждую среду, и меняются они вместе.
- ADR — [0134](../../../docs/adr/0134-push-what-leaves-the-machine.md).

**Где Ticket и brief разошлись с кодом**

- `test/contract/insights-server.test.ts` не запускает настоящий Worker: он вызывает обработчик в Node с подменами и ничего не экспортирует. Новый test устроен так же, у него своя подмена Apple (`push-server/test/apple.ts`),
  которая проверяет подпись. Собранный Worker отдельно, руками, запущен в workerd с локальной подменой Apple: `sent`, `gone`, `later`, `refused`, 401, 413, 400, одна подпись на два push-а; из 70 push-ей одному телефону до подмены дошли 60.
- Списков оказалось больше двух: кроме Update и `ci-scope` папку пришлось назвать в `eslint.config.js`, `tsconfig.test.node.json` и `scripts/check-cyrillic.mjs`. Иначе типы, lint и проверка на кириллицу её не видят.
- Отдельного списка ADR в репозитории нет, поэтому добавлять 0134 было некуда.

**Проверено:** 60 mutant-ов, все красные; `cf deploy --dry-run` для сервера и для пробного Worker-а — exit 0 (до правок по review, после них `cf` не запускался). 408 проверен в workerd: молчащее тело и тело по байту раз в 3 секунды,
оба через 10 секунд.

**Не проверено** (документация Apple и Cloudflare, прочитанная 2026-12-30, этого не говорит, либо нужен аккаунт)

- Есть ли rate limit binding на плане Free.
- Остаются ли строки log-а, когда invocation logs выключены. Шаг 16 README просит на них посмотреть.
- Отвечает ли Apple `BadDeviceToken` на token из одних нулей с верным ключом: на этом стоит шаг 14 README.
- Названия кнопок на страницах Apple и Cloudflare и то, как `cf deploy` печатает адрес.
