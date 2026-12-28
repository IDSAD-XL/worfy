# 04: Сервер принимает Report: Cloudflare Worker и D1

Type: task
Status: open
Blocked by: 02
Source: [spec.md](../spec.md), «Сервер (Ticket 04)»; «Схема»; «Решения Orchestrator-а», 1 и 2; «Waves», Wave 3

Кто: агент пишет код и проверяет его локально; первый deploy делает владелец. Глубина review — `high` (первый наш открытый адрес в интернете). Номера
строк — по main `71e350647`. Факты о Cloudflare — из официальной документации, прочитаны 2026-12-28; ссылки — внизу.

## Что получает человек

Владелец: свой сервер, который принимает Report и хранит его 90 дней. Друзья: ничего, адреса в клиенте ещё нет.

## Что делает владелец один раз

Команды — в Terminal, в папке `insights-server/` после merge. Те же шаги — в `insights-server/README.md`.

1. **Аккаунт.** Открыть https://dash.cloudflare.com/sign-up/workers-and-pages, ввести email и пароль, подтвердить письмо. План — Free.
2. **Программа.** `npm install --global cf`, затем `cf auth login`. Откроется страница Cloudflare: сверить код с Terminal и нажать Approve.
3. **База.** `cf d1 create --name worfy-insights`. В ответе есть строка `uuid`: это номер базы, не секрет. Передать его агенту или вписать в
   `cloudflare.config.ts` на отмеченное место.
4. **Таблицы.** `cf d1 migrations apply <номер базы>`.
5. **Первый deploy.** `cf deploy`. В конце напечатан адрес вида `https://worfy-insights.<имя>.workers.dev`. Адрес сообщить агенту, в репозиторий его пока не
   вписывать.
6. **Проверка.** Открыть `<адрес>/v1/health` в браузере: должно быть `ok`.

**Секретов на этом шаге нет.** Token GitHub нужен в Ticket-е 07, ключ Anthropic — в Ticket-е 09; там написано, где их взять и куда вставить.

## Что строить

### 1. Папка `insights-server/`

Свой `package.json` и свой lock-файл. В корневой `package.json` ничего не добавляется: Update каждого друга ставит зависимости корня. Конфигурация —
`cloudflare.config.ts` (`cf`, рекомендован для новых проектов): Worker `worfy-insights`, D1 как `DB`, одно расписание `17 3 * * *` (UTC),
`observability.logs.invocationLogs: false`. В `.gitignore` — `.cloudflare/` и `.dev.vars*`.

Invocation logs включены по умолчанию и хранят заголовки запроса, а в них IP отправителя. Обещание «IP не хранится» без этой строки неверно. Сам Worker IP и
тело запроса в log не пишет.

### 2. Запросы

| Запрос | Вход | Ответ |
|---|---|---|
| `POST /v1/register` | `{ v: 1, platform }` | `registerAnswerSchema`: `id` и `token` (32 случайных байта). Больше 20 за день UTC — 429 |
| `POST /v1/report` | `Authorization: Bearer <token>`, `reportSchema` | `answerSchema` |
| `POST /v1/diagnosis` | то же, `diagnosisSchema` | 204; сохраняет, Ticket не создаёт |
| `GET /v1/health` | — | `ok`, без данных |
| остальное | — | 404 без тела |

- Порядок проверок: метод и путь → `Content-Length` ≤ 64 KB, затем настоящий размер при чтении → token → предел на установку → схема → `install` в теле тот же,
  что у token-а. Коды: 413, 401, 429, 400. Ответ 400 называет поле, но не значение.
- Схема — `../../src/shared/insights/schema.ts`, без копии.
- В базе лежит SHA-256 token-а; сравнение — `crypto.subtle.timingSafeEqual`.
- Предел — 50 запросов и 1 MB в сутки на установку. Запрос сверх предела в базу, кроме счётчика, не пишет.
- Повтор Report-а с тем же `id` — тот же ответ, ничего не посчитано второй раз.
- `answer` сейчас: `state: 'new'` или `'known'`, `diagnosis: 'off'`, `diagnose` не ставится. `stop` берётся из таблицы `settings`.

### 3. База

`insights-server/migrations/0001_start.sql`. Таблицы: `installs` (id, hash token-а, `known` 0/1, даты, последняя сборка, `diagnosis`), `limits` (установка,
день, запросы, байты), `reports` (id, установка, день, JSON), `groups` (fingerprint, вид, метка, шаблон, первая и последняя сборка, даты), `group_days`
(fingerprint, установка, день, число), `usage_days`, `code_days`, `diagnoses`, `settings`.

