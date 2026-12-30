# 12: Вид с аналитикой недели в самой worfy

Type: task
Status: done 2026-12-30T19:33Z
PR: #3688
Blocked by: 08
Source: [spec.md](../spec.md), «Решено владельцем» 2026-12-29; «Digest и Promise»

Кто: агент. Глубина review — `medium`. Вид экрана выбирает владелец из трёх вариантов: это первый настоящий набор `/worfy:variants` (`worfy-variants/08`). Набор делает
Orchestrator до начала Ticket-а; выбранное записывается сюда.

**Владелец выбрал 2026-12-30 вариант «B · Areas» целиком, без смеси.** Все шесть частей видны сразу: Week сверху во всю ширину, под ней по две области в ряд — Errors и Promises, Usage и Totals, внизу во всю ширину Details
того, что выбрано выше. Каждая область прокручивается сама, страница нет. Числа набора выдуманные (`test/fixtures/insights/week.json`): настоящих нет, пока сервер не развёрнут.
Страница набора — картинка и список требований; экран пишется заново на компонентах worfy.
Части: Week, Errors, Promises, Usage, Totals, Details.

## Что получает человек

Владелец: отдельный вид рядом с Acceptance и Pull requests — что ломается, чем пользуются, сколько кода слито, что дали новые Feature. Можно листать недели.
Друзья: ничего. Без ключа вида нет ни в переключателе видов, ни в Command palette, ни у Assistant-а.

## Что строить

1. **Ключ.** Settings → Diagnostics → «Owner key»: поле, куда владелец вставляет ключ сервера, видно после команды «Show weekly analytics» в Command palette. Хранится только на этой Machine,
   в своём `FileSecretStore` (0600), как остальные ключи worfy (ADR-0052, ADR-0111); в окно, log, Report и Assistant не попадает. «Remove» убирает и ключ, и вид.
2. **Чтение.** `src/main/insights/week/`: `GET /v1/week` из main, схема `src/shared/insights/week.ts`. Прошлые недели хранятся на диске, поэтому без сети видна последняя прочитанная, с её датой.
   401 — «The key does not fit», вид остаётся. Сервер новее схемы — незнакомые поля пропускаются.
3. **Экран.** Feature с нулём в `used` — «кто-то пользовался один день», а не «никто»: на карточках набора это не показано. Разделы: Errors, Features, Code, Promises, Diagnoses, Server. Шаблон ошибки — plain text. Номер issue ведёт в приватный репозиторий. Предложение по Promise показано словами;
   решает владелец, экран ничего не меняет.
4. Вид есть только в окне своей Machine: через Link он не открывается.

## Чего здесь нет

- Графиков по месяцам, выгрузки, уведомления по понедельникам.

## Где в коде

- `src/main/insights/week/`, `src/main/ipc/` (новый handler), `src/shared/ipc/`, `src/renderer/insights/week/`, переключатель видов, `src/renderer/settings/DiagnosticsSection.tsx`,
  `src/main/assistant/calls/{effects,outcomes,closed}.ts`, `docs/features/storage-and-diagnostics.md` и русская страница, ADR-0005 (новые файлы).

## Готово, когда

- [ ] Unit test: без ключа вида нет в трёх местах; ключ добавлен — есть; удалён — нет, и файлов недели тоже.
  - evidence: test-run pass · `WORFY_TEST_TIMEOUT_SCALE=6 node scripts/vitest-electron.mjs test/contract/insights-week-read.test.ts test/unit/insights-week-view.test.tsx test/contract/insights-week.test.ts --repeats 9` exit 0 · mac - · 86dd6cf1d56fe90ca2fbbe8fa7aab53d68eff750
  - evidence: test-run pass · `WORFY_TEST_TIMEOUT_SCALE=6 node scripts/vitest-electron.mjs test/contract/insights-week-read.test.ts test/unit/insights-week-view.test.tsx test/contract/insights-week.test.ts` exit 0 · mac - · 61664d06ceb1b756968bf5dbf83a9decdb6cfaaa
  - evidence: review pass · PR #3687 · - - · 7d806e139e6f2273190005fd9eca0cf2a7c6a9c3
