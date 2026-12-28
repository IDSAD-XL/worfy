# 04: Сервер принимает Report: Cloudflare Worker и D1

Type: task
Status: done 2026-12-28T13:16Z
PR: #3610
Blocked by: 02
Source: [spec.md](../spec.md), «Сервер (Ticket 04)»; «Схема»; «Решения Orchestrator-а», 1 и 2; «Waves», Wave 3

Кто: агент пишет код и проверяет его локально; первый deploy делает владелец. Глубина review — `high` (первый наш открытый адрес в интернете). Номера
строк — по main `71e350647`. Факты о Cloudflare — из официальной документации, прочитаны 2026-12-28; ссылки — внизу.

## Что получает человек

Владелец: свой сервер, который принимает Report и хранит его 90 дней. Друзья: ничего, адреса в клиенте ещё нет.

## Что делает владелец один раз

Команды — в Terminal, в папке `insights-server/` после merge. Те же шаги — в `insights-server/README.md`.

1. **Аккаунт.** Открыть https://dash.cloudflare.com/sign-up/workers-and-pages, ввести email и пароль, подтвердить письмо. План — Free.
2. **Программа.** `npm install --global cf`, затем в этой же папке `npm ci` (ставит только её зависимости), затем `cf auth login`. Откроется страница Cloudflare: сверить код с Terminal и нажать Approve.
3. **База.** `cf d1 create --name worfy-insights`. В ответе есть строка `uuid`: это номер базы, не секрет. Вписать его в
   `cloudflare.config.ts` на отмеченное место и закоммитить эту строку (или передать номер агенту): она нужна каждому следующему deploy-у.
4. **Таблицы.** `cf d1 migrations apply <номер базы>`. На вопрос «continue?» ответить да. Проверка: `cf d1 migrations list <номер базы>` печатает пустой
   список, `[]`.
5. **Первый deploy.** `npm run check` без ошибок, затем `cf deploy`. На новом аккаунте `cf` предложит завести имя на `workers.dev`: согласиться и выбрать имя, оно войдёт в адрес. В конце напечатан адрес вида `https://worfy-insights.<имя>.workers.dev`. Адрес сообщить агенту, в репозиторий его пока не
   вписывать.
6. **Проверка.** Открыть `<адрес>/v1/health` в браузере: должно быть `ok`. Базу этот адрес не читает, таблицы проверяет шаг 4.
7. **После первого Report-а.** Один раз посмотреть в Workers Logs запись `console.error`: заголовков запроса (`cf-connecting-ip`) в ней быть не должно. Если они есть —
   `logs: { enabled: false }` в `cloudflare.config.ts` и новый deploy.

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
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/insights-server.test.ts` exit 0 · mac - · bbcfb9cace207b21c37884ffa4b529ea07c83df2
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/insights-server.test.ts` exit 0 · mac - · 3951623803f0d1cc3f1989f73e72428e56461b41
  - evidence: review pass · PR #3591 · - - · 214914e8c7fbfedc6a7900a5d38de938c2ffbf01
- [ ] Contract test: нет token-а, чужой token, чужой `install`, лишнее поле, 65 KB, 51-й запрос, 21-я регистрация — свой код, в базе ничего, кроме счётчика.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/insights-server.test.ts` exit 0 · mac - · bbcfb9cace207b21c37884ffa4b529ea07c83df2
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/insights-server.test.ts` exit 0 · mac - · 3951623803f0d1cc3f1989f73e72428e56461b41
  - evidence: review pass · PR #3591 · - - · 214914e8c7fbfedc6a7900a5d38de938c2ffbf01
- [ ] Contract test: `Content-Length` врёт, тело больше — 413.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/insights-server.test.ts` exit 0 · mac - · bbcfb9cace207b21c37884ffa4b529ea07c83df2
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/insights-server.test.ts` exit 0 · mac - · 3951623803f0d1cc3f1989f73e72428e56461b41
  - evidence: review pass · PR #3591 · - - · 214914e8c7fbfedc6a7900a5d38de938c2ffbf01
- [ ] Contract test: самый большой разрешённый Report принят; число записанных строк — в «Итог».
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/insights-server.test.ts` exit 0 · mac - · bbcfb9cace207b21c37884ffa4b529ea07c83df2
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/insights-server.test.ts` exit 0 · mac - · 3951623803f0d1cc3f1989f73e72428e56461b41
  - evidence: review pass · PR #3591 · - - · 214914e8c7fbfedc6a7900a5d38de938c2ffbf01