- Один Report — один `DB.batch([...])`: он выполняется как одна транзакция. Строки `errors` вставляются через `json_each(?)`, а не по одной: на запрос не больше
  100 параметров.
- Free: 100 000 записанных строк в день, каждый индекс добавляет строку. Число строк на самый большой Report — в «Итог»; предел 300.
- Новая установка — `known = 0` (карантин). Владелец отмечает знакомую в dashboard: D1 → база → **Console** →
  `UPDATE installs SET known = 1 WHERE id = '…'` → **Execute**. Тем же способом отзывается: `DELETE`.

### 4. Уборка

По расписанию: `reports` и `diagnoses` старше 90 дней, `group_days`, `usage_days`, `code_days` старше 400, `limits` старше 7. Порциями до 5 000 строк:
предел 10 ms CPU действует и здесь. Ожидание базы в него не входит.

### 5. Чтобы сервер не трогал приложение

- `NOT_THE_APP` (`src/main/update/check.ts:16`) получает `/^insights-server\//u`. Без этого каждый commit сервера друзья увидят как новый Update.
- `eslint.config.js` и tsconfig видят `insights-server/`; свой `tsconfig` с типами Workers. `cf`, `vite` и типы нужны только внутри папки: корневой `pnpm typecheck`
  не должен требовать её `node_modules`.

## Чего здесь нет

- Issue, digest, Promise, диагностики, сети из клиента. Своего домена, dashboard-а, Queues, R2. Deploy из CI.

## Где в коде

- Новая папка `insights-server/` (`src/index.ts`, `src/store.ts`, `migrations/`, `README.md`), `src/main/update/check.ts`, `eslint.config.js`, `.gitignore`,
  `test/unit/update-check.test.ts`, `test/contract/insights-server.test.ts` (новый).
- Ticket 03 той же Wave правит `src/main/insights/` и `src/main/ipc/`: их не трогай. Дальше эту папку меняют Ticket-ы 07, 09 и 08, по очереди.

## Готово, когда

Каждый test красный без своего изменения; в «Итог» — какой mutant это показал. Test-ы зовут handler Worker-а напрямую, вместо D1 — маленькая замена на
`node:sqlite` с теми же migrations. **Проверь первым:** есть ли `node:sqlite` в Node нашего Electron (test-ы идут через `scripts/vitest-electron.mjs`). Нет — test-ы
сервера живут в `insights-server/` на `@cloudflare/vitest-plugin`, и ты добавляешь их отдельным шагом CI.

- [ ] Contract test: register → report → повтор того же report: числа в базе не выросли, ответ тот же.
- [ ] Contract test: нет token-а, чужой token, чужой `install`, лишнее поле, 65 KB, 51-й запрос, 21-я регистрация — свой код, в базе ничего, кроме счётчика.
- [ ] Contract test: `Content-Length` врёт, тело больше — 413.
- [ ] Contract test: самый большой разрешённый Report принят; число записанных строк — в «Итог».
- [ ] Contract test: уборка удаляет запись на 91-й день и оставляет на 90-й.
- [ ] Unit test: изменение только в `insights-server/` не считается новым Update.
- [ ] Test: в ответах, в базе и в `console` нет IP, token-а и тела запроса.
- [ ] `cf deploy --dry-run` — exit 0; в `cf dev` пройден путь register → report, вывод без token-а — в PR.
- [ ] README проверен: каждый шаг, кроме входа в аккаунт, выполнен агентом на локальной базе (`--local`).
- [ ] (вручную) Сделай: шесть шагов владельца из начала Ticket-а → Должно быть: `<адрес>/v1/health` отвечает `ok`; в dashboard у Worker-а в Metrics CPU ниже 10 ms.
  - needs: mac stable
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0.
- [ ] `ci-ok` зелёный на head PR.

## Документация Cloudflare (2026-12-28)

- `cf`: https://developers.cloudflare.com/cf/get-started/ · секреты и отличия от Wrangler: https://developers.cloudflare.com/cf/wrangler/reference/
- D1: https://developers.cloudflare.com/d1/get-started/ · migrations: https://developers.cloudflare.com/d1/reference/migrations/ · пределы:
  https://developers.cloudflare.com/d1/platform/limits/
- Пределы Workers (100 000 запросов в день, 10 ms CPU на запрос и на расписание, 5 расписаний на аккаунт): https://developers.cloudflare.com/workers/platform/limits/
- Адрес `workers.dev`: https://developers.cloudflare.com/workers/configuration/routing/workers-dev/ · log-и: https://developers.cloudflare.com/workers/observability/logs/workers-logs/