- [ ] Contract test: 401, нет сети, ответ новее схемы, пустая неделя; ключа нет в log-е, Report-е и ответах каналов.
  - evidence: test-run pass · `WORFY_TEST_TIMEOUT_SCALE=6 node scripts/vitest-electron.mjs test/contract/insights-week-read.test.ts test/unit/insights-week-view.test.tsx test/contract/insights-week.test.ts --repeats 9` exit 0 · mac - · 86dd6cf1d56fe90ca2fbbe8fa7aab53d68eff750
  - evidence: test-run pass · `WORFY_TEST_TIMEOUT_SCALE=6 node scripts/vitest-electron.mjs test/contract/insights-week-read.test.ts test/unit/insights-week-view.test.tsx test/contract/insights-week.test.ts` exit 0 · mac - · 61664d06ceb1b756968bf5dbf83a9decdb6cfaaa
  - evidence: review pass · PR #3687 · - - · 7d806e139e6f2273190005fd9eca0cf2a7c6a9c3
- [ ] Contract test: канал закрыт для Linked machine и Assistant-а.
  - evidence: test-run pass · `WORFY_TEST_TIMEOUT_SCALE=6 node scripts/vitest-electron.mjs test/contract/insights-week-read.test.ts test/unit/insights-week-view.test.tsx test/contract/insights-week.test.ts --repeats 9` exit 0 · mac - · 86dd6cf1d56fe90ca2fbbe8fa7aab53d68eff750
  - evidence: test-run pass · `WORFY_TEST_TIMEOUT_SCALE=6 node scripts/vitest-electron.mjs test/unit/link-access.test.ts test/unit/assistant-calls-catalog.test.ts` exit 0 · mac - · 86dd6cf1d56fe90ca2fbbe8fa7aab53d68eff750
  - evidence: test-run pass · `WORFY_TEST_TIMEOUT_SCALE=6 node scripts/vitest-electron.mjs test/unit/link-access.test.ts test/unit/assistant-calls-catalog.test.ts test/contract/feature-pages-in-build.test.ts` exit 0 · mac - · 61664d06ceb1b756968bf5dbf83a9decdb6cfaaa
  - evidence: review pass · PR #3687 · - - · 7d806e139e6f2273190005fd9eca0cf2a7c6a9c3
- [ ] Снимки 900 и 1440 px в обеих темах: полная неделя, пустая, без сети.
  - evidence: review pass · PR #3687 · - - · 7d806e139e6f2273190005fd9eca0cf2a7c6a9c3
- [ ] (вручную) Сделай: вставь ключ и открой вид → Должно быть: числа последней недели, те же, что отдаёт сервер.
  - needs: mac stable
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0. `ci-ok` зелёный на head PR.
  - evidence: review pass · PR #3687 · - - · 7d806e139e6f2273190005fd9eca0cf2a7c6a9c3

## Итог

Владелец один раз вставляет ключ сервера, и рядом с Pull requests и Acceptance появляется кнопка «Analytics»: какие ошибки у людей, чем пользуются, сколько кода слито, что стало с обещаниями новых Feature.
Недели листаются кнопками, старые — списком. Без сети видны числа, прочитанные последними, с их датой. У друзей не меняется ничего. Адреса сервера в сборке ещё нет: до него вид говорит, что сервер не настроен.

Код: `src/main/insights/week/weeks.ts` — ключ и недели на диске, `read.ts` — запрос, `src/main/ipc/insights-week.ts` — каналы, `src/renderer/insights/week/` — вид и поле ключа. qmd нашёл этот Ticket, Ticket 08,
решение владельца от 2026-12-29 и довод против safeStorage; решений, которые меняли бы план, больше нет.

**Отличается от плана, решено с Orchestrator-ом**

- **Ключ лежит в `FileSecretStore` (`<папка данных>/insights/week/key.json`, 0600), а не в safeStorage**, как стояло в пункте 1: подпись worfy меняется с каждой сборкой, и macOS спрашивала бы доступ к Keychain после
  каждого Update (ADR-0052, ADR-0111 пункт 3). Слово в пункте 1 исправлено.
- **Шаг вне списка файлов: в ответе недели есть необязательное поле `repo`** (`insights-server/src/index.ts`, `src/shared/insights/week.ts`). Без него вид не знал бы, в каком репозитории issue. Сервер берёт имя
  из `GITHUB_REPO` и отдаёт только с ключом владельца. worfy принимает только `owner/name` из символов GitHub и собирает адрес сам; иначе номер стоит без ссылки.
