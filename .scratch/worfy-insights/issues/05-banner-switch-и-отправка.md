# 05: Banner, switch и отправка Report

Type: task
Status: done 2026-12-29T20:04Z
PR: #3648
Blocked by: 03, 04
Source: [spec.md](../spec.md), «Banner и настройка (Ticket 05)»; «Отправка»; «Как проверяем», остановка после Wave 4; «Waves», Wave 4

Кто: агент. Глубина review — `high` (данные впервые уходят с машины). Номера строк — по main `71e350647`.

## Что получает человек

- Друг после Update один раз видит banner: что worfy отправляет и чего не отправляет. В Settings → Diagnostics — switch и последний отправленный файл.
- Владелец получает первые свои Report-ы. У друзей адрес пустой: banner не показан, ничего не собирается и не уходит.

## Что строить

### 1. Адрес

`src/main/insights/address.ts`: константа `INSIGHTS_URL = ''`; пустая — берётся `WORFY_INSIGHTS_URL` из `process.env`, затем из `agentEnv()` (`src/main/agent/env.ts`):
приложение, запущенное из Finder, переменных shell не видит. Только `https:`; `http:` — только для `localhost`. Адреса нет — сбор, banner, switch и отправка
выключены. Сборки `dev` и `.dirty` отправляют только на `localhost`.

### 2. Отправка

`src/main/insights/send.ts`, образец — `UpdateChecks` (`src/main/update/check.ts:101`) и client с timeout 15 s (`src/main/update/github.ts`).

1. Первая попытка через 60 s после старта, затем раз в час: есть ли закрытый день, который не отправлен. При выходе ничего не шлётся.
2. Banner ещё не показан — выход до любой сети, регистрации тоже нет.
3. Нет `insights/install.json` — `POST /v1/register`; `{ id, token }` пишется с правами 0600. ID — случайный, от Link не берётся.
4. Каждый файл `outbox/` по очереди, старые раньше: добавить `install`, проверить `reportSchema`, отправить. 200 — файл удаляется, его точное тело становится
   `insights/sent/last.json`, ответ — `insights/answers.json`.

| Ответ | Что делает worfy |
|---|---|
| Нет сети, 5xx, timeout, непонятный ответ | файл ждёт, следующая попытка через час |
| 401 | один раз забыть `install.json` и зарегистрироваться снова, не чаще раза в сутки |
| 400, 413 | файл удалён, в `app.log` строка с кодом: повтор не поможет |
| 429 | до следующего дня UTC |
| `stop: true` | отправка и сбор остановлены до сборки с другим номером |

- `User-Agent: worfy/<build>`. На `workers.dev` Cloudflare отклоняет запросы с безымянными User-Agent (ошибка 1010) до Worker-а.
- Редиректы не принимаются (`redirect: 'error'`). Token не попадает в log и в текст ошибки.
- `answers.json` хранит последний ответ: `groups`, `diagnosis`. Группы с `diagnose: true` при `diagnosis: 'server'` идут сборщику как `wantContext` (Ticket 02).
  Диагностику делает Ticket 06, toast «Fixed» — Ticket 11: они читают этот файл.

### 3. Banner

- Текст — `src/shared/insights/notice.ts`: таблица «группа полей схемы → фраза». Группы: errors, usage, code, diagnosis. Поле схемы без группы или группа без
  фразы не проходят typecheck. Слова — ровно из spec-а.
- Номер набора групп хранится в `insights/notice.json` (main, а не `localStorage`: там же проверяет отправка). Новая группа — banner ещё раз, и до его показа
  новые поля не уходят.
- Показ после старта, рядом с `worfy updated to …` (`src/renderer/update/toasts.ts:84`, `tellRestart` `:239`). В toast помещается одна строка
  (`ToastBase.text`, `src/renderer/toast/toasts.ts`), а здесь заголовок и три абзаца: свой компонент `src/renderer/insights/InsightsNotice.tsx` из `theme/kit/` и `Button`, в том же
  углу, над toast-ами. Не исчезает сам.
