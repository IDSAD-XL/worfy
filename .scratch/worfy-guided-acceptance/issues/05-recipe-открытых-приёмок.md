# 05: Recipe-ы открытых приёмок, «Prepare older checks» и страница документации

Type: task
Status: done 2026-12-31T20:58Z
PR: #3729
Branch: worfy-guided-acceptance/05
Blocked by: 03, 04
Source: [spec.md](../spec.md), «Что это даст, честно»; «Кто готовит проверку»; «Часть 1: Ticket-ы этого Epic-а», 05

Кто: агент. Глубина review — `medium`; у recipe-ов reviewer открывает каждый и сверяет раздел с пунктом. Номера строк — по main `71e350647`.

## Что получает человек

Первый настоящий подход. В Acceptance стоят решения открытых приёмок, их можно пройти подряд и отправить разом. У остальных пунктов написано, почему worfy их не
открывает. Для старых пунктов есть кнопка, которая просит агента их подготовить.

## Что строить

### 1. Recipe-ы

Пункты открытых приёмок 23 Epic-ов, на 2026-12-28 их 81. Сначала пересчитай: часть закрыта Ticket-ом 01 и самим владельцем.

| Что | Сколько было | Что пишем |
|---|---|---|
| Строка «Владелец принял Epic» | 18 | `text`, `from: epic` |
| Отдельное решение | 4 | `text` с разделом; `harness-eval` 21.2 и 21.4 — это отчёты: раздела нет — `cannot: live` и почему |
| Экран на выдуманных данных | 12 | ничего: пункт остаётся в сегодняшнем виде, recipe `app` пишет Ticket 06, если он строится |
| Живая работа | 14 | `cannot: live` |
| Аккаунт или сервер | 15 | `cannot: account` |
| Две машины или Windows | 4 | `cannot: machine` |
| Время | 11 | `cannot: time` |
| Сама macOS | 3 | `cannot: system` |

Ещё шестнадцать, вне приёмок: `auth-check` 10.52–10.59 (восемь «Подтверди решение без владельца») и до восьми картинок, если Ticket 01 сделал снимки. Восемь
решений — почти весь первый подход, в котором есть что решать.

- `why` — одна фраза для человека, без кодов: «Needs a pull request on a real test repository».
- `look` у решения — что прочитать и с чем согласиться; `see` — само решение одной фразой, а не «раздел открыт».
- Раздел проверен глазами: он говорит о том же, что пункт. Ссылка вела не туда — запиши в «Итог», пункт не переписывай: у него сменится hash.
- `check-recipe` по всем этим Epic-ам — exit 0. Recipe-ы с причиной «не этот вид» из Ticket-а 01 тоже получают `cannot`.
- Записей больше сорока файлов, поэтому PR из двух commit-ов: recipe-ы отдельно, код отдельно.

### 2. Отправка списком

- Итог Sitting-а зовёт `ActionLauncher.ownerChecks` из Ticket-а 04 вместо ряда `ownerCheck`. Одно сообщение на Project.
- `state` собирается из ответа: место, путь recipe-а, шаг, commit. «Yes» его не несёт.
- Отказ по одному пункту остаётся в итоге с причиной, ушедшие стираются.
- «May have been sent» здесь не бывает: каналы `local`.

### 3. «Prepare older checks»

- Кнопка под тремя группами, видна, когда в Project-е есть ждущие пункты без recipe-а. Окно: Project, список таких пунктов, `Checkbox` у каждого, до
  двадцати за раз; сначала отмечены пункты открытых приёмок.
- **Ask the agent** отправляет Orchestrator-у Project-а одно сообщение: пункты (Epic, номер Ticket-а, номер пункта, hash) и просьбу написать recipe-ы одним docs PR
  по `step-6-manual-gui-checks.md`. Сначала — правило 2026-12-09: доказанное test-ом идёт в Delegated check.
- Масштаб виден до нажатия: «The agent reads 12 Tickets. This spends Limits».
- Run Autopilot-а — кнопка неактивна с причиной. Нет Session Orchestrator-а — отказ с причиной. Codex получает тот же текст.
- Просьба помечена в окне «Asked today» до появления recipe-а или до перезапуска; на диск ничего не пишется.

### 4. Документация

