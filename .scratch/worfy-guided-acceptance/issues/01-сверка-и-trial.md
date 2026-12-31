# 01: Сверка с test-ами и trial на десяти настоящих проверках

Type: task
Status: open
Blocked by: —
Source: [spec.md](../spec.md), «Ticket 01, шаг 1 — сверка», «Шаг 2 — trial», «Шаг 3 — сравнение», «Стоп»; «Чего мы не знаем»; «Не проверено»

Кто: агент готовит, владелец проходит пятнадцать проверок. Кода приложения нет, только docs PR. Глубина review — `low`: один reviewer сверяет, что
названный test правда проверяет шаги пункта. Номера строк — по main `71e350647`.

## Что получает человек

Ответ, нужен ли этот Epic дальше. Попутно из очереди уходят пункты, которые test-ы уже доказали.

## Что строить

### 1. Сверка 48 пунктов «экран worfy, хватит выдуманных данных»

Списка в spec-е нет, вот он: Epic без приставки `worfy-`, номер Ticket-а, точка, номер пункта. `*` — пункт из приёмок 23 Epic-ов, их 12.

acceptance 10.3*, 10.4*, 10.5* · agent-activity 11.4* · agent-turn 03.4, 05.4, 13.2*, 13.3* · auth-check 10.2, 10.3, 10.4, 10.34 · dev-speed 11.4 ·
epic-overview 15.2* · habits 04.7, 10.2 · harness-guarantees 13.7* · polish 08.5, 13.5, 75.9, 75.10, 180.3, 189.5, 191.3, 201.4, 206.5, 208.6, 220.6, 221.6,
222.4, 371.9, 372.8 · pr-review 13.9* · product-session 26.5, 26.6, 27.6, 32.8 · profile-proposal 04.5 · prompt-privacy 09.6 · resource-planner 12.4 ·
results 02.4, 02.5, 11.5* · throughput 41.8 · ticket-path 08.4* · ui 03.4, 03.8 · update 12.5

У каждого один исход:

| Исход | Когда | Что сделать |
|---|---|---|
| Доказан | test проходит те же шаги и проверяет то же «Должно быть» | Delegated check по правилу 2026-12-09, с `файл:строка` test-а; `needs: mac stable` → `mac`, как в `37134de36` |
| Глаза | test не видит главного: вид, удобство, понятность | одна фраза, чего test не видит |
| Не этот вид | выдуманных данных не хватит | верный вид из таблицы spec-а |

Третьего исхода в spec-е нет, но он нужен. По тексту сюда просятся `ui` 03.8 и `results` 02.4 (Windows), `results` 02.5 и `pr-review` 13.9 (решения),
`product-session` 32.8 (настоящий Haiku), `ticket-path` 08.4 (час работы), `update` 12.5 (настоящий Update).

- Test запускается на текущем main; exit code — в строке доказательства. Прочитать test мало.
- Упавший test или пункт, который на деле не выполнен, Delegated check не получает: это находка, она идёт в «Итог».
- Пункт с последней строкой `fail` (`resource-planner` 12.4) пропускается: его ведёт rework.

**Ticket 06 строится, если исход «Глаза» у десяти пунктов или больше.** Число — в «Итог» и в строку Ticket-а 06.

### 2. Десять recipe-ов руками

Четыре решения, две картинки, четыре экрана с исходом «Глаза». Экранов меньше четырёх — вместо них решения. Форма — пример из spec-а; файлы кладутся в
`trial/` этого Epic-а, а не в `checks/`: формат закрепит Ticket 02. «Экран Sitting-а» здесь — HTML-страница `trial/index.html`, которую агент собрал из
прототипа и этих recipe-ов.

- **Решения.** Готовый запас — `auth-check` 10.52–10.59: восемь «Подтверди решение без владельца», у каждого уже есть ссылка на раздел.
- **Картинки.** Готовых почти нет: у `guide-refresh` (25 пунктов из 31) и у `terminal-ssh` папки `evidence/` не существует. Снимки light и dark делает
  агент своей сборкой, `test/e2e/evidence-capture.ts`, потом `evidence-check`.