- «Показан» = нарисован в окне на переднем плане не меньше 3 секунд, либо нажата кнопка. Два окна — показывает одно.
- `Got it` закрывает, `Open Diagnostics` открывает Settings → Diagnostics.
- При первом показе файлы `outbox/` за прошлые дни удаляются: собранное до предупреждения не уходит.
- First run (`src/renderer/shell/FirstRun.tsx`, страница `checks`, `:101`) получает тот же текст отдельным блоком под списком. Показанный First run считается показом.
- Окно с Project-ом другой Machine говорит о своей Machine: каналы `insights.*` — `local`.

### 4. Settings → Diagnostics

`src/renderer/settings/DiagnosticsSection.tsx`, компоненты `SettingRow` и `SettingSwitch` (`controls.tsx:19`, `:43`):

- switch `Send daily reports`; под ним `Last sent: <date>` или `Nothing sent yet`; `Show what was sent` — `last.json` как есть, в окне из `theme/kit/`, с копированием;
- `Installation ID` с кнопкой копирования: его друг присылает владельцу;
- настройка — `insights: boolean`, по умолчанию `true`, `src/shared/settings/app-settings.ts:385`, `:466`, `:538`, образец — `memoryIndicator`.

Выключение останавливает сбор, диагностику и отправку, удаляет `outbox/` и `day.json`. Запрос, который уже идёт, обрывается. Включение начинает новый день.

### 5. Тексты, которые станут неправдой

`docs/features/storage-and-diagnostics.md:403` и русская страница (`:397`); Guide `src/renderer/guide/topics/the-window-and-your-data/en.json:114`, `ru.json:114`;
`docs/roadmap.md:438`; комментарии `src/main/perf/watchdog.ts:3`, `src/main/perf/cpu-profile.ts:4`, `src/main/index.ts:151`, `DiagnosticsSection.tsx:8`; текст на экране
«The logs stay on this Machine.» (`DiagnosticsSection.tsx:93`); ADR-0005 `:171`. Правда теперь такая: сами log-и остаются на машине, раз в день уходит Report.

## Чего здесь нет

- Самого адреса в коде. Его добавляет отдельный PR из одной строки после последнего ручного пункта ниже.
- Согласия с галочкой, диагностики (06, 09), toast-а «Fixed» (11), новой страницы Guide (10).

## Где в коде

- Новые: `src/main/insights/{address,send,notice}.ts`, `src/shared/insights/notice.ts`, `src/shared/ipc/insights.ts`, `src/main/ipc/insights.ts`, `src/renderer/insights/`.
- Правка: файлы из разделов 3–5, `src/main/index.ts`, `src/main/insights/{collect,index}.ts`, `src/main/settings/store.ts`, `test/unit/link-access.test.ts`, ADR-0005.
- `src/renderer/update/toasts.ts` дальше правит Ticket 11.

Windows: `agentEnv()` там читает постоянные переменные из registry; test на настоящий файл с правами 0600 — только не на Windows.

## Готово, когда

Каждый test красный без своего изменения; в «Итог» — какой mutant это показал.

- [ ] Contract test клиента с Worker-ом из Ticket-а 04 в одном процессе: register, report, ответ; `last.json` равен принятому телу байт в байт.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/insights-send.test.ts` exit 0 · mac - · 4d087f445775ee7c52a42610d7cd28bb24ddfbda
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/insights-send.test.ts --repeats 9` exit 0 · mac - · 9a0415f8ce29d85ea6e233aff6d9574ece0092a1
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/insights-send.test.ts --repeats 9` exit 0 · mac - · 89af2c9ed9085250bbaa283d68de375a3b5c5666
  - evidence: review pass · PR #3641 · - - · b4dfae37d23a0e1a7c17c5aee98f7b2ea128473f
- [ ] Contract test: до показа banner-а и при выключенном switch-е — ноль запросов, в том числе `register`.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/insights-send.test.ts` exit 0 · mac - · 4d087f445775ee7c52a42610d7cd28bb24ddfbda
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/insights-send.test.ts --repeats 9` exit 0 · mac - · 9a0415f8ce29d85ea6e233aff6d9574ece0092a1
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/insights-send.test.ts --repeats 9` exit 0 · mac - · 89af2c9ed9085250bbaa283d68de375a3b5c5666
  - evidence: review pass · PR #3641 · - - · b4dfae37d23a0e1a7c17c5aee98f7b2ea128473f