- Раздел «Checking one by one» в `docs/features/acceptance.md` и `ru/acceptance.md`: очередь, места, ответы, хранение, что worfy не готовит и почему.
- `docs/features/evidence.md` — ссылка на формат. `CONTEXT.md` — слово Sitting. Topic Guide `evidence-and-acceptance`: один шаг, `en.json` и `ru.json`.
- `docs/features/README.md` и `ru/README.md` — если меняется список страниц.

## Чего здесь нет

- Recipe-ов `app` — 06. 89 пунктов с меткой `(manual)` и закрытых Ticket-ов до 2026-12-14: для них кнопка.
- Правки самих пунктов и их `needs:`.

## Где в коде

- `.scratch/<epic>/checks/` (новые), строки `check:` в `.scratch/<epic>/issues/`
- `src/renderer/acceptance/PrepareChecks.tsx` (новый), `SittingSummary.tsx`, `AcceptanceView.tsx`; `src/main/acceptance/sitting.ts`
- `src/shared/ipc/acceptance.ts`, `src/main/ipc/acceptance.ts`; `test/unit/link-access.test.ts`
- `docs/features/`, `src/renderer/guide/topics/evidence-and-acceptance/`
- Ticket 08 правит ту же страницу `acceptance.md` и `AcceptanceView.tsx`.

## Готово, когда

Каждый test красный без своего изменения; в «Итог» — какой mutant это показал. Компоненты только свои (`src/renderer/theme/`, `theme/kit/`).

- [ ] `check-recipe` по всем Epic-ам с новыми recipe-ами — exit 0; `evidence-check --changed` — exit 0.
  - evidence: test-run pass · `harness/bin/check-recipe` exit 0; `harness/bin/evidence-check --changed` exit 0 · mac - · fb30a51fc63bc57fe35eaa50d575e381fbde563c
  - evidence: review pass · PR #3726 · - - · 8ecd70086075d763a3ea7cafa59f3866f11b9907
- [ ] Таблица «пункт — recipe — причина» в «Итоге»; сумма равна пересчитанному числу пунктов.
  - evidence: commit pass · docs(acceptance): a Check recipe for 91 waiting checks of the owner · - - · fb30a51fc63bc57fe35eaa50d575e381fbde563c
  - evidence: review pass · PR #3726 · - - · 8ecd70086075d763a3ea7cafa59f3866f11b9907
- [ ] Через неделю Ticket-а 01 прошло; число сломанных recipe-ов названо и меньше половины, иначе работа остановлена и вопрос у владельца.
- [ ] Contract test: пять ответов двух Project-ов — два сообщения; `fail` несёт `state`, `pass` нет.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/acceptance-sitting.test.ts` exit 0 · mac - · fb30a51fc63bc57fe35eaa50d575e381fbde563c
  - evidence: review pass · PR #3726 · - - · 8ecd70086075d763a3ea7cafa59f3866f11b9907
- [ ] Contract test: отказ одного пункта — он в итоге с причиной, остальных в файле подхода нет.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/acceptance-sitting.test.ts` exit 0 · mac - · fb30a51fc63bc57fe35eaa50d575e381fbde563c
  - evidence: review pass · PR #3726 · - - · 8ecd70086075d763a3ea7cafa59f3866f11b9907
- [ ] Contract test: «Ask the agent» — одно сообщение с выбранными пунктами; во время Run-а ничего.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/acceptance-sitting.test.ts` exit 0 · mac - · fb30a51fc63bc57fe35eaa50d575e381fbde563c
  - evidence: review pass · PR #3726 · - - · 8ecd70086075d763a3ea7cafa59f3866f11b9907
- [ ] Component test: двадцать первый пункт не отметить; окно работает с клавиатуры; фраза о Limits видна до нажатия.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/acceptance-prepare.test.tsx` exit 0 · mac - · fb30a51fc63bc57fe35eaa50d575e381fbde563c
  - evidence: review pass · PR #3726 · - - · 8ecd70086075d763a3ea7cafa59f3866f11b9907