- [ ] Contract test: уборка удаляет запись на 91-й день и оставляет на 90-й.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/insights-server.test.ts` exit 0 · mac - · bbcfb9cace207b21c37884ffa4b529ea07c83df2
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/insights-server.test.ts` exit 0 · mac - · 3951623803f0d1cc3f1989f73e72428e56461b41
  - evidence: review pass · PR #3591 · - - · 214914e8c7fbfedc6a7900a5d38de938c2ffbf01
- [ ] Unit test: изменение только в `insights-server/` не считается новым Update.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/update-check.test.ts` exit 0 · mac - · bbcfb9cace207b21c37884ffa4b529ea07c83df2
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/update-check.test.ts` exit 0 · mac - · 3951623803f0d1cc3f1989f73e72428e56461b41
  - evidence: review pass · PR #3591 · - - · 214914e8c7fbfedc6a7900a5d38de938c2ffbf01
- [ ] Test: в ответах, в базе и в `console` нет IP, token-а и тела запроса.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/insights-server.test.ts` exit 0 · mac - · bbcfb9cace207b21c37884ffa4b529ea07c83df2
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/insights-server.test.ts` exit 0 · mac - · 3951623803f0d1cc3f1989f73e72428e56461b41
  - evidence: review pass · PR #3591 · - - · 214914e8c7fbfedc6a7900a5d38de938c2ffbf01
- [ ] `cf deploy --dry-run` — exit 0; в `cf dev` пройден путь register → report, вывод без token-а — в PR.
  - evidence: test-run pass · `cf deploy --dry-run` exit 0; register, report, the same report and diagnosis in `cf dev` over a local D1 · mac - · bbcfb9cace207b21c37884ffa4b529ea07c83df2
  - evidence: test-run pass · `cf deploy --dry-run` exit 0; register, report, the same report and diagnosis in `cf dev` over a local D1 · mac - · 3951623803f0d1cc3f1989f73e72428e56461b41
  - evidence: review pass · PR #3591 · - - · 214914e8c7fbfedc6a7900a5d38de938c2ffbf01
- [ ] README проверен: каждый шаг, кроме входа в аккаунт, выполнен агентом на локальной базе (`--local`).
  - evidence: test-run pass · `npm ci`, `npm run check`, `cf d1 migrations apply <id> --local`, `cf deploy --dry-run` exit 0 in a clean copy; `cf d1 create` only with `--dry-run` · mac - · bbcfb9cace207b21c37884ffa4b529ea07c83df2
  - evidence: review pass · PR #3591 · - - · 214914e8c7fbfedc6a7900a5d38de938c2ffbf01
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

## Итог

Сервер написан и проверен локально: настоящий Workers runtime (`cf dev`) и локальная D1 прошли путь register → report → тот же report → diagnosis. Аккаунта, входа и
deploy-а не было. Самый большой Report пишет в базу **119 строк** (так считает и D1 в `rows_written`), предел — 300. Место на Free: около 800 таких Report-ов в день.

**`node:sqlite` в Node нашего Electron есть** (Node 24.22.2, SQLite 3.53.4). Поэтому test-ы сервера идут в общем наборе, `test/contract/insights-server.test.ts`, и
отдельного шага CI нет. Замена D1 — `insights-server/test/d1.ts`.

**Команды владельца сверены с `cf` 1.4.0 и документацией 2026-12-28.** Команды шагов 1–6 существуют в написанном виде. Не хватало двух вещей, они добавлены в шаги выше и в
README: `npm ci` в папке до первой команды (`cf` собирает Worker её зависимостями) и имя на `workers.dev`, которое `cf deploy` спрашивает на новом аккаунте.

**Решения, которых в Ticket-е не было**

- **Запрос сверх предела не пишет ничего,** даже счётчик: счёт и предел — один запрос SQL. Иначе зациклившийся клиент тратил бы 100 000 строк в день.
- **У регистрации схема проверяется до предела,** а не после: предел считает новые установки, сломанный запрос места не занимает.
- **Чужой `install` — 400 с полем `install`.** Отдельного кода в списке нет.
- **Лишнее поле называется объектом, в котором оно стоит** (`app`, `body`): имя такого поля придумал отправитель.
- **День Report-а — не раньше 30 дней назад и не позже завтрашнего,** иначе 400 `day`. Уборка идёт по этому дню: запись на 9999 год не удалилась бы никогда.
- **`new` — ответ тому Report-у, который первым принёс ошибку** (`groups.first_report`). Поэтому повтор получает тот же ответ, а хранить ответы не нужно.
- **Ключ Report-а — установка и `id`.** Чужой `id` занять нельзя.
- **`timingSafeEqual` стоит после поиска по hash-у,** как просит Ticket. Защищает сам hash: угадать по времени 32 случайных байта нельзя.
- **Уборка — до 15 000 строк таблицы за ночь:** удалённая строка тоже считается записанной.
- **Report знакомой установки заменяет строку `groups`, которую принёс карантин:** метку, шаблон, сборки и дни. После этого карантин строку не меняет. Выбрана замена, а не
  оговорка в комментарии: строка `groups` пишется при каждом Report-е, поэтому замена не добавляет ни одной записи (по-прежнему 119). Новый столбец `groups.known`
  говорит, чей текст в строке. Кто принёс ошибку первым (`first_report`), не меняется, иначе повтор получил бы другой ответ.
