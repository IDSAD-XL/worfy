# 08: Числа недели по ключу владельца и Promise

Type: task
Status: done 2026-12-30T12:19Z
PR: #3674
Blocked by: 07, 09
Source: [spec.md](../spec.md), «Digest и Promise (Ticket 08)»; «Решено владельцем», «Feature с обещанием»; «Waves», Wave 7 и строка «Ticket 08 идёт после 09»

Кто: агент. Глубина review — `medium` (по этим числам решают, убрать ли Feature). Номера строк — по main `71e350647`. Меняются сервер и общая схема ответа.

**Решено владельцем 2026-12-29:** страница — экран в самой worfy (Ticket 12), а не комментарий на GitHub. Этот Ticket даёт ей числа.

## Что получает человек

Владелец, вместе с Ticket-ом 12: одна страница за неделю — что ломается, чем пользуются, сколько кода слито, что дали новые Feature. Рядом с каждым Promise — предложение
оставить, переделать или убрать. Решает владелец.

## Что строить

### 1. Digest

`GET /v1/week?week=2027-W07` отвечает JSON по схеме `src/shared/insights/week.ts` (zod, её же читает Ticket 12). Без `week` — последняя закончившаяся неделя; в ответе
есть список недель, за которые числа есть. Вход — `Authorization: Bearer <ключ>`, ключ — секрет Worker-а `OWNER_KEY`, не короче 32 случайных знаков; сравнение за
постоянное время. Нет ключа, неверный ключ или секрет не задан — один и тот же 401. Ответ не кешируется. Token установки этот адрес не открывает.

Расписание `7 6 * * 1` (понедельник, UTC) считает закончившуюся неделю и кладёт её в D1; идущая неделя считается по запросу, не чаще раза в 10 минут.

- Считаются только знакомые установки. Карантин — одним числом в первой строке.
- Неделя — понедельник–воскресенье UTC, номер по ISO. Повторный запуск за ту же неделю заменяет её числа, а не добавляет вторые.

| Раздел | Что в нём |
|---|---|
| `installs` | прислали хотя бы один Report за неделю; в скобках — разница с прошлой |
| `newest build on` | у скольких из них самая новая из присланных сборок |
| `ERRORS` | новые, вернувшиеся, исправленные; до 10 групп по числу установок, затем случаев; причина: `likely`, `weak`, `not found`, `not looked for`; номер issue |
| `FEATURES` | установки, где Feature была в 2 и более разных дня; `nobody:` — ID, которых не было ни у кого |
| `CODE` | суммы за неделю |
| `PROMISES` | строка на каждый Promise, чей срок настал на этой неделе или ещё идёт |
| `DIAGNOSES` | сколько было, у скольких отклонены цитаты, сколько отмечено верными |
| `SERVER` | расход за месяц и предел; ошибка token-а GitHub, если была |

- Верные и неверные причины — по label-ам `cause-right` и `cause-wrong` на issue: их читает та же очередь, что и `Fixed in` (Ticket 07).
- Пустая неделя тоже есть в списке: её отсутствие — знак, что расписание не работает.
- Суммы считает SQL, а не цикл в Worker-е: на запуск расписания есть 10 ms CPU. Digest идёт отдельным запуском, не вместе с очередью и уборкой.
- Шаблон ошибки — чужой текст: в ответе он строка до 200 знаков, экран рисует его как plain text.

### 2. Promise

Файл `insights-server/promises.json`:

```json
[{ "id": "worfy-jira", "measure": "feature", "feature": "jira", "target": 5, "released": "2027-01-11", "build": 3600 }]
```

Второй вид меры: `{ "measure": "error", "fingerprint": "…", "atMost": 2 }`. Схема — `insights-server/src/promises.ts`, zod; test корня проверяет файл.

- Worker раз в сутки берёт файл с `raw.githubusercontent.com`, ветка `main`. Новый deploy не нужен. Не ответил или файл неверный — остаётся прошлый, в digest строка
  `promises.json was not read: <причина>`.
- Окно — 14 дней с `released`, у каждой установки — с её первого Report-а из сборки `build` или новее. Установка, не дошедшая до этой сборки, не считается.
- Активная установка — прислала Report не меньше чем в 7 из этих 14 дней.

| Условие, по порядку | Предложение |
|---|---|
| активных меньше 8 | `NOT ENOUGH DATA` |
| обещание выполнено | `KEEP` |
| не меньше половины | `REWORK` |
| меньше половины | `REMOVE` |