- [ ] `link-access.test.ts`: новый канал — `local`, поимённо.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/link-access.test.ts` exit 0 · mac - · fb30a51fc63bc57fe35eaa50d575e381fbde563c
  - evidence: review pass · PR #3726 · - - · 8ecd70086075d763a3ea7cafa59f3866f11b9907
- [ ] e2e на fixture-ах с recipe-ами: решение, строка «принял Epic» и `cannot` стоят каждый в своей группе; снимки в обеих темах, 1280 и 700 px.
  - evidence: test-run pass · `playwright test test/e2e/acceptance-sitting.spec.ts --workers=1` exit 0, 2 passed · mac dev · 6718066f18df3a520dd52ee304d235e7b6298937
  - evidence: screenshot pass · `../evidence/05-groups-1280-light.png` · mac dev · 6718066f18df3a520dd52ee304d235e7b6298937 · scrub: 2026-12-31
  - evidence: screenshot pass · `../evidence/05-groups-700-dark.png` · mac dev · 6718066f18df3a520dd52ee304d235e7b6298937 · scrub: 2026-12-31
  - evidence: screenshot pass · `../evidence/05-prepare-1280-dark.png` · mac dev · 6718066f18df3a520dd52ee304d235e7b6298937 · scrub: 2026-12-31
  - evidence: screenshot pass · `../evidence/05-prepare-700-light.png` · mac dev · 6718066f18df3a520dd52ee304d235e7b6298937 · scrub: 2026-12-31
  - evidence: review pass · PR #3726 · - - · 8ecd70086075d763a3ea7cafa59f3866f11b9907
- [ ] `node scripts/check-feature-docs.mjs` — exit 0.
  - evidence: test-run pass · `node scripts/check-feature-docs.mjs` exit 0 · mac - · fb30a51fc63bc57fe35eaa50d575e381fbde563c
  - evidence: review pass · PR #3726 · - - · 8ecd70086075d763a3ea7cafa59f3866f11b9907
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0.
  - evidence: gate pass · `gate fast` exit 0 (lint, typecheck, every test); after the review the changed tests, types and lint exit 0 · mac - · 3bf1360d1545a5fc4331e149ffa4e4f8ee42bc7d
  - evidence: review pass · PR #3726 · - - · 8ecd70086075d763a3ea7cafa59f3866f11b9907
- [ ] `ci-ok` зелёный на head PR.

## Итог

У 97 старых пунктов появился Check recipe: 23 worfy открывает сама, у 74 написано, почему нет. Итог Sitting-а отправляет ответы Project-а одним сообщением. Для пунктов
без recipe есть кнопка **Prepare older checks**: агент Project-а пишет их recipe-ы.

### Что владелец увидит сразу

Посчитано кодом очереди по Ticket-ам этой ветки:

- **«worfy can open these» — 15**: четырнадцать строк «Владелец принял Epic» и одно решение, `pr-review` 13.9.
- Из четырнадцати Epic-ов Yes сейчас примет один, `agent-activity` 11.5: у остальных открыты другие проверки, и экран говорит сколько. То есть ответить сразу можно на два.
- **«These need more than a screen» — 56.**
- **Ещё 26 ждут своих Ticket-ов** и пока не показаны: `auth-check` 10 (8), `dev-speed` 11 (5), `multi-vendor` 43 (4), `perf` 14 (3), `agent-turn` 13, `epic-overview` 15 и `memory` 7 (по 2). У их
  приёмок не отмечены пункты агентов, а `dev-speed` 11 ждёт 09 и 10. Правило Ticket-а 03, здесь оно не менялось.
- **Кнопка насчитает 180 пунктов**, которые можно смотреть и у которых recipe нет.

### Таблица recipe-ов

Пересчитано на `32fef14af`: 104 пункта. Это 91 ждущий ручной пункт в 24 приёмках готовых Epic-ов и ещё 13, которые Ticket 01 назвал «не этот вид» и которые всё ещё ждут. Recipe лежит в
`.scratch/<epic>/checks/<NN>-<пункт>.json`, причина одной фразой — в его поле `why`. Имена Epic-ов без `worfy-`.

| Recipe | Сколько | Пункты |
|---|---|---|
| `text`, `from: epic` | 20 | `acceptance` 10.7; `agent-activity` 11.5; `agent-turn` 13.8; `assistant` 20.5; `auth-check` 10.8; `connector-catalogue` 4.4; `dev-speed` 11.6; `epic-overview` 15.7; `harness-eval` 21.7; `harness-guarantees` 13.9; `harness-standalone` 10.6; `integrations` 11.12; `memory` 7.6; `perf` 14.6; `pr-review` 13.10; `project-panel` 13.8; `prompt-privacy` 9.7; `results` 11.7; `schedules` 14.7; `ticket-path` 8.5 |
| `text`, раздел решения | 3 | `auth-check` 10.58; `dev-speed` 11.5; `pr-review` 13.9 |
| `cannot: live` — нужна настоящая Session, Wave или Run | 23 | `agent-turn` 13.6; `dev-speed` 11.2, 11.4; `epic-overview` 15.3; `habits` 10.1, 10.3, 10.4; `harness-eval` 21.2, 21.4; `harness-guarantees` 13.7, 13.8; `memory` 7.3; `multi-vendor` 43.9–43.11; `perf` 14.4; `polish` 208.6; `product-session` 32.8; `profile-proposal` 4.5; `project-panel` 13.5; `prompt-privacy` 9.5, 9.6; `update` 12.5 |
| `cannot: account` — нужен аккаунт или сервер | 22 | `assistant` 20.3; `auth-check` 10.36; `connector-catalogue` 4.2, 4.3; `dev-speed` 11.1; `harness-eval` 21.1; `integrations` 11.2–11.6; `multi-repo-ticket` 8.8–8.10; `polish` 189.5, 372.8; `pr-review` 13.2, 13.4–13.7; `schedules` 14.4 |
| `cannot: machine` — Windows или вторая машина | 15 | `acceptance` 10.6; `assistant-home` 7.7–7.11; `auth-check` 10.5, 10.6, 10.48; `polish` 201.4; `pr-review` 13.8; `results` 2.4; `schedules` 14.5, 14.6; `ui` 3.8 |
| `cannot: time` — надо ждать | 8 | `multi-repo-ticket` 8.11–8.13; `multi-vendor` 43.12; `perf` 14.5; `schedules` 14.3; `throughput` 41.8; `ticket-path` 8.4 |
| `cannot: system` — сама macOS | 6 | `auth-check` 10.12, 10.29; `harness-standalone` 10.2–10.4; `polish` 13.5 |
| нет: экран на выдуманных данных, Ticket 06 | 4 | `agent-turn` 13.2, 13.3; `auth-check` 10.34; `habits` 10.2 |
| нет: решение записано там, откуда формат не берёт раздел (`spike.md`, Code story, review) | 3 | `auth-check` 10.52, 10.54, 10.57 |
| **Всего** | **104** | 97 с recipe, 7 без |

Разделы трёх решений прочитаны рядом с пунктами: каждый говорит о том же. Ни один пункт не изменён, в чужих Ticket-ах добавлена только строка `check:`.

### Через неделю

Пункт 3 открыт: неделя Ticket-а 01 кончается 2027-01-07. Доказывают его `node .scratch/worfy-guided-acceptance/trial/build-page.mjs --check`, `check-recipe` без аргументов и снова четыре экрана
trial-а. Сегодня на `32fef14af` первая команда говорит «10 recipes, 15 checks, 0 broken», но прошло меньше суток.

### Что в Ticket-е уже не так

- **23 Epic-а и 81 пункт** стали 24 приёмками и 91 пунктом; «ещё шестнадцать» — тринадцатью. Приёмок Epic-ов, которые ещё строятся, здесь нет: для них кнопка.
- **«Codex получает тот же текст»** верно для просьбы, но не для ответов: Codex, старый Harness и свой шаблон получают решения по одному (решение Ticket-а 04).
- **«May have been sent здесь не бывает»**: бывает, если worfy остановили между записью на диск и ответом. Такой ответ остаётся в итоге с этими словами и сам не уходит, как в Ticket-е 03.
- **Раздел «Checking one by one»** на странице уже был: Ticket 03 написал его под именем «A Sitting», на него ведут ссылки из пяти файлов. Он дополнен, а не повторён. Слово Sitting в `CONTEXT.md` тоже от 03. Список страниц не
  менялся.
- **`results` 2.5** владелец принял 2026-12-05, это записано в «Итоге» его Ticket-а, а строки `owner-check` не было. Orchestrator добавил её после review, recipe не нужен.

### Решено без владельца

- **Слова ответа хранят «(worfy showed: …)» и рядом со `state`**: Orchestrator, который берёт решения по одному, `state` не видит.
- **Yes на Epic целиком ждёт остальных в том же сообщении.** Откажет очередь одной из его проверок по дороге — он тоже остаётся, с причиной.
- **В списке слова ушедшего ответа стираются, когда вернулся весь вызов**, а не после каждого. До отправки каждый ответ помечен на диске, поэтому дважды не уйдёт ни один. Это ослабило одну проверку в test-е «once an
  answer has gone, its words are in no file».
- **Пункт Ticket-а, который ещё не готов, получает `later` и без recipe**, иначе кнопка предлагала бы готовить то, на что рано смотреть.
- **Кнопка видна и в Project-е, где нет ни одного recipe**, в окне Linked machine её нет.
- **Просьба — всё или ничего**: один пункт изменился или о нём уже просили — не уходит ни один, окно остаётся открытым с причиной. Текстов пунктов в сообщении нет: только Epic, номера и hash.
- **«Asked today» помнит main**, поэтому его видят все окна; на другой день там «Asked before». Попросить второй раз можно после перезапуска worfy.
- **Assistant может вызвать эту просьбу**, как и `askToFix`: канал ничего не отвечает, и неотправленных слов владельца он не увидит.
- **Recipe-ы на русском**, как и пункты: это `language.docs` проекта.
- **qmd** (один запрос до работы) вёл к тем же Ticket-ам 02–04 и `docs/features/evidence.md`; запретов там нет.

### После review

Reviewer открыл каждый recipe. Поправлено: `dev-speed` 11.5 ведёт и к разделу о недостигнутых целях; recipe-ы получили `prompt-privacy` 9.5 и 9.7 и пять пунктов `assistant-home` 07, которые пересчёт пропустил;
причина `time` теперь «Needs time», а не «Needs a week»; пункт, который смотрят на этом же компьютере, говорит «Needs another machine»; пока ответы уходят, итог не называет их уже решёнными. Добавлен test на
четырнадцать ответов одного Project-а.

### Найдено при самопроверке

Окно закрывалось вместе с последним пунктом и само открывалось, когда появлялся новый; а если все пункты выбранного Project-а получали recipe, список пустел. Оба test-а сначала были красными.

### Mutant-ы

Каждый — в копии дерева, 23 из 23 красные. `run-not-looked-at-before-opening` сначала выжил: сообщение останавливала вторая проверка. Test теперь смотрит, что при идущем Run-е Orchestrator даже не открывают.

| Что сломано | Красный test |
|---|---|
| сообщение на каждый ответ; `state` у Pass; Fail без `state` | «five answers of two Projects are two messages…» |
| отказанный считается ушедшим | «an answer the queue refuses on the way…» |
| до отправки помечен только первый ответ | «every answer of the message is marked on the disk…» |
| Epic не ждёт отказанной проверки (в двух местах) | «the Epic as a whole stays when one of its other checks is refused…» |
| два ответа на один пункт уходят оба | «two answers on one item…» |
| Run не проверен до или после открытия Orchestrator-а | «while Autopilot runs nothing goes…» |
| hash-и не защищены от Masking; просьба повторяется | «the chosen checks go in one message…» |
| метка остаётся после отказа | «an Orchestrator without a Session…» |
| изменившийся пункт уходит в просьбу | «a check with a recipe, one with other words…» |
| `later` только с recipe | `acceptance-queue.test.ts`, «an item without a recipe says "later" too…» |
| нет предела в двадцать; приёмка отмечена целиком | «takes twenty checks…», «of an acceptance with more than twenty…» |
| уже спрошенный отмечается; Run не гасит кнопку; окно закрывается при отказе | три test-а окна с теми же словами |
| нет фразы о Limits; приёмка не первая | «lists the checks of acceptances first…» |
| канал доступен телефону | `link-access.test.ts` |

### Не проверено

- Настоящий агент по этой просьбе recipe-ов ещё не писал.
- **`gate fast`** у автора был красным три раза из-за `docs-folder-later.test.ts` (watcher macOS). Orchestrator повторил его на том же head — exit 0. e2e тоже запустил он: 2 passed, снимки в `evidence/05-*.png`.