- [ ] Contract test: каждая строка таблицы ответов; token не найден в `app.log` и `last.json`.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/insights-send.test.ts` exit 0 · mac - · 4d087f445775ee7c52a42610d7cd28bb24ddfbda
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/insights-send.test.ts --repeats 9` exit 0 · mac - · 9a0415f8ce29d85ea6e233aff6d9574ece0092a1
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/insights-send.test.ts --repeats 9` exit 0 · mac - · 89af2c9ed9085250bbaa283d68de375a3b5c5666
  - evidence: review pass · PR #3641 · - - · b4dfae37d23a0e1a7c17c5aee98f7b2ea128473f
- [ ] Contract test: выключение посреди отправки — запрос оборван, `outbox/` пуст, новых файлов нет.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/insights-send.test.ts` exit 0 · mac - · 4d087f445775ee7c52a42610d7cd28bb24ddfbda
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/insights-send.test.ts --repeats 9` exit 0 · mac - · 9a0415f8ce29d85ea6e233aff6d9574ece0092a1
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/insights-send.test.ts --repeats 9` exit 0 · mac - · 89af2c9ed9085250bbaa283d68de375a3b5c5666
  - evidence: review pass · PR #3641 · - - · b4dfae37d23a0e1a7c17c5aee98f7b2ea128473f
- [ ] Unit test: пустая константа и нет переменной — выключено всё; `http://` не на `localhost` отклонён; `.dirty` на настоящий адрес не шлёт.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/insights-start.test.ts` exit 0 · mac - · 4d087f445775ee7c52a42610d7cd28bb24ddfbda
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/insights-start.test.ts --repeats 9` exit 0 · mac - · 9a0415f8ce29d85ea6e233aff6d9574ece0092a1
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/insights-start.test.ts --repeats 9` exit 0 · mac - · 89af2c9ed9085250bbaa283d68de375a3b5c5666
  - evidence: review pass · PR #3641 · - - · b4dfae37d23a0e1a7c17c5aee98f7b2ea128473f
- [ ] Unit test: файлы, собранные до первого показа, удалены и не отправлены.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/insights-send.test.ts` exit 0 · mac - · 4d087f445775ee7c52a42610d7cd28bb24ddfbda
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/insights-send.test.ts --repeats 9` exit 0 · mac - · 9a0415f8ce29d85ea6e233aff6d9574ece0092a1
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/insights-send.test.ts --repeats 9` exit 0 · mac - · 89af2c9ed9085250bbaa283d68de375a3b5c5666
  - evidence: review pass · PR #3641 · - - · b4dfae37d23a0e1a7c17c5aee98f7b2ea128473f
- [ ] Typecheck test: новая группа полей без фразы не компилируется.
  - evidence: test-run pass · `tsc --noEmit` of TypeScript 7 over tsconfig.node, web, test.node and test.web, exit 0 · mac - · 4d087f445775ee7c52a42610d7cd28bb24ddfbda
  - evidence: test-run pass · `tsc --noEmit` of TypeScript 7 over tsconfig.node, web, test.node and test.web, exit 0 · mac - · 9a0415f8ce29d85ea6e233aff6d9574ece0092a1
  - evidence: test-run pass · `tsc --noEmit` of TypeScript 7 over tsconfig.node, web, test.node and test.web, exit 0 · mac - · 89af2c9ed9085250bbaa283d68de375a3b5c5666
  - evidence: review pass · PR #3641 · - - · b4dfae37d23a0e1a7c17c5aee98f7b2ea128473f