- **Экраны.** Вторая копия worfy из копии папки приложения по другому пути: Update там выключен сам (`src/main/update/stable-copy.ts:54-61`). Набор переменных —
  как у e2e (`test/e2e/launch-env.ts:80-121`), но для упакованной сборки: `WORFY_DATA_DIR`, `WORFY_CLAUDE_HOME` и `CODEX_HOME` временные, `WORFY_AGENT=fake`,
  `WORFY_AGENT_SCRIPTS`, `WORFY_CODEX=absent`, `WORFY_GH` и `WORFY_TAILSCALE` — полный путь к файлу, которого нет, `WORFY_LINK_HOST=127.0.0.1`,
  `WORFY_LINK_BONJOUR=0`. Окружение агента (`CLAUDECODE`, `CLAUDE_CODE_*`, токены) в копию не идёт.
- Так запускали Stable copy 2026-11-07 для `worfy-autopilot-queue` 20, 22 сцены: способ рабочий. Не проверены Link, уведомления и Keychain: записать,
  что копия спросила и что показала.
- **Проверь первым:** во время работы копии commit настоящей Stable copy, её `limits.json` и список Project-ов не изменились.

### 3. Сравнение

- Пятнадцать проверок: десять новым способом и пять похожих сегодняшним (два решения, одна картинка, два экрана). Порядок чередуется и записан заранее.
- Время — от «начал» до ответа, пишет агент по словам владельца. Ответы настоящие: они уходят через `owner-check`, как обычно.
- В «Итог»: таблица из пятнадцати строк (пункт, способ, открылось ли с первого раза, секунды, ответ), медианы, что мешало.

**Стоп** — с первого раза открылось меньше семи из десяти, или медиана новым способом не меньше сегодняшней. Тогда Ticket-ы 02–07 не начинаются, вопрос
владельцу. Ticket 08 от этого не зависит.

Через неделю те же recipe-ы открываются ещё раз на новом main. Число сломанных дописывается в «Итог». Сломан каждый второй или больше — это вопрос владельцу
до Ticket-а 05. Ticket 02 недели не ждёт.

## Чего здесь нет

- Формата и `check-recipe` — Ticket 02. Экрана в приложении — 03. Правки чужих пунктов сверх строки доказательства и `needs:`.
- 89 пунктов с меткой `(manual)`: их никто не сортировал, и этот Ticket не сортирует.

## Где в коде

- `.scratch/worfy-*/issues/` — строки доказательств; `.scratch/worfy-guided-acceptance/trial/` (новая)
- Только читать: `test/e2e/`, `test/unit/`, `test/contract/`, `test/e2e/launch-env.ts`, `src/main/program.ts:94`, `src/main/vendors/codex/launch.ts:28`

## Готово, когда

- [ ] У каждого из 48 пунктов один исход; у «Доказан» — test и exit code; сумма исходов 48.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` over the 22 files named in the result section exit 0 (51 files, 1940 passed); e2e read, green in run 52197535365 · mac - · 17d05410052bbe5f0bfd700a0b338d8c65f0fafe
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/health-github-access.test.ts test/unit/health-rail-button.test.tsx test/unit/settings-health.test.tsx test/contract/asks-hub.test.ts test/unit/show-archived-node.test.tsx` exit 0 · mac - · 9578d387d93a7c02c9899df4f413c0ffda89ef66
  - evidence: review pass · PR #3557 · - - · 7e6258360c19cfde203882105805b4e21e7c3f9d
- [ ] В «Итоге» число пунктов «Глаза» и решение по Ticket-у 06: строится или нет.
  - evidence: commit pass · worfy-guided-acceptance/01: 48 manual checks compared with the tests, ten check recipes for the trial · - - · 24ae9f7122f70b1b5b1b6949d7e715e75214d2fa
  - evidence: review pass · PR #3557 · - - · 7e6258360c19cfde203882105805b4e21e7c3f9d
- [ ] `ticket evidence` пишет строки, `needs:` изменён только у «Доказан»; `evidence-check --changed` — exit 0.
  - evidence: review pass · PR #3557 · - - · 7e6258360c19cfde203882105805b4e21e7c3f9d