- **Вид описан в `insights-server/README.md`, а не на страницах `docs/features`**, как стояло в «Где в коде»: те страницы лежат в каждой сборке, и `features_search` читает их Assistant-у любого человека. Test ищет вид
  по этим страницам и ничего не находит (`test/contract/feature-pages-in-build.test.ts`).

**Решения, которых в Ticket-е не было**

- **`worfy_find` не называет `insights.week.*`** (`closed.ts`, `catalog.ts`): остальные закрытые функции он показывает с причиной, и Assistant друга рассказал бы о виде.
- **Кнопка не входит в layout View button-ов.** Его хранят настройки каждого человека, и их читает Assistant. Место постоянное: последняя на rail, без rail — последняя в header-е.
- **Команду без ключа находит только её полное имя**: `Show weekly analytics`. Она открывает Settings на поле ключа; поле видно, пока Settings открыты.
- **«Remove» закрывает вид во всех окнах** и удаляет папку целиком. Esc и «Back» из другого вида после этого ведут на Canvas. Ответ, который пришёл после удаления или смены ключа, не записывается.
- **Ключом считается любой текст от 32 печатных знаков без пробелов**: сервер требует того же. Не принятый текст в ошибке не повторяется.
- **Нуль в `used`** — «Used on one day at most»; «Nobody used» — отдельный список.
- **«Последняя неделя» спрашивается без имени**, пока не нажата другая: в понедельник вид сам перейдёт на новую. Нажатая неделя остаётся, пока не нажмут другую, и после «Read again» тоже. Кнопка есть и у последней
  недели, которую расписание сервера ещё не посчитало (понедельник до 06:07 UTC). Идущая неделя названа словами, как в варианте: «W08 is not over yet».
- **Хранится 26 недель.** Вид уже 640 px ставит области одну под другой, Details остаются внизу. Уже 840 px кнопки недель стоят отдельной строкой.
- **Фокус в Settings:** после «Save» — в поле, после «Remove» — на следующей строке раздела. Для этого у общего `src/renderer/theme/kept-focus.ts` появился признак `afterClick`.
- Вместо «Offline» из варианта стоит «Read again»: та кнопка была только для показа.

**Mutant-ы:** 23, все красные. Main и контракт (13): числа пропадают при 401, Remove оставляет числа, поздний ответ записан, любой текст — ключ, нет предела в 26 недель, идущая неделя как последняя, 401 как прочие ответы,
причина отказа в log-е, redirect, незнакомое поле — ошибка, канал открыт Linked machine, открыт Assistant-у, отказ цитирует ключ. Вид (10): кнопка, строка и поле без ключа, вид остаётся без ключа, числа остаются в окне,
вид в окне Linked machine, нуль как «никто», старый ответ поверх нового, нет даты старых чисел, кнопку можно тащить.

**Снимки** смотрел сам: полная неделя, пустая и без сети — 900 и 1440 px, обе темы, все двенадцать; ключ не подошёл, Settings без ключа и с ключом — по одному или два. Это HTML настоящего `AppShell` с настоящими стилями в
Chrome и выдуманными числами, не снимок приложения. По ним исправлены рамки строк, полоса под Details в узком окне и теснота у поля ключа. В репозиторий не положены: их ещё не смотрел человек.

**Проверено перед PR:** gate fast зелёный — это полные `pnpm lint`, `pnpm typecheck` и `pnpm test`.

**После первого review (PR #3687, семь замечаний) исправлено:** кнопка самой новой недели открывала другую неделю; вид был описан в `docs/features`; Esc после «Remove» вёл в пустой вид; «Read again» закрывала кнопки недель
от 640 до 680 px; неделя для сравнения, не прочитанная один раз, больше не спрашивалась; фокус после «Save» и «Remove»; «he» в комментариях. Новые test-ы на прежнем коде красные. Место «Read again» измерено в Chrome на каждой
ширине вида от 380 до 1300 px, с самым длинным названием недели тоже: ничего не закрыто; на прежних стилях то же измерение находит наложение. После этих правок gate fast не запускали, только изменённые test-ы, типы и eslint.

**Не проверено.** e2e, Windows и `ci-ok`: их запускает CI. С настоящим сервером и в настоящем приложении вид не открывали.