- [ ] Component test: banner показан один раз на два окна; новая группа показывает его снова; `Open Diagnostics` открывает раздел; First run содержит тот же текст.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/insights-notice.test.tsx` exit 0 · mac - · 4d087f445775ee7c52a42610d7cd28bb24ddfbda
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/insights-notice.test.tsx --repeats 9` exit 0 · mac - · 9a0415f8ce29d85ea6e233aff6d9574ece0092a1
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/insights-notice.test.tsx --repeats 9` exit 0 · mac - · 89af2c9ed9085250bbaa283d68de375a3b5c5666
  - evidence: review pass · PR #3641 · - - · b4dfae37d23a0e1a7c17c5aee98f7b2ea128473f
- [ ] Снимки banner-а, First run и Diagnostics: обе темы, широкое и узкое окно; отступы посмотрены.
  - evidence: review pass · PR #3641 · - - · b4dfae37d23a0e1a7c17c5aee98f7b2ea128473f
- [ ] `grep` по «never sent», «nothing is sent», «ничего не отправляется», «stay on this Machine» — ни одной неверной строки; вывод в PR.
  - evidence: commit pass · worfy-insights/05: the documents and the Guide say what leaves the computer · - - · 4d087f445775ee7c52a42610d7cd28bb24ddfbda
  - evidence: commit pass · worfy-insights/05: the pages, the Guide and the ADRs say what goes and what holds · - - · 9a0415f8ce29d85ea6e233aff6d9574ece0092a1
  - evidence: commit pass · worfy-insights/05: Reports go when the names cannot be read, without their texts, and the rest of the second review · - - · 89af2c9ed9085250bbaa283d68de375a3b5c5666
  - evidence: review pass · PR #3641 · - - · b4dfae37d23a0e1a7c17c5aee98f7b2ea128473f
- [ ] (вручную) Сделай: задай `WORFY_INSIGHTS_URL`, перезапусти worfy, 7 дней раз в день читай свой Report (`Show what was sent`) → Должно быть: нет имён, путей и чужого
  текста. Тогда разреши PR с адресом и отметь свою установку знакомой.
  - needs: mac stable
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0.
  - evidence: review pass · PR #3641 · - - · b4dfae37d23a0e1a7c17c5aee98f7b2ea128473f
- [ ] `ci-ok` зелёный на head PR.

## Итог

worfy умеет отправлять Report раз в день: сначала предупреждает человека, потом считает и отправляет. У друзей ничего не изменилось: константа адреса пустая, без
адреса нет ни notice-а, ни счёта, ни запроса. В Settings → Diagnostics switch у них выключен, не нажимается и говорит почему. С `WORFY_INSIGHTS_URL` работает всё: notice или
First run, switch, `Last report`, `Show what was sent`, `Installation ID`.

Код: `src/main/insights/service.ts` решает, считать ли и отправлять ли; `send.ts` знает сервер; `address.ts` — адрес; `src/shared/insights/notice.ts` — слова и группы;
`src/renderer/insights/` — notice, блок в First run, строки Settings. Состояние — поправка к ADR-0005 от 2026-12-29. qmd по теме нашёл только spec, ADR-0130, ADR-0005 и
Ticket-ы 04 и 05; решений, которые меняли бы план, нет.

**Что берут следующие Ticket-ы**

- 06 и 09: `wantContext()` в `service.ts` — fingerprint-ы, для которых сервер просит строки log-а. Последний ответ — `answers.json`: `{ v, at, build, answer }`.
- 11: toast «Fixed» читает `answer.groups` из того же файла.
- PR с адресом: одна строка, `INSIGHTS_URL` в `address.ts`. Test в `insights-start.test.ts` держит её пустой, его меняют вместе с ней.

**Где отступлено от Ticket-а, и почему**

- До предупреждения worfy не считает вообще. Ticket разрешал собирать и потом удалять; не считать проще и честнее. Удаление при первом показе осталось для файлов прежних сборок.
- `notice.json` хранит имена групп, а не номер набора: номер надо не забыть увеличить, а новое имя код замечает сам. Пока о новой группе не сказано, не уходит и не
  считается ничего, а не только новые поля: резать Report на части негде.
- Включение посреди дня начинает счёт с этой минуты: у дня есть `since`. Процессы, блокировки, строки log-а вокруг ошибки и PR, слитые раньше, пропускаются. Иначе log-и, которые
  пишутся всегда, вернули бы в Report время, когда switch был выключен.
- Новый файл `sending.json`: пауза после 429 и «раз в сутки» после 401 переживают перезапуск.
- Регистрация — только когда есть что отправлять.
- `stop` останавливает счёт, но собранное не удаляет: удаляет только switch.
- `http:` принимается для `localhost`, `127.0.0.1` и `[::1]`: все три — этот же компьютер. Адрес с именем и паролем отклонён.
- Нечитаемое значение `insights` в `app-settings.json` читается как «выключено».
- Слова notice-а — не из spec-а: их изменило решение после review, см. ниже.
- Notice ждёт First run. Между окнами судит main: показывает первое на переднем плане; если его закрыли раньше трёх секунд, notice получит другое. First run, закрытый по Esc раньше
  трёх секунд, показом не считается.
- Блок в First run стоит между списком и кнопками, а не внутри списка: внутри он ушёл бы за край прокрутки, и человек его бы не увидел.
- `Show what was sent` показывает JSON по строкам, `Copy` даёт точные байты.

**Какой mutant что показал.** 21 mutant, все красные.

| Пункт | Mutant | Красный test |
|---|---|---|
| 1 | `last.json` — другой текст; редиректы принимаются | `insights-send` |
| 2 | `runs()` не спрашивает о предупреждении; не спрашивает о switch-е; хватает одной группы | `insights-send` |
| 3 | 429 без паузы; 401 регистрирует каждый раз; `stop` не действует | `insights-send` |
| 4 | запрос не обрывается; запись после обрыва; выключение ничего не удаляет | `insights-send` |
| 5 | `http:` куда угодно; `.dirty` шлёт на настоящий адрес | `insights-start` |
| 6 | собранное до предупреждения остаётся | `insights-send` |
| 7 | поле или фраза необязательны в типе | `types.sh`: лишний `@ts-expect-error` |
| 8 | notice в двух окнах; время на заднем плане считается; `Open Diagnostics` ничего не открывает; в First run нет текста | `insights-notice` |
| `since` | процессы до включения; блокировки до включения | `insights-collect` |

**Снимки.** В первом круге снято 20, посмотрено 9, а не все, как здесь было сказано. После правки слов notice, First run и Diagnostics сняты заново: обе темы, 1280 и
640 px, 12 снимков, посмотрен каждый. Отступы ровные, слова не обрезаны. Окно с последним Report-ом посмотрено в первом круге на двух снимках из четырёх (тёмный широкий,
светлый узкий), Diagnostics без адреса — на одном; их заново не снимали.

**Тексты.** `grep` из пункта 10 по `docs/` и `src/` прочитан целиком. Неверными были строки о log-ах в `docs/features/storage-and-diagnostics.md`, Guide, `docs/roadmap.md`, ADR-0005 и
`DiagnosticsSection.tsx`; они исправлены. Остальные найденные строки говорят о другом: о сообщениях агенту, черновиках, Linked machine.

**Известное**

- Notice не говорит, какая группа новая: это придёт с Ticket-ом 06.
- Notice не называет Claude Code и Codex: в Report-е есть, какие из них стоят на компьютере. Это сказано в `docs/features/storage-and-diagnostics.md`.
- Если switch выключили, когда сервер уже принял запрос, этот Report у сервера остался.

**После review (круг 1)**

Review: REJECTED, `high`, два reviewer-а. Сделаны все пункты, ни один не оказался большим.

- **Отказ не теряется.** `notice.json` хранит `refused: true`. Пока он стоит, Report-ы выключены и switch показывает «выключено», что бы ни говорили настройки. Снимает его
  только нажатый switch, новый канал `insights.turn`; Assistant-у он закрыт. `appSettings.set { insights: true }` от Assistant-а отклоняется с причиной, а выключение им
  не имеет Undo: иначе Undo сделал бы вид, что включил. Отказ, сделанный мимо switch-а, хранится так же.
- **Строки log-а вокруг ошибки** чистятся и хранятся вместе со счётом (`context` в `day.json`), только для fingerprint-ов, о которых спросил сервер. Сырой `app.log` не читается.
  Цена: строки есть у ошибки, которая случилась снова после ответа сервера и в этом запуске; строки после ошибки — только из той же минуты.
- **Перед отправкой** тексты чистятся ещё раз, по именам, известным сейчас, потом прячутся имена connector-ов, потом Report укорачивается до 64 KB. Что бывает, когда имена не прочитались, — в круге 2.
- **Имена connector-ов: место готово, функции ещё нет.** Её даёт `worfy-polish/586`, который в review. `read()` в `send.ts` зовёт `withoutConnectors` перед `fitted()`; его передаёт
  `src/main/insights/index.ts`, строка `withoutConnectors: (report) => report,`. При сборке пачки она становится
  `withoutConnectors: (report) => withoutConnectorNames(report, connectorNames()),`, и в import из `./clean` добавляется имя. До этого имена connector-ов в Report-е не прячутся.
- **Notice**: три коротких абзаца; названы сборка, система, случайный ID, ветки и Ticket-ы; о поиске причины моделью ничего. Группы: `errors`, `usage`, `code`, `about`; `diagnosis`
  добавит Ticket 06 вместе с таблицей полей, и notice придёт снова.
- **Notice между окнами**: окно, которое ушло назад раньше трёх секунд, отдаёт его; фокус проверяется каждые полсекунды, а не только по событиям; предупреждение не записалось на
  диск — notice вернётся, когда окно снова выйдет вперёд.
- **Сервер**: незнакомое поле ответа пропускается; время регистрации пишется до запроса, поэтому полный диск не регистрирует каждый час; после 400 и 413 Settings называет день и код.
- **Выключение** удаляет и `.tmp`, и `.unreadable-…`, каждый файл отдельно; что не удалилось, в этом запуске не отправляется. `stop` останавливает и счёт влитых строк.
- `since` и `upTo` из будущего возвращаются к текущему времени. Сборка без commit-а в версии шлёт только на этот же компьютер.
- **Тексты**: какие из Claude Code и Codex стоят, а не их версии; из `main-thread.log` — метка, число и самый долгий, из `renderer-frames.log` ничего; 0600 не на Windows.
  Поправки — ADR-0005 и ADR-0130.

36 mutant-ов этих правок, все красные: отказ (4), удаление (3), строки log-а (4), часы (2), `stop` (1), регистрация (3), очистка и connector-ы (5), отклонённый Report (2),
поля ответа (2), сборка без commit-а (1), notice между окнами (7), Assistant (2).

**После review (круг 2)**

Review: REJECTED, девять пунктов. Сделаны все; каждый test сначала был красным.

- **Один сломанный Project больше не держит Report-ы.** Report, в котором нет текстов из log-а, уходит сразу и имён не спрашивает. Report с текстами ждёт имён до суток с момента,
  когда записан его файл, и уходит без них: `template` — `<not cleaned>`, `examples` пуст, `context` нет. Остаются fingerprint, метка, функции worfy и числа. Текст, не очищенный
  по всем именам, не уходит никогда. То же, когда не прочитались имена connector-ов. git спрашивают один раз на все файлы, и только если есть что чистить.
- **Settings** пишет под «Last sent», что последний Report ушёл без текстов ошибок, пока он последний (`withoutTexts` в `sending.json` и в `insights.state`); причина — в `app.log`.
- **Frame-ы worfy** (`out/…`, `src/…` со строкой и колонкой) переживают вторую очистку. Правило одно, `frameOfWorfy()` в `clean.ts`: первая очистка требует перед ним папку worfy,
  вторая (`clean(text, true)`) принимает и без неё, потому что первая её уже сняла.
- **Template** чистится так же строго, как примеры. **Имя, которое разрезал предел в 300 символов**, узнаётся по началу: `withoutCutName()` отрезает его с конца текста, и только у
  текста, который упёрся в предел.
- **Выключение.** `day.json`, который не удалось удалить, удаляют снова до нового счёта; пока он на месте, счёт не начинается. Нечитаемый `notice.json` — отказ на этот запуск: файл не
  трогают, но ждущие Report-ы удаляются, как при любом отказе. Отказ записан, а настройки нет — ошибки человек не видит; не записано ни то ни другое — видит.
- **Документы** говорят, когда уходит строка прошлого запуска, и называют число веток и Ticket-ов и число записей без метки.
- **Не сделано, по решению:** потерянный ответ на регистрацию. Одной строкой его не отличить от «нет сети», и worfy без сети в первый час ждал бы сутки.

30 mutant-ов этих правок и 8 из круга 1, чей код переехал, — все красные: ожидание имён и Report без текстов (13), frame-ы (2), template и разрезанное имя (5), удаление перед счётом (2),
`notice.json` и настройки (6), Settings (2). Два сначала выжили: git спрашивали для каждого файла — test дополнен вторым ждущим Report-ом; слова самого worfy — код упрощён.

**Не проверено**

- Полный `pnpm test`, `pnpm lint` целиком, `pnpm typecheck` (TypeScript 6), gate fast, e2e и Windows не запускались: их запускает CI. Типы проверены TypeScript 7 по всем четырём
  tsconfig, eslint — по изменённым файлам. В настоящем приложении с настоящим адресом отправку не запускали.