- Мера `feature`: число установок, где Feature была в 2 разных дня за окно. Мера `error`: случаев не больше `atMost` — `KEEP`; до двух раз больше — `REWORK`;
  ещё больше — `REMOVE`.
- До конца окна строка показывает `day 9 of 14`, без предложения. `NOT ENOUGH DATA` через 28 дней больше не повторяется.
- Сервер ничего не удаляет и не выключает.

### 3. Как Epic даёт обещание

В `insights-server/README.md`, раздел «Promise», до 20 строк: строка `Promise: <id>` в шапке spec-а; запись в `promises.json` добавляет тот PR, который делает Feature
доступной; что брать мерой; когда Promise не нужен (исправления, внутренние изменения). Файл начинается с пустого списка: записи о прошлых Epic-ах задним числом не
делаются.

## Чего здесь нет

- Экрана (Ticket 12), графиков, писем, автоматического issue «убрать Feature».
- Проверки строки `Promise:` в Harness.

## Где в коде

- `insights-server/src/{digest,promises}.ts` (новые), `insights-server/src/{index,queue}.ts`, `insights-server/promises.json`, `migrations/0004_digest.sql`,
  `cloudflare.config.ts` (третье расписание; на Free их не больше 5 на аккаунт), `README.md`, test-ы.
- `src/main/update/check.ts` уже не считает эту папку изменением приложения (Ticket 04): PR с одним `promises.json` Update-а не создаёт.
- Другие Ticket-ы в это время папку не меняют: 07 и 09 уже в main.

## Готово, когда

Каждый test красный без своего изменения; в «Итог» — какой mutant это показал. Время в test-ах задаётся, а не ждётся.

- [ ] Contract test: ответ по набору данных на 9 установок совпадает с ожидаемым; карантинная установка видна только числом.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/insights-week.test.ts --repeats 9` exit 0 · mac - · c1c45b9ec90603f3a66fde8537d8117b9a751cb5
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/insights-week.test.ts test/unit/insights-week.test.ts test/contract/insights-server.test.ts test/contract/insights-issues.test.ts --repeats 9` exit 0 · mac - · 7503242f56cb1964559d557f3258ed7bd24fca7d
  - evidence: review pass · PR #3667 · - - · fc344de3255ef15ac58a7aab0df8563f10d08c0b
- [ ] Contract test: без ключа, с неверным ключом, с token-ом установки и без заданного секрета — одинаковый 401; ключа нет в ответах, базе и `console`.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/insights-week.test.ts --repeats 9` exit 0 · mac - · c1c45b9ec90603f3a66fde8537d8117b9a751cb5
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/insights-week.test.ts test/unit/insights-week.test.ts test/contract/insights-server.test.ts test/contract/insights-issues.test.ts --repeats 9` exit 0 · mac - · 7503242f56cb1964559d557f3258ed7bd24fca7d
  - evidence: review pass · PR #3667 · - - · fc344de3255ef15ac58a7aab0df8563f10d08c0b
- [ ] Contract test: второй запуск за неделю заменяет её числа; пустая неделя есть в списке.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/insights-week.test.ts --repeats 9` exit 0 · mac - · c1c45b9ec90603f3a66fde8537d8117b9a751cb5
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/insights-week.test.ts test/unit/insights-week.test.ts test/contract/insights-server.test.ts test/contract/insights-issues.test.ts --repeats 9` exit 0 · mac - · 7503242f56cb1964559d557f3258ed7bd24fca7d
  - evidence: review pass · PR #3667 · - - · fc344de3255ef15ac58a7aab0df8563f10d08c0b
- [ ] Contract test: неделя на границе года — `2026-W53` и `2027-W01` разделены верно.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/insights-week.test.ts --repeats 9` exit 0 · mac - · c1c45b9ec90603f3a66fde8537d8117b9a751cb5
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/insights-week.test.ts test/unit/insights-week.test.ts test/contract/insights-server.test.ts test/contract/insights-issues.test.ts --repeats 9` exit 0 · mac - · 7503242f56cb1964559d557f3258ed7bd24fca7d
  - evidence: review pass · PR #3667 · - - · fc344de3255ef15ac58a7aab0df8563f10d08c0b