- **Граница сервера — то же правило ESLint, что у окна** (`worfy/process-boundary`), а не второй список: оно ловит `fs` без `node:`, `import()`, `require` и типы.
- **Traces, Issues и preview-адреса выключены.** Шаблон `cf init` включает traces, а в них есть данные запроса.
- **zod сервера — 4.6.7, у приложения 4.6.5:** `npm audit` называет версии раньше 4.6.6 уязвимыми (GHSA-mrhx-c7xc-m3w5, память на больших массивах). Приложение читает по
  этой схеме только свои данные и ответ сервера.
- **`tsconfig.test.node.json`** получил две строки: без них корневой typecheck не берёт файлы сервера, которые зовёт test. Типы Workers корню не нужны, их проверяет
  `npm run check` в папке.

**Mutant-ы: 62, 61 красный** (43 в первой сдаче, 19 после review). По одному на правило.

| Что сломано | Красный test |
|---|---|
| token до размера; предел после схемы; регистрация считается до схемы | «larger than 64 KB», «as the 51st», «with a field too many» |
| 51 запрос; предел байтов снят или сдвинут; отказ пишет счётчик | «as the 51st», «over 1 MB» |
| `Content-Length` не читается; размер при чтении не считается; остаток не отменён | «that says in Content-Length», «that lies» |
| неизвестный token принят; hash вместо token-а; token в базе открыто | «without a token», «with the hash of a token» |
| `install` не сверен; ключ Report-а без установки; карантин снят | «with the id of another», «cannot take the id», «puts it in the quarantine» |
| повтор считается; гонка двух повторов; запись не одной транзакцией | «is counted once», «at the same moment», «could not be stored whole» |
| уборка на день раньше или позже; одна порция; без порций | «keeps … of the day», «goes on in portions» |
| значение в ответе 400; текст ошибки или IP в `console`; invocation logs включены | «writes no address», «keeps the headers» |
| числа второго Report-а за день заменяют первые; `last_seen` или `last_build` стоят | «of the same day as another adds up» |
| текст, сборки или дни карантина остаются; карантин меняет строку знакомой | «of a known installation puts its text» |
| SQL из README удаляет ошибку знакомой установки | «removes what a stranger left» |
| правило границы снято с сервера; кириллица в `insights-server/` не проверяется | `process-boundary.test.ts`, `check-cyrillic.test.ts` |
| `insights-server/` в Update; шаблон без начала строки | `update-check.test.ts`, «a commit of the insights server alone» |

Выжил один, равнозначный: без `timingSafeEqual` ничего не меняется, потому что строка уже найдена по тому же hash-у. Когда сломан сам поиск, сравнение его ловит (красный).

**Для следующих Ticket-ов и известные ограничения**

- **05:** `workers.dev` отвечает ошибкой 1010 на некоторые `User-Agent` по умолчанию, до Worker-а. Клиент шлёт свой: `worfy/<version>`.
- **07:** строка `groups` с `known = 0` — текст незнакомого, issue из неё не создавай. `state` карантин не учитывает: если ошибку первым прислал незнакомый, знакомая
  установка получит `known`. Числа `group_days` тоже общие, отбирай их по `installs.known`.
- **Предел 20 регистраций общий.** Кто угодно может занять его на день, и новая установка подождёт до завтра. Знакомых это не касается.
- **Карантин занимает общий запас D1.** 20 поддельных установок, которые шлют самые большие Report-ы до предела, тратят дневные 100 000 строк, и до полуночи UTC сервер
  отвечает 500. Данные не портятся, Report-ы ждут в `outbox/`. Лечение — `DELETE FROM installs WHERE known = 0` в dashboard. Отдельного предела на карантин нет.

**Не проверено.** Настоящий deploy, CPU ниже 10 ms и вход — у владельца. Полный `pnpm test`, gate fast, e2e и Windows — в CI.