- [ ] Десять recipe-ов лежат в `trial/`; каждый агент открыл сам до владельца.
  - evidence: screenshot pass · `../trial/pictures/guide-integrations-en-light.jpg` · mac dev · 24ae9f7122f70b1b5b1b6949d7e715e75214d2fa · scrub: 2026-12-28
  - evidence: screenshot pass · `../trial/pictures/guide-integrations-en-dark.jpg` · mac dev · 24ae9f7122f70b1b5b1b6949d7e715e75214d2fa · scrub: 2026-12-28
  - evidence: screenshot pass · `../trial/pictures/guide-integrations-ru-light.jpg` · mac dev · 24ae9f7122f70b1b5b1b6949d7e715e75214d2fa · scrub: 2026-12-28
  - evidence: screenshot pass · `../trial/pictures/guide-integrations-ru-dark.jpg` · mac dev · 24ae9f7122f70b1b5b1b6949d7e715e75214d2fa · scrub: 2026-12-28
  - evidence: screenshot pass · `../trial/pictures/guide-vendors-en-light.jpg` · mac dev · 24ae9f7122f70b1b5b1b6949d7e715e75214d2fa · scrub: 2026-12-28
  - evidence: screenshot pass · `../trial/pictures/guide-vendors-en-dark.jpg` · mac dev · 24ae9f7122f70b1b5b1b6949d7e715e75214d2fa · scrub: 2026-12-28
  - evidence: screenshot pass · `../trial/pictures/guide-vendors-ru-light.jpg` · mac dev · 24ae9f7122f70b1b5b1b6949d7e715e75214d2fa · scrub: 2026-12-28
  - evidence: screenshot pass · `../trial/pictures/guide-vendors-ru-dark.jpg` · mac dev · 24ae9f7122f70b1b5b1b6949d7e715e75214d2fa · scrub: 2026-12-28
  - evidence: review pass · PR #3557 · - - · 7e6258360c19cfde203882105805b4e21e7c3f9d
- [ ] Commit настоящей Stable copy, её Limits и список Project-ов до и после работы копии одинаковы; вывод — в «Итоге».
  - evidence: review pass · PR #3557 · - - · 7e6258360c19cfde203882105805b4e21e7c3f9d
- [ ] (вручную) Сделай: пройди пятнадцать проверок в порядке списка → Должно быть: у каждой твой ответ, и в конце ты говоришь, какой способ
      удобнее и почему.
  - needs: mac stable
- [ ] Таблица и медианы — в «Итоге»; решение «дальше» или «стоп» названо по порогу, а не по впечатлению.
  - evidence: review pass · PR #3557 · - - · 7e6258360c19cfde203882105805b4e21e7c3f9d
- [ ] Повтор через неделю: число открывшихся из десяти — в «Итоге».
- [ ] `ci-ok` зелёный на head docs PR.

## Итог

Состояние на 2026-12-28: сверка сделана, recipe-ы и страница готовы, trial с владельцем не начат. База — `17d054100` (кандидат batch 58, в main его ещё не было).

### 1. Сверка: 9 + 15 + 24 = 48

**Правило для «Доказан»:** названный test показывает ровно то, что написано в «Должно быть», и в том же состоянии. Вид и указатель, проверенные чтением текста CSS или с
выдуманными размерами в jsdom, — это «Глаза».

**Доказан — 9.** Строка доказательства стоит под каждым пунктом, `needs:` там теперь `mac`. Проверял агент, не владелец, и это написано в строке. Unit и
contract — `node scripts/vitest-electron.mjs` на `17d054100`: exit 0, 51 файл, 1940 passed, 8 skipped (среди них 22 названных файла). e2e агент не запускал: прочитал
test-ы и взял результат зелёного push run-а main `52197535365` на `71e350647`, jobs macos-e2e. Между ним и базой из e2e-файлов менялись только два файла Autopilot. После
review добавлен test `test/contract/health-github-access.test.ts:332`: рабочий `GH_TOKEN` при пустом `github.account`, этого случая не было; его строка доказательства — на
commit-е с этим test-ом.

| Пункт | Test |
|---|---|
| acceptance 10.3 | `test/e2e/acceptance.spec.ts:121`, `test/unit/acceptance-view.test.tsx:264`, `test/unit/acceptance-stable-line.test.ts:160` |
| auth-check 10.2 | `test/contract/health-github-access.test.ts:332` (токен работает), `:165` (не работает), `test/unit/health-rail-button.test.tsx:78` |
| auth-check 10.3 | `test/e2e/pr-inbox.spec.ts:860` |
| auth-check 10.4 | `test/contract/first-run-checks.test.ts:717`, `test/contract/codex-account.test.ts:531`, `test/contract/codex-session-gh-token.test.ts:114` |
| epic-overview 15.2 | `test/e2e/epic-overview.spec.ts:93` (двойной щелчок, вкладка Spec), `:238` (открывает вкладку Tickets), `test/unit/epic-overview-tickets.test.tsx:156`, `:215` |
| habits 04.7 | `test/unit/masking-model-line-history.test.ts:56`, `:146`, `:175`, `test/unit/masking-model-line-echo.test.tsx:22` |
| polish 75.9 | `test/unit/show-archived-node.test.tsx:322` (условие: открыт Session view; с Canvas щелчок ведёт к Node), `test/unit/session-read-only-resume.test.tsx:144`, `test/e2e/new-product-session.spec.ts:101` |
| polish 220.6 | `test/unit/project-panel-needs-you.test.tsx:1168`, `:1208`, `:1234`, `test/contract/asks-hub.test.ts:845` |
| results 11.5 | `test/unit/project-panel-pinned.test.tsx:154`, `:195` |