- [ ] Unit test: каждая строка таблицы предложений, обе меры; 7 и 8 активных; ровно половина — `REWORK`.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/insights-week.test.ts --repeats 9` exit 0 · mac - · c1c45b9ec90603f3a66fde8537d8117b9a751cb5
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/insights-week.test.ts test/unit/insights-week.test.ts test/contract/insights-server.test.ts test/contract/insights-issues.test.ts --repeats 9` exit 0 · mac - · 7503242f56cb1964559d557f3258ed7bd24fca7d
  - evidence: review pass · PR #3667 · - - · fc344de3255ef15ac58a7aab0df8563f10d08c0b
- [ ] Unit test: Feature дважды в один день — не «два дня»; установка на старой сборке не посчитана.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/insights-week.test.ts test/unit/insights-week.test.ts --repeats 9` exit 0 · mac - · c1c45b9ec90603f3a66fde8537d8117b9a751cb5
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/insights-week.test.ts test/unit/insights-week.test.ts test/contract/insights-server.test.ts test/contract/insights-issues.test.ts --repeats 9` exit 0 · mac - · 7503242f56cb1964559d557f3258ed7bd24fca7d
  - evidence: review pass · PR #3667 · - - · fc344de3255ef15ac58a7aab0df8563f10d08c0b
- [ ] Contract test: `promises.json` с ошибкой — действует прошлый, в digest сказано почему.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/insights-week.test.ts --repeats 9` exit 0 · mac - · c1c45b9ec90603f3a66fde8537d8117b9a751cb5
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/insights-week.test.ts test/unit/insights-week.test.ts test/contract/insights-server.test.ts test/contract/insights-issues.test.ts --repeats 9` exit 0 · mac - · 7503242f56cb1964559d557f3258ed7bd24fca7d
  - evidence: review pass · PR #3667 · - - · fc344de3255ef15ac58a7aab0df8563f10d08c0b
- [ ] Contract test: 60 установок и 400 дней данных — число запросов к базе и прочитанных строк в «Итог»; запросов не больше 20.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/insights-week.test.ts --repeats 9` exit 0 · mac - · c1c45b9ec90603f3a66fde8537d8117b9a751cb5
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/insights-week.test.ts test/unit/insights-week.test.ts test/contract/insights-server.test.ts test/contract/insights-issues.test.ts --repeats 9` exit 0 · mac - · 7503242f56cb1964559d557f3258ed7bd24fca7d
  - evidence: review pass · PR #3667 · - - · fc344de3255ef15ac58a7aab0df8563f10d08c0b
- [ ] Test корня: `promises.json` проходит схему; `feature` — один из 15 ID.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/insights-week.test.ts --repeats 9` exit 0 · mac - · c1c45b9ec90603f3a66fde8537d8117b9a751cb5
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/insights-week.test.ts test/unit/insights-week.test.ts test/contract/insights-server.test.ts test/contract/insights-issues.test.ts --repeats 9` exit 0 · mac - · 7503242f56cb1964559d557f3258ed7bd24fca7d
  - evidence: review pass · PR #3667 · - - · fc344de3255ef15ac58a7aab0df8563f10d08c0b
- [ ] (вручную) Сделай: `cf d1 migrations apply <номер базы>`, `cf deploy`, задай `OWNER_KEY` и спроси последнюю неделю командой из README → Должно быть: JSON с числами недели.
  - needs: mac stable
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0.
  - evidence: review pass · PR #3667 · - - · fc344de3255ef15ac58a7aab0df8563f10d08c0b
- [ ] `ci-ok` зелёный на head PR.
  - evidence: review pass · PR #3667 · - - · fc344de3255ef15ac58a7aab0df8563f10d08c0b

## Итог

Сервер отдаёт владельцу числа недели по его ключу: `GET /v1/week` — установки, ошибки, Feature, код, Promise, Diagnosis, расход. Экрана ещё нет, это Ticket 12. На Cloudflare ничего не
запускалось: база, `OWNER_KEY` и deploy — за владельцем, по README, «The numbers of a week».

Код: `src/shared/insights/week.ts` — форма ответа и номера недель, у каждого поля сказано, что оно считает; `insights-server/src/digest.ts` — суммы и правило, когда считать;
`insights-server/src/promises.ts` — форма `promises.json`, чтение и предложение; `insights-server/src/index.ts` — ключ, адрес, расписание; `insights-server/migrations/0004_digest.sql`.
qmd по теме нашёл только spec, `CONTEXT.md` и этот Ticket; решения, которое меняет план, нет.