**Глаза — 15.** В этих пунктах не изменено ничего.

| Пункт | Ближайший test | Чего он не видит |
|---|---|---|
| agent-activity 11.4 | `test/e2e/context-meter.spec.ts:193`, `test/unit/context-map.test.tsx:129`, `:252` | похож ли вид на вариант A прототипа |
| agent-turn 03.4 | `test/unit/row-window.test.ts` | прыгают ли строки при прокрутке: в jsdom у строк нет настоящей высоты |
| agent-turn 05.4 | `test/e2e/session-view.spec.ts:437`, `test/unit/sequence-view.test.tsx:82` | читаются ли chip и аргумент |
| agent-turn 13.2 | `test/unit/sequence-view.test.tsx:372` | понятно ли это человеку за минуту |
| agent-turn 13.3 | `test/unit/sequence-view.test.tsx:108` | пункт не выполнен, см. находку 1 |
| auth-check 10.34 | `test/unit/settings-health.test.tsx:1330` | мешает ли сжатая колонка detail |
| habits 10.2 | `test/unit/transcript-hooks.test.tsx`, `test/unit/transcript-find.test.ts:47` | пункт в нынешнем тексте не выполнен, см. находку 2 |
| polish 75.10 | `test/e2e/new-product-session.spec.ts:101` | подпись «Resuming…»: её нет ни в одном test-е |
| polish 191.3 | `test/unit/transcript-latest.test.tsx:96`, `:117`, `:200` | доказано: когда стрелка есть, отметка новых, возврат к слежению. Не видно: сама прокрутка и вид стрелки, размеры в jsdom выдуманы |
| polish 206.5 | `test/unit/transcript-actions.test.tsx:72`, `:127`, `:328`, `:360`, `test/unit/session-fork.test.tsx:322` | доказано: две иконки под сообщением, Copy копирует, Fork открывает новую Session. Не видно: появляются ли они под мышью и не дёргается ли текст, это прочитано из текста CSS |
| polish 221.6 | `test/unit/project-panel-results.test.tsx:412`, `test/unit/hover-shape.test.ts:133` | классы и правила проверены порознь, указатель на плитку никто не наводит |
| polish 222.4 | `test/unit/kit-menu.test.tsx:398`, `test/unit/project-panel-pinned.test.tsx:290` | вид меню More; неактивный Pin a Card бывает только в окне Linked machine |
| product-session 26.5 | `test/e2e/product-session.spec.ts:459` | в пункте прямо «взгляд владельца» |
| product-session 27.6 | `test/unit/product-session-panel.test.tsx` | в пункте прямо «владелец смотрит» |
| ui 03.4 | `test/e2e/interface-scale.spec.ts:265`, `:381` | клавиши: e2e зовёт пункты меню, а ⌥⌘= не нажимает |

**Не этот вид — 24.**

| Верный вид | Пункты |
|---|---|
| живая работа | acceptance 10.4 и 10.5 (строку и rework Ticket пишет настоящий агент), dev-speed 11.4, harness-guarantees 13.7, polish 08.5, 180.3, 208.6, 371.9, product-session 32.8, profile-proposal 04.5, prompt-privacy 09.6, update 12.5 |
| внешний аккаунт | polish 189.5, 372.8 |
| две машины, Windows | polish 201.4, results 02.4, ui 03.8 |
| время | throughput 41.8, ticket-path 08.4 |
| решение | pr-review 13.9, results 02.5 |
| сама macOS | polish 13.5 |
| последняя строка `fail`, ведёт rework | resource-planner 12.4 (rework — 13), product-session 26.6 (rework — 35) |

### 2. Ticket 06 — строится

«Глаза» — 15 при пороге 10. **Но запас мнимый.** У Check copy Codex выключен, а Machine одна, поэтому целиком в ней видны десять: agent-turn 03.4, 05.4, 13.2, polish
75.10, 191.3, 206.5 (новое сообщение и Fork в копии никто не пробовал), 221.6, product-session 26.5, 27.6, ui 03.4. Видны частью: agent-activity 11.4 (нужен ещё Codex), auth-check 10.34 (нужен Codex), polish 222.4 (нужна Linked machine).
Agent-turn 13.3 и habits 10.2 сперва ждут решения о находках. По правилу Ticket строится; стоит ли он десяти пунктов, лучше спросить владельца вместе с итогом trial-а.

### 3. Что нашлось

1. **agent-turn 13.3 не выполнен.** Рамка пишет `retry ×N` без времени (`src/renderer/agent-turn/sequence.ts:92`). Нужен Ticket или решение, что времени не будет.
2. **habits 10.2 в нынешнем тексте не выполнен.** После открытия Session фраза Habit-а лежит в свёрнутой строке hook-а, и ⌘F её находит
   (`src/renderer/session/transcript-find.ts:87`). Поиск по Session-ам читает только слова человека и агента (`src/main/claude-home/search.ts:111`), но test-а с фразой
   Habit-а нет. Это вывод из кода: на экране не проверено.
3. **Guide, Topic Workflow:** на схеме подпись «Running pnpm test · 12 s» выходит за рамку своего блока, в обеих темах и на обоих языках. Видно на снимке в headless shell.
   Это проверка 8, поэтому владельцу до ответа не говорить.