**Расхождение с Ticket-ом: расписание — `7 6 * * MON`, а не `7 6 * * 1`.** Cloudflare считает дни недели с воскресенья: `1` — воскресенье
(https://developers.cloudflare.com/workers/configuration/cron-triggers/, прочитано 2026-12-30). С `1` запуск шёл бы в воскресенье и каждый раз считал бы предыдущую неделю.

**Как решено**

- **Неделя считается дважды:** в понедельник и ещё раз через неделю. Report о воскресенье приходит не раньше понедельника, а от выключенного компьютера — через несколько дней. Между этими
  запусками запрос владельца считает её заново, не чаще раза в 10 минут, как и идущую. Потом числа не меняются.
- **`weeks`** — только недели, которые посчитало расписание; идущая стоит отдельно, в `running`. Пропущенную неделю можно спросить (до 12 недель назад), но в списке её не будет: видно, что расписание не сработало.
- **Кто и когда прислал Report** — строка `code_days`, она есть на каждый день установки. В неё добавлена сборка дня, прежние строки получают её из Report-ов при миграции. Новой таблицы и лишних записей нет.
- **Индекс `group_days` по дню:** без него неделя читала бы ошибки за 400 дней. Цена — одна записанная строка на ошибку в Report-е.
- **«Новая»** — ни у одной знакомой установки раньше не было. **«Вернулась»** — день, когда сервер увидел её снова (новая колонка `back_day`). **«Исправлена»** — `Fixed in` прочитан на этой неделе и с тех пор держится.
- **`cause-right` и `cause-wrong`** считаются в той неделе, когда их прочитал сервер, ночью после того, как label поставлен: поставленный в воскресенье вечером — в следующей. Оба сразу не значат ничего. Label-ы создаёт владелец, это в README.
- **`nobody`** — Feature, которых не было ни у кого вовсе. Если кто-то пользовался один день, Feature стоит в `used` с нулём.
- **`SERVER`** берёт расход тем же выражением `spentIn`, по которому сервер отказывает в вызове, а отказы — из `whatWaits`. Месяц — тот, в котором неделя кончается, а у идущей — сегодняшний.
- **Promise.** Окно установки начинается с её первого Report-а на сборке, но не раньше `released`; случаи до него не считаются. Срок наступает, когда 14-й день прошёл. `NOT ENOUGH DATA` повторяется до
  недели, в которую попал 28-й день: к нему кончается окно и у тех, кто обновился последним.
- **Строка Promise скрыта, только если предложение уже стоит в сохранённых числах одной из прошлых недель** (таблица `weeks`), `NOT ENOUGH DATA` не в счёт. Если Report опоздал или
  установку вывели из карантина через две недели, предложение появится в следующей неделе, пока не прошли 28 дней. Появилось при втором подсчёте недели — стоит в ней. Тот же `id` с новым `released` — новое обещание.
- **Мера `error` считает случай, если последняя сборка с этой ошибкой в Report-е — `build` обещания или новее.** Сборка стоит в новой колонке `group_days.build`, прежние строки получают её из Report-ов при
  миграции; два Report-а об одном дне оставляют большую. Без известной сборки случай не считается.
- **`promises.json` читает ночной запуск,** сам digest в сеть не ходит. Причина отказа: GitHub ответил не 200, не ответил, это не JSON, или место ошибки (`0.target: …`).
- **Ключ короче 32 знаков считается незаданным.** Ключ проверяется раньше имени недели, поэтому без него нельзя узнать даже, верно ли имя.
- **Имена Feature и того, что ждёт, в схеме — строки, а не перечень:** новый ID появится на сервере раньше, чем в worfy у владельца. Новое поле должно быть необязательным: старые недели лежат в базе как посчитаны.
- Лишнее слово в `promises.json` — ошибка файла, а не пропуск: так видна опечатка.

**Цена, на собранном Worker-е в workerd с локальной D1.** 60 установок, 400 дней, 8 Feature в день, до 48 000 строк ошибок: одна неделя — 8 запросов к базе и 21 940 прочитанных строк. Запуск понедельника с двумя
неделями — 17 запросов из 20 и около 44 000 строк из 5 миллионов в день. Test держит число запросов и то, что ни один не читает таблицу дней целиком. Там же проверены 401, `no-store`, ночной запуск и чтение `promises.json`; сеть перехвачена.

**Мелочи Ticket-а 09 (lows-65)**

- `local` больше не считается поиском причин в `/v1/health`: `causes wait` стоит, когда ищет сам сервер или у него есть вопрос от установки с одним Codex.
- Запуск, которому не хватило денег месяца на вопрос, идёт дальше к issue: код был верный, test-а не было, добавлен.
- Запрос README о ждущих причинах показывает после отказа Anthropic, до какого времени стоит пауза; раньше `after` был пустым.

**Мелочи Ticket-а 07 (lows-64)** уже закрыты Ticket-ом 09, каждая проверена по коду и test-ам: `rights` в `github.ts`, `.trim()` в `issues.ts`, `tries > 2` в `takeJob`, `times` у каждой работы, сутки в README, шесть mutant-ов. Заново ничего не чинилось.

**После review** исправлены пять замечаний. Строка Promise пряталась по сегодняшним данным, и предложение из-за опоздавшего Report-а можно было не увидеть вовсе; случаи прежней сборки в день обновления считались
против новой; неточными были два текста (неделя label-а, месяц идущей недели); три mutant-а оставались зелёными. Условия `last < from` больше нет, его границу держит test с последним днём в понедельник.

**Mutant-ы: 90, все красные** (после review прогнаны заново). Сначала выжили два (второй подсчёт через неделю; старая неделя считается заново без данных), test-ы дополнены.

| Что сломано | Красный test |
|---|---|
| карантин попал в установки, сборки, ошибки, Feature, Diagnosis, Promise; самая новая сборка; Feature за один день; удалённый issue; `weak` как `likely` | «are those of the known installations» |
| порядок групп, 200 знаков | «have the ten errors most installations had» |
| «новая» по чужому Report-у; прошлая неделя с карантином | «know an error that was not found» |
| ключ не нужен, короткий ключ, регистр ключа, имя недели раньше ключа; ответ кешируется | «is asked for: without it …», «no cache keeps them» |
| строка недели не заменяется, список с неделями по запросу, нет второго подсчёта, пропуск скрыт, нет 10 минут, старая неделя заново | пять test-ов группы «the weeks» |
| номер недели без четверга, воскресенье первым, `W53` в любом году | «of 2026-12-28 is 2026-W53», «is not "2027-W53"» |
| окно 13 дней, 6 дней активности, 7 или 9 установок, 21 или 29 дней, старая сборка, до выпуска, окно с выпуска, ровно половина, предложение до срока, повтор предложения | «the proposal», группа «a promise» |
| неверный файл принят, ответ 404 прочитан, причина не снята, один ID дважды | «stays as it was read last», «is refused with one id twice» |
| `back_day`, день label-а, оба label-а; месяц без начала или конца | «name what was fixed», «say what waits» |
| расписание `1`; нет индекса; сборка дня; миграция берёт не ту сборку; лишнее поле ответа — отказ | «runs on Monday», «400 days of 60 installations», «get the builds of the Reports», «of a newer server is read» |
| Promise: строка спрятана своей неделей, чужим `id`, прошлым выпуском или данными вместо показанного; не спрятана после предложения; `NOT ENOUGH DATA` прячет | «shows its proposal in a later week», «keeps its row», «whose last day is a Monday» |
| Ошибка прежней сборки или без сборки посчитана; сборка дня не большая; миграция берёт сборку другой ошибки, установки или дня | «about an error: a case on the day of the update», «of the same day as another», «get the builds of the Reports» |
| последний день — сегодняшнее воскресенье; месяц идущей недели по её воскресенью | «has none on its last day», «say what waits» |
| три мелочи 09 | `insights-diagnose.test.ts` |

**Для вариантов страницы (`worfy-variants/08`):** выдуманные числа одной недели, верные по схеме, — `test/fixtures/insights/week.json`.

**Проверено:** новые и изменённые test-ы по `--repeats 9`; test-ы Ticket-ов 04, 05, 07, 09 и 11; типы (`types.sh`); eslint изменённых файлов; `npm run check` и `cf deploy --dry-run` сервера; `check-feature-docs`.

**Не проверено**

- Настоящие Cloudflare и GitHub: расписание `MON`, время CPU, и что GitHub меняет `updated_at` issue, когда человек ставит label, — от этого зависит, прочтёт ли его очередь. Проверка — пункт «вручную» после deploy.
- `gate fast`, полные `pnpm lint` и `pnpm test`, Windows: их запускает CI.