4. product-session 26.6 и resource-planner 12.4 до сих пор читаются как Failed, хотя их rework-и (PR #2188 и #2186) влиты: они ждут Pass владельца.
5. Script `harness/skills/owner-check/record.cjs`, который пишет Fail и rework Ticket, не покрыт ни одним test-ом, есть только платный eval.
6. **Guide, Topic Vendors, RU:** на схеме «Under the hood» подпись «Драйвер Claude Code» выходит за рамку своего блока, в light и в dark: `trial/pictures/guide-vendors-ru-light.jpg` и
   `…-dark.jpg`. Это картинки проверки 3, поэтому владельцу до ответа не говорить.
7. `test/unit/hover-shape.test.ts:164` был красным на `17d054100`; исправлен в batch 58, он влит в эту ветку.

### 4. Recipe-ы и страница

`trial/recipes/` — десять файлов, `trial/order.json` — порядок, `trial/build-page.mjs` — сверяет recipe-ы с Ticket-ами и пишет `trial/index.html`. Все десять сейчас
сходятся: exit 0. Агент открыл сам решения и картинки, страницу прошёл целиком в headless shell, в обеих темах, на 1280 и 430 px. **Четыре экрана приложения не открывал никто:**
данные к ним прошли настоящие schema и разбор transcript-а worfy, но копию запускает Orchestrator.

- Страница ничего не отправляет: ответы лежат в браузере, кнопка Copy answers отдаёт их текстом.
- Картинки — настоящий компонент Guide из кода базы, снятый headless shell-ом, а не окном приложения. Для приёмки этого мало сказано в `docs/features/evidence.md`: там
  картинка берётся только из e2e. Поэтому они лежат в `trial/`, а не в `evidence/` чужих Ticket-ов.
- Что мешало писать recipe-ы, на заметку Ticket-у 02: файл вне `checks/` не знает своего Ticket-а, пришлось добавить `ticket` и `number`; у пункта из одной фразы («Взгляд
  владельца») шагов нет, их придумал агент; времена в данных должны считаться от старта, иначе worfy архивирует Session старше суток.

**Запуск копии — Orchestrator, до владельца.** Команды из корня репозитория, `D` — новая папка из `mktemp -d`:

1. До: `shasum -a 256` файлов `projects.json` и `limits.json` настоящей папки данных и `commit` из `worfy-stable.json`. Настоящая worfy сама обновляет `limits.json`, поэтому главный
   признак — пункт 4.
2. `ditto "$HOME/Applications/worfy-stable.app" "$D/worfy-check.app"`
3. `node .scratch/worfy-guided-acceptance/trial/copy/start-copy.mjs agent-turn-03-4 --app "$D/worfy-check.app"`, потом так же `agent-turn-05-4`, `product-session-26-5`,
   `polish-75-10`. Script печатает папку данных и pid. Саму Stable copy он запускать отказывается.
4. Пока копия открыта: `lsof -p <pid>` не показывает файлов настоящей папки данных worfy, `~/.claude` и `~/.codex`.
5. Записать, что показали Link, уведомления и Keychain. После — снова пункт 1.

Stable copy сейчас собрана из `725e1ff1b`, это раньше базы recipe-ов (`written_for`). В нужных экранах между ними отличаются два файла, `src/renderer/agent-turn/sequence.ts` и
`src/renderer/session/fold.ts`. Сборку копии называют страница и текст Copy answers. Обновилась Stable до trial-а — поправить `COPY_BUILD` в `trial/copy/data.mjs` и заново
запустить `trial/build-page.mjs`.

**2026-12-31: копия собрана заново из `38fb544d4`.** Все четыре экрана открылись в тихих окнах (exit 0), чужих файлов не открыто (`lsof`: 0 строк с настоящими папками), длинный разговор
прокручен до начала и обратно: 150 шагов, 0 прыжков. Страница лежит Card-ом на Canvas владельца; секунды на каждый ответ она считает сама. Ответы записывать с `--sha` этой сборки.

**Чем записывать ответ. Решение принял Orchestrator 2026-12-28, не владелец.** Вторая копия — это сборка Stable с другими данными. Поэтому для вида и поведения ответ владельца
пишется как `stable` с sha сборки копии: `--platform mac --copy stable --sha 725e1ff1b9606e42a62fdfe9745b6c2be57c26f8`, и `needs: mac stable` им закрыт. На живую модель, аккаунты,
вторую машину и настоящие данные правило не распространяется.

### 5. Порядок и таблица

Порядок записан до trial-а. «Новый» — страница, «сегодня» — агент читает пункт в чате, владелец ищет место сам.

| № | Пункт | Вид | Способ | Открылось с первого раза | Секунды | Ответ |
|---|---|---|---|---|---|---|
| 1 | auth-check 10.53 | решение | новый | да | 37 | Yes |
| 2 | auth-check 10.54 | решение | сегодня | — | | |
| 3 | guide-refresh 11.7 | картинка | новый | да | 216 | Yes |
| 4 | agent-turn 03.4 | экран | новый | нет | 2733 | норм, со второго раза |
| 5 | agent-turn 13.2 | экран | сегодня | — | | |
| 6 | agent-turn 05.4 | экран | новый | нет | 24 | норм, со второго раза |
| 7 | auth-check 10.55 | решение | новый | да | 177 | Yes |
| 8 | guide-refresh 03.6 | картинка | сегодня | — | | |
| 9 | guide-refresh 12.7 | картинка | новый | да | 11 | Yes |
| 10 | product-session 26.5 | экран | новый | нет | 14 | норм, со второго раза |
| 11 | product-session 27.6 | экран | сегодня | — | | |
| 12 | polish 75.10 | экран | новый | нет | 8 | норм, со второго раза |
| 13 | auth-check 10.56 | решение | новый | да | 30 | Yes |
| 14 | auth-check 10.58 | решение | сегодня | — | | |
| 15 | auth-check 10.59 | решение | новый | да | 19 | Yes |

- Открылось с первого раза: **6 из 10** (2026-12-31). Порог — 7, он не взят.
- Медиана нового способа: 34 с по шести открывшимся. Секунды у четырёх экранов — время до ответа «окно не открылось», не время проверки. Сегодняшний способ не измерен: пять проверок 2, 5, 8, 11, 14 не начаты.
- Что мешало: окна копии открывает агент, а страница не сказала, что его сначала надо позвать. Владелец прошёл её один, пока агент был занят. Когда агент открыл окна (одно на проверки 10 и 12), все четыре проверки прошли: «все 3 норм». Вывод для Ticket-а 03: окно открывает сама worfy по кнопке проверки, агент для этого не нужен.
- Решение по порогу: «стоп», поэтому спросили владельца. **Решение владельца 2026-12-31: строим дальше.** Окно открывает сама worfy по кнопке проверки, без агента. Проверки и ответы — во вкладке Acceptance, не Card-ом и не в чате. Пять сравнительных проверок не проходим.
- Через неделю на новом main: `node .scratch/worfy-guided-acceptance/trial/build-page.mjs --check` и снова четыре экрана. Открылось: … из 10.
