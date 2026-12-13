# Mutation testing 2026-12-13, двенадцатый Epic — состояние main и renderer, Limits по аккаунту, Results и Code stories, поломку которых test-ы не замечают

Status: ready-for-agent
Базовый коммит: `171ecb27b`
Источник: mutation testing Orchestrator-а 2026-12-13, прогоны 16, 20 и 23 (src/main, src/renderer) и находки review PR эпика r11; прошлые — Epic-и mutation-2026-12-13 … -r11.

Mutant — копия кода с одной намеренной поломкой (условие перевёрнуто, часть условия удалена, строка убрана). Каждый
mutant ставился отдельно, после него запускались test-ы, которые импортируют этот файл (для renderer — test-ы, которые
его рисуют), потом изменение снималось. Если test-ы остаются зелёными, mutant «выжил»: код можно сломать так, и
никакой test этого не заметит. Эквивалентный mutant — тот, с которым код ведёт себя так же, как без него.

Итог прогонов по их отчётам:

- прогон 16 (12 файлов состояния, watcher-ов и store-ов): 70 mutant-ов, 56 убиты, 13 выжили, 1 эквивалентный;
- прогон 20 (12 файлов src/main: Limits, Orchestrator-ы, путь Ticket-а, restore переноса Harness, сборка Update, main
  branch, Link): 71 mutant, 55 убиты, 16 выжили, 0 эквивалентных;
- прогон 23 (8 файлов src/main и 4 файла src/renderer): 84 mutant-а, 44 убиты, 40 выжили, 0 эквивалентных.

Номера находок в отчётах совпадают (M1 есть во всех трёх), поэтому здесь, в карте и в Ticket-ах у них префикс прогона:
S16-M1 … S16-M6, S20-M1 … S20-M5, S23-M1 … S23-M11. Находки LOW в отчётах без номеров; ниже они названы S16-L1 …
S16-L7, S20-L1 … S20-L11, S23-L1 … S23-L30 в порядке отчётов. Отдельно — находка review PR #3031 (Ticket
`mutation-2026-12-13-r11/05`): reviewer нашёл выживший mutant вне своего Ticket-а. Она названа SX-1 и считается MED,
после того как Orchestrator подтвердил её чтением кода и test-а.

Каждый Ticket этого Epic-а добавляет test, который убивает выживший mutant. Код меняется, только если новый test
покажет, что код и сейчас неверен. Из 23 находок MED (22 из прогонов и SX-1) Ticket-ами стали 19, в 13 Ticket-ах:
находки одного модуля, которые проверяет один test-файл, идут в один Ticket. Четыре находки MED Ticket-ами не стали:
три уже закрыты на origin/main, одна по чтению не воспроизводится (раздел «Отброшено»). Находки LOW — только таблица: по
правилу владельца находки LOW Ticket-ами не становятся. Находок HIGH в прогонах нет.

Прогон 16 шёл на origin/main `1cd780998`, прогон 20 — на `d3b3a29f1`, прогон 23 — на `53ea13380`. Все `файл:строка`
ниже Orchestrator перечитал (`sed -n`) на `171ecb27b` (origin/main на момент записи). Ни один из файлов кода, о которых
здесь речь, с базы своего прогона не менялся (`git diff --stat <база> origin/main` по ним пуст; PR #3027, который
пришёл на main во время записи, меняет только test-ы и документы). Расхождения с отчётами, найденные при перечитывании,
исправлены и перечислены в разделе «Сверка с отчётами».

## Файлы

### Состояние, watcher-ы и store-ы, прогон 16: 70 создано, 56 убито, 13 выжили, 1 эквивалентный

| Файл | создано / убито / выжило / эквивалентных |
|---|---|
| `src/main/workflow/watch.ts` | 6 / 5 / 1 / 0 |
| `src/main/ipc/epic.ts` | 6 / 4 / 2 / 0 |
| `src/renderer/session/store.ts` | 6 / 5 / 1 / 0 |
| `src/renderer/canvas/sources/epics.ts` | 6 / 5 / 1 / 0 |
| `src/renderer/canvas/history.ts` | 6 / 5 / 1 / 0 |
| `src/main/gate/state.ts` | 6 / 6 / 0 / 0 |
| `src/main/work-track/service.ts` | 6 / 3 / 3 / 0 |
| `src/main/product/save-signal.ts` | 5 / 3 / 1 / 1 |
| `src/main/results/card-pictures.ts` | 6 / 6 / 0 / 0 |
| `src/renderer/palette/commands.ts` | 6 / 5 / 1 / 0 |
| `src/renderer/claude-home/useClaudeHome.ts` | 6 / 6 / 0 / 0 |
| `src/main/github/pr-search.ts` | 5 / 3 / 2 / 0 |

### src/main, прогон 20: 71 создано, 55 убито, 16 выжили, 0 эквивалентных

| Файл | создано / убито / выжило / эквивалентных |
|---|---|
| `src/main/agent/limits.ts` | 6 / 4 / 2 / 0 |
| `src/main/agent/app-orchestrators.ts` | 5 / 4 / 1 / 0 |
| `src/main/agent/orchestrator-continue.ts` | 6 / 5 / 1 / 0 |
| `src/main/vendors/codex/items.ts` | 6 / 6 / 0 / 0 |
| `src/main/flight-recorder/ticket-path-reader.ts` | 6 / 4 / 2 / 0 |
| `src/main/harness/migrate/restore.ts` | 6 / 4 / 2 / 0 |
| `src/main/update/build.ts` | 6 / 4 / 2 / 0 |
| `src/main/workflow/main-ref.ts` | 6 / 3 / 3 / 0 |
| `src/main/cards/protocol.ts` | 6 / 6 / 0 / 0 |
| `src/main/autopilot/chat-confirm.ts` | 6 / 6 / 0 / 0 |
| `src/main/link/pairing.ts` | 6 / 4 / 2 / 0 |
| `src/main/link/remote-calls.ts` | 6 / 5 / 1 / 0 |

### src/main и src/renderer, прогон 23: 84 создано, 44 убито, 40 выжили, 0 эквивалентных

| Файл | создано / убито / выжило / эквивалентных |
|---|---|
| `src/main/layout/store.ts` | 7 / 6 / 1 / 0 |
| `src/main/stories/by-button.ts` | 7 / 3 / 4 / 0 |
| `src/main/asks/sources.ts` | 8 / 2 / 6 / 0 |
| `src/main/link-safe-watch.ts` | 8 / 5 / 3 / 0 |
| `src/main/results/sources.ts` | 6 / 2 / 4 / 0 |
| `src/main/terminal/windows-pty.ts` | 6 / 3 / 3 / 0 |
| `src/main/first-run/harness-claude.ts` | 6 / 5 / 1 / 0 |
| `src/main/assistant/window/view.ts` | 8 / 4 / 4 / 0 |
| `src/renderer/flight-recorder/DetailPanel.tsx` | 7 / 0 / 7 / 0 |
| `src/renderer/epic-overview/MaterialsTab.tsx` | 7 / 3 / 4 / 0 |
| `src/renderer/projects/EditProfile.tsx` | 6 / 5 / 1 / 0 |
| `src/renderer/results/Library.tsx` | 8 / 6 / 2 / 0 |

Строка `Library.tsx` в отчёте прогона 23 говорит «2 выжили», а текст отчёта называет три выживших mutant-а этого файла
(S23-M10, S23-M11 и S23-L30). Адрес в карте есть у всех трёх; см. «Сверка с отчётами».

### Review PR эпика r11

| Находка | Откуда |
|---|---|
| SX-1 `src/renderer/settings/VendorsSection.tsx:93` | review PR #3031 (Ticket `mutation-2026-12-13-r11/05`): mutant вне его Ticket-а, пережил старый test `test/unit/settings-vendor-accounts.test.tsx:151` |

## Выжившие — HIGH

Нет.

## Выжившие — MED

Порядок строк — порядок Ticket-ов: сначала чужой аккаунт и потеря данных, потом чтение того, что читать нельзя, потом
остальное.

| № | Адрес | Mutant и что теряет человек | Test, который его убивает | Куда |
|---|---|---|---|---|
| S20-M1 | `src/main/agent/limits.ts:434` (`forAccounts`, с `:431`) | `windowsOf` берёт `this.first` для любого Vendor-а вместо `this.of(accountOf(vendor))`: Project на втором аккаунте Codex получает окна Limits первого аккаунта Codex. Ожидание Limits у Autopilot, Auto-continue и прогноз старта планируют по чужому аккаунту | `test/contract/limits-accounts.test.ts`: `LimitsByAccount` с аккаунтами `codex-first` и вторым аккаунтом Codex; у `of(null)` окно `five_hour` на 10 %, у второго — на 90 %; `projectLimitsDeps(limits, (p, v) => p === 'work' && v === 'codex' ? <второй> : firstVendorAccountId(v)).windows('codex', 'work')` → окна на 90 %. С mutant-ом — на 10 % | Ticket 01 |
| S20-M2 | `src/main/agent/limits.ts:52` (`isFirstAccount`) | проверка первого аккаунта только для Claude (`VENDOR_IDS.slice(0, 1).some(...)`): `codex-first` получает свой пустой tracker, а опрос Codex пишет в `limits.of(null)`. Каждый Project на первом аккаунте Codex видит свои Limits Codex неизвестными | там же: `limits.of(firstVendorAccountId('codex'))` тот же объект, что `limits.of(null)`; `limitsFileOf('codex-first')` = `limits.json`. С mutant-ом другой tracker и `limits-codex-first.json` | Ticket 01 |
| S16-M2 | `src/main/github/pr-search.ts:294` (`run`, с `:270`) | `accountKey` убран из `memoryKey`: 60 s после смены GitHub-аккаунта Project-а тот же поиск отвечает из памяти строками и viewer-ом прошлого аккаунта | `test/contract/pr-search.test.ts`: `PrSearch`, чей `account()` отвечает сначала одним login-ом, потом другим; один и тот же поиск дважды в пределах 60 s → второй `fromMemory: false`, два вызова search, `gh auth token` спрошен для обоих аккаунтов. С mutant-ом второй — из памяти | Ticket 02 |
| S23-M3 | `src/main/stories/by-button.ts:368` (`makeWith`) | `account ?? viewer` → `viewer ?? account`: когда пользователь gh и GitHub-аккаунт Project-а разные, story берёт verdict-ы из комментариев человека и теряет verdict-ы reviewer-ов Harness | `test/contract/story-by-button.test.ts`: viewer `dev-me`, account `worfy-bot`, в комментариях PR verdict от каждого → в запросе только verdict `worfy-bot`. С mutant-ом — только verdict `dev-me` | Ticket 03 |
| S23-M1 | `src/main/stories/by-button.ts:114` (`profileLanguage`) | `reports === 'ru' ? 'ru' : 'en'` → `'en'`: Project с языком отчётов `ru` получает Code stories на английском | там же: `profileLanguage('{"reports":"ru","team":"en"}')` → `'ru'`, `profileLanguage('ru\n')` → `'ru'`. С mutant-ом `'en'` | Ticket 03 |
| S23-M2 | `src/main/stories/by-button.ts:179` (`repoNamed`) | `one.slug.toLowerCase() === wanted` → `one.slug === wanted`: story из PR inbox с регистром GitHub (`Shop/Demo-Cart`) для репозитория, чей git remote в нижнем регистре, падает с «is not a repository of this Project» | там же: `make(..., { kind: 'pr', repo: 'Shop/Demo-Cart', number: 212 })` → story сделана (`outcome.status === 'story'`, ключ `shop/demo-cart#212`). С mutant-ом `failed` | Ticket 03 |
| S20-M4 | `src/main/harness/migrate/restore.ts:445` | `manifest.harnessGitInit &&` убрано: если Harness home был git-репозиторием до переноса, restore.mjs уносит его `.git` в `<backup>/after/harness-git/`, и собственный репозиторий человека остаётся без истории | `test/contract/harness-migrate-boundaries.test.ts`: `git init` и один commit в Harness home до переноса (manifest — `harnessGitInit: false`), перенос, `restore.mjs` → `<harnessHome>/.git` на месте, `<backup>/after/harness-git` нет. С mutant-ом `.git` ушёл в `after/` | Ticket 04 |
| S23-M5 | `src/main/results/sources.ts:297` (`cards`, с `:296`) | убран `.filter((info) => info.exists)`: Card, чья папка — ссылка за пределы этой Machine (CardStore ставит `exists: false`), обходится `newestChange` через ссылку и попадает в Results | `test/contract/results-list.test.ts`: `cards.list` отвечает `{ cardId: 'c1', exists: false }` для папки, которая есть на диске → в Results нет `card:c1`. С mutant-ом есть | Ticket 05 |
| S23-M6 | `src/main/results/sources.ts:315` (`productPlace`, с `:311`) | убрано `\|\| (await linkRefusal(...)) !== null`: Product folder, которая — ссылка на общую папку другой машины, читается (`readdir` через ссылку), и её прототипы попадают в Results | там же: `docs/product` — ссылка, внедрённые `links` говорят, что её цель на другом хосте → в Results нет ни одного `prototype:`. С mutant-ом прототип есть | Ticket 05 |
| S16-M3 | `src/main/product/save-signal.ts:478` (`once`, с `:467`) | `this.sent.delete(projectId)` удалено: после Save, чистого состояния («nothing») и того же изменения снова Save отвечает «already» и ничего не шлёт — изменение не сохраняется | `test/contract/product-save-signal.test.ts`: правка `map.md` → `sent`; правка снята → `nothing`; та же правка снова → `sent`, в очереди два сообщения. С mutant-ом `already` | Ticket 06 |
| S16-M6 | `src/main/work-track/service.ts:709` (`journalRunFacts`, с `:682`) | `wait.cause !== 'restart' \|\|` убрано: каждое законченное ожидание Run-а (Limits, фоновые задачи, другая Machine) появляется на полосе Run-ов как ожидание `restart` | `test/contract/work-track-service.test.ts`: Run с законченным ожиданием `limits` и ожиданием `restart` → среди фактов `wait` только `restart (update)`. С mutant-ом там и ожидание `limits` под заголовком `restart` | Ticket 07 |
| S20-M3 | `src/main/agent/orchestrator-continue.ts:434` (`ready`, с `:417`) | `session.state !== 'idle'` → `session.state === 'busy'`: если таймер retry или Limits сработал, пока Orchestrator в `needs_permission` или `starting`, «continue» уходит. Оно встаёт за ход человека и потом идёт ходом, которого никто не просил | `test/contract/orchestrator-continue.test.ts`: ожидание retry после 529, Session в `needs_permission`, `retryNow(PROJECT)` → `send` не вызван, последняя строка — `worfy: a turn is under way; nothing was sent, its end decides`. С mutant-ом «continue» отправлено | Ticket 08 |
| S23-M4 | `src/main/asks/sources.ts:167` (`runAfter`, с `:166`) | `run-continued` возвращает `run`, а не `{ ...run, stop: null }`: после restart, продолжившего Run Autopilot, Asks hub продолжает показывать его остановленным | `test/contract/asks-hub.test.ts`: строки journal `run-started`, `run-stopped` (`main-red`), `run-continued` → в списке Ask-ов нет `run-failed`. С mutant-ом есть | Ticket 09 |
| S23-M7 | `src/main/assistant/window/view.ts:223` (`ruleHides`) | убрано `&& rule.projectId === item.projectId`: правило памяти, сделанное для Project A, прячет под «hidden by rule» items Project-а B той же duty/source/kind, хотя duty их показывает (`src/main/assistant/duties/duties.ts:374`) | `test/unit/assistant-window.test.ts`: dislike item-а Slack Project-а `SHOP`, такой же item Project-а `MOBILE` → `view().hidden` — только item `SHOP`, item `MOBILE` в `items`. С mutant-ом item `MOBILE` в `hidden` | Ticket 10 |
| S23-M8 | `src/renderer/flight-recorder/DetailPanel.tsx:127` (`retryGithub`, с `:113`) | `shown.projectId === projectId && shown.run === run` → `true`: медленный «Retry» Run-а A заменяет на экране Run B, если человек уже перешёл на Run B | `test/unit/flight-recorder-detail.test.tsx`: Run A, «Retry» (ответ main держится), переход на Run B, ответ Retry с видом Run-а A → экран показывает Run B. С mutant-ом — Run A | Ticket 11 |
| S23-M9 | `src/renderer/flight-recorder/DetailPanel.tsx:222` (`Overview`) | `block.ticket === span.links.ticket` → `true`: Overview span-а Ticket-а показывает причины блокировки всех Ticket-ов | там же: `timeline.blocks` с причиной `A` у Ticket-а 03 и `B` у Ticket-а 05, выбран span Ticket-а 03 → в панели строка «Block» с `A` и без `B`. С mutant-ом обе | Ticket 11 |
| S23-M10 | `src/renderer/results/Library.tsx:388` (`choose`) | `if (next === null) return` удалено: повторное нажатие нажатого фильтра даёт фильтр `null`, `matchesFilter` (`src/shared/results/library.ts:54`) бросает на `KINDS_OF[null]`, Library перестаёт рисоваться | `test/unit/library-view.test.tsx`: Library с Results, клик по нажатому «All» → «All» остаётся нажатым, плитки на месте. С mutant-ом рисование падает | Ticket 12 |
| S23-M11 | `src/renderer/results/Library.tsx:124` (`onFrame`, с `:120`) | `pictures.length > MOUNT_PER_FRAME` → `> MOUNT_PER_FRAME + 1`: ровно при 5 ждущих картинках (`MOUNT_PER_FRAME` = 4, `:69`) пятая не ставится до следующей прокрутки | там же: 5 плиток в виду, два кадра → 5 `<img>`. С mutant-ом 4 | Ticket 12 |
| SX-1 | `src/renderer/settings/VendorsSection.tsx:93` (`sameSignIn`, с `:92`) | часть про e-mail (`a.email.trim().toLowerCase() === b.email.trim().toLowerCase() &&`) удалена: папка аккаунта, вошедшая другим e-mail в той же организации, показывает «Signed in», а не «Signed in as another account». Старый test `:151` меняет e-mail и организацию вместе, поэтому сравнение e-mail не проверяет никто | `test/unit/settings-vendor-accounts.test.tsx`: вход `other@example.com` в организации `Example Org` (организация `WORK`) → строка `WORK` с `data-state` `other-account` и текстом «Signed in as another account: other@example.com · Example Org». С mutant-ом `signed-in` | Ticket 13 |

## Отброшено

| Находка | Почему не Ticket |
|---|---|
| S16-M1 `src/main/ipc/epic.ts:407` (`readOnlyReason`: проверка «файл репозитория Project-а» в Silent mode снята) | уже закрыта на origin/main: Ticket `mutation-2026-12-13/06` (done, пришёл в PR #3027) добавил `test/contract/epic-edit.test.ts:396` — README репозитория Project-а внутри Workflow folder read-only, правка отказана. С mutant-ом README — документ (`DOCUMENT`, `:396` файла кода), и правка проходит |
| S16-M4 `src/renderer/session/store.ts:549` (убрано `&& event.text === log.echo`) | уже закрыта на origin/main: Ticket `mutation-2026-12-13-r6/03` (done, PR #3027) добавил `test/unit/session-store.test.tsx:256` — сообщение человека с другим текстом до эха prompt-а видно |
| S16-M5 `src/renderer/canvas/sources/epics.ts:344` (`<=` → `<`) | уже закрыта на origin/main: Ticket `mutation-2026-12-13-r6/06` (done, PR #3027) добавил `test/unit/palette-commands.test.tsx:342` — Canvas, смонтированный после запроса Re-pack, этот запрос не повторяет |
| S20-M5 `src/main/workflow/main-ref.ts:190` (убрано `branch === name \|\|`) | по чтению не воспроизводится: mutant убит существующим test-ом `test/contract/workflow-read-from-main.test.ts:242`–`:258`. Папка Project-а `local-green` на `main` с незакоммиченным claim: с mutant-ом источник — `refs/heads/main`, и `expect(onMain.source).toBeUndefined()` (`:254`) краснеет. Прогон 20 этот файл не запускал: он импортирует не `main-ref.ts`, а читатель workflow. Та же находка отброшена тем же доводом в первом Epic-е (`mutation-2026-12-13`, H3) |

## Выжившие — LOW (только таблица)

Правило владельца: находки LOW Ticket-ами не становятся. Номера S16-L*, S20-L*, S23-L* дал этот spec; в отчётах их нет.
Строки LOW Orchestrator перечитал на `171ecb27b`; доводы про «другой слой» взяты из отчётов.

| № | Адрес | Что выживший mutant меняет (по отчёту прогона) |
|---|---|---|
| S16-L1 | `src/main/ipc/epic.ts:292` | убрана проверка `insideBoundary` в `fileOf`: чтение отказывает другой слой — `repoPathOf` в Full mode, `resolveProjectFile` (только ticketsRoot и Workflow folder) в Silent mode |
| S16-L2 | `src/main/github/pr-search.ts:484` | `<=` → `<`: в кэше на один PR меньше; только лишнее чтение |
| S16-L3 | `src/main/work-track/service.ts:508` | `>=` → `>`: Run, начатый ровно в миллисекунду конца периода, попадает и в этот период |
| S16-L4 | `src/main/work-track/service.ts:621` | `>=` → `>`: ошибка состояния Session нулевой длины ровно в миллисекунду начала периода выпадает |
| S16-L5 | `src/renderer/canvas/history.ts:594` | убран фильтр `archived`: Undo для Archive уже заархивированного Node возвращает его. Кнопки Archive предлагают только Node-ы не в архиве |
| S16-L6 | `src/renderer/palette/commands.ts:694` | убрано `certificateChanged`: у palette нет «Reconnect machine…» для Machine online со сменённым сертификатом. Раздел Machines в sidebar его предлагает, ничему не доверяется |
| S16-L7 | `src/main/workflow/watch.ts:602` | `!== 'HEAD'` → `=== 'HEAD'`: у linked worktree смотрятся index и logs вместо HEAD. Checkout переписывает index, изменение всё равно видно, ценой лишних перечитываний |
| S20-L1 | `src/main/agent/app-orchestrators.ts:221` | `left > 0` → `left > 1`: второе одновременное удаление того же Project-а снимает удержание «keep closed» раньше. Нужны два удаления одного Project-а сразу |
| S20-L2 | `src/main/flight-recorder/ticket-path-reader.ts:138` | убран guard «Status старше последнего события истории»: Flight Recorder может показать шаг Status не по порядку, только когда время строки Status старше её последнего commit-а |
| S20-L3 | `src/main/flight-recorder/ticket-path-reader.ts:453` | убрано `&& worked`: локальные отметки и reflog читаются и для Ticket-ов, над которыми не работали. Лишние чтения git; результат тот же, если нет старой ветки с таким именем |
| S20-L4 | `src/main/harness/migrate/restore.ts:458` | убрано `!(record.key in servers)`: запись `mcpServers`, которую человек вернул под тем же именем, может быть перезаписана значением из backup. У этого пути (`claudeJsonRecord`) нет test-ов вовсе |
| S20-L5 | `src/main/update/build.ts:118` | `=== 1` → `>= 1`: берётся первый `dist/mac*`. `electron-builder.yml` сейчас собирает одну цель mac, так что он один |
| S20-L6 | `src/main/update/build.ts:255` | тот же SHA снова ставится в очередь, пока собирается. Ловят `installTarget` и `autoBuildFor` (`src/main/update/auto.ts:21`, `:28`) |
| S20-L7 | `src/main/workflow/main-ref.ts:144` | убрано `ticketsRel === ''`: папка Tickets на верхнем уровне репозитория читается из ref, а не из рабочего дерева (редкая раскладка) |
| S20-L8 | `src/main/workflow/main-ref.ts:205` | `head ?? named` → `named ?? head`: разница только когда main branch Profile-а — не ветка по умолчанию у origin |
| S20-L9 | `src/main/link/pairing.ts:446` | убрана проверка связи с самим собой. Ловит `LinkService.checkPeerId` (`src/main/link/service.ts:831`) |
| S20-L10 | `src/main/link/pairing.ts:316` | `>=` → `>` для 10 неудач: часовой предел закрывает окно в тот же момент, кроме случая, когда 10 неудач растянуты больше чем на час (тогда разрешена одна лишняя попытка) |
| S20-L11 | `src/main/link/remote-calls.ts:373` | убрано `access !== 'project'`: события peer-а не про Project доходят до `linkedEvent`. `routedBridge` renderer-а слушает эти каналы только на локальном bridge, слушателя у них нет |
| S23-L1 | `src/main/layout/store.ts:291` | убрано `&& id !== ''`: Session Node с пустым sessionId добавляет `''` в `sessionsLeft`; ни у одной Session или Browser такого id нет |
| S23-L2 | `src/main/stories/by-button.ts:167` | убрано `\|\| chapter.steps.length === 0`: схема story Epic-а уже отказывает готовой главе без шагов (`src/shared/stories/schema.ts:230`, `src/shared/stories/parse.ts:372`) |
| S23-L3 | `src/main/asks/sources.ts:95` | убрано `!event.synthetic` |
| S23-L4 | `src/main/asks/sources.ts:98` | вызов mind map Subagent-а задаёт topic |
| S23-L5 | `src/main/asks/sources.ts:169` | неизвестная причина остановки от более нового worfy считается остановкой |
| S23-L6 | `src/main/asks/sources.ts:278` | закрытые Session-ы остаются в списке: Ask от них не приходит |
| S23-L7 | `src/main/asks/sources.ts:268` | убрано `!live.has`: повторный Ask restart-а, только пока вид отстаёт |
| S23-L8 | `src/main/link-safe-watch.ts:422` | метка ставится на уровень глубже |
| S23-L9 | `src/main/link-safe-watch.ts:498` | scan без debounce (только больше scan-ов) |
| S23-L10 | `src/main/link-safe-watch.ts:490` | новая ссылка в папке, в которую вошли, но которую не ждут, подхватывается на следующем ожидаемом событии, а не сразу |
| S23-L11 | `src/main/results/sources.ts:133` | на один уровень глубже в `newestChange` |
| S23-L12 | `src/main/results/sources.ts:330` | убрано `isProductTopicName`: в списке `critic/` и папки со странными именами |
| S23-L13 | `src/main/terminal/windows-pty.ts:242` | `'gone'` читается как `'ended'`: меняется только строка предупреждения |
| S23-L14 | `src/main/terminal/windows-pty.ts:415` | guard снят: только Windows, крайний путь |
| S23-L15 | `src/main/terminal/windows-pty.ts:312` | guard снят: только Windows, крайний путь |
| S23-L16 | `src/main/first-run/harness-claude.ts:277` | убрано `.slice(0, KEPT_PAIRS)`: файл ответов растёт |
| S23-L17 | `src/main/assistant/window/view.ts:198` | URL сообщения не https: `src/shared/assistant/source-items.ts:28` уже требует https |
| S23-L18 | `src/main/assistant/window/view.ts:415` | убран фильтр открытого состояния: закрытые items в списке hidden |
| S23-L19 | `src/main/assistant/window/view.ts:510` | `>=` → `>` ровно в ту же миллисекунду |
| S23-L20 | `src/renderer/flight-recorder/DetailPanel.tsx:64` | «Agent (other)» вместо «Agent» |
| S23-L21 | `src/renderer/flight-recorder/DetailPanel.tsx:219` | «goes on» у законченного Run-а |
| S23-L22 | `src/renderer/flight-recorder/DetailPanel.tsx:441` | пустая таблица auto-approval |
| S23-L23 | `src/renderer/flight-recorder/DetailPanel.tsx:351` | Ticket ссылается на самого себя |
| S23-L24 | `src/renderer/flight-recorder/DetailPanel.tsx:293` | span агента без id ссылается на transcript Session |
| S23-L25 | `src/renderer/epic-overview/MaterialsTab.tsx:89` | текст прошлого материала остаётся, пока новое чтение не ответило |
| S23-L26 | `src/renderer/epic-overview/MaterialsTab.tsx:325` | текст прошлого Ticket-а остаётся, пока новое чтение не ответило |
| S23-L27 | `src/renderer/epic-overview/MaterialsTab.tsx:62` | окно Linked machine зовёт `shell.openInEditor`, который link отказывает (доступ `desktop`) |
| S23-L28 | `src/renderer/epic-overview/MaterialsTab.tsx:256` | кнопка Spec без spec.md говорит «no spec.md» |
| S23-L29 | `src/renderer/projects/EditProfile.tsx:214` | убрано `\|\| edited`: MoveWorkflow уже `blocked`, пока правки не сохранены (`:351`) |
| S23-L30 | `src/renderer/results/Library.tsx:369` | Library закрывается, даже когда Card показать не удалось |

## Эквивалентные

| Адрес | Почему поведение то же |
|---|---|
| `src/main/product/save-signal.ts:127` | убрано `topic !== CRITIC_DIR`: `isProductTopicName` и так отказывает `critic` (`src/shared/product/paths.ts:57`) |

## Сверка с отчётами

Перечитывание на `171ecb27b` (`sed -n`) нашло расхождения; в таблицах выше уже исправленные адреса и test-ы.

- PR #3027 пришёл на origin/main во время записи: 61 test-gap PR эпиков mutation-2026-12-13 … -r11 одним merge. Он
  закрыл S16-M1, S16-M4 и S16-M5 (раздел «Отброшено»). Код, о котором этот spec, он не менял: только test-ы и
  документы.
- S20-M5 по чтению убит существующим test-ом, который прогон не запускал (раздел «Отброшено»).
- Прогон 23, строка `Library.tsx` таблицы: «2 выжили», а текст называет три выживших (S23-M10 `:388`, S23-M11 `:124`,
  S23-L30 `:369`). Итог прогона «40 выжили» на единицу меньше, чем выживших в его тексте (41). Адрес в карте есть у
  всех 41.
- S23-L2: схемы story — `src/shared/stories/schema.ts:230` и `src/shared/stories/parse.ts:372`; отчёт называет их
  «schema.ts:230, parse.ts:372» без папки, а в `src/main/stories/` таких файлов нет.
- S23-L17: `source-items.ts` лежит в `src/shared/assistant/`, не в `src/main/assistant/sources/`.
- S23-M7: «duties.ts:273/374» отчёта — это `src/main/assistant/duties/duties.ts`: `:273` ищет правило при dislike,
  `:374` прячет item по правилу. Оба сравнивают и `projectId`.
- S20-M1: id второго аккаунта Codex в отчёте (`cwork000example`) проходит схему id (`src/shared/vendors/account.ts:23`);
  Ticket 01 оставляет выбор id исполнителю — любой, который схема принимает.
- S20-M3: отчёт предлагает fake Session `{ state: 'needs_permission' }`. В `test/contract/orchestrator-continue.test.ts`
  Session живая (harness, `:165`), её состояние — из fake query; Ticket 08 описывает два способа получить
  `needs_permission`, не меняя существующие test-ы.
- S16-M2: viewer в ответе stub-а gh фиксирован (`graphql.json`, `test/contract/pr-search.test.ts:110`), поэтому
  «второй viewer — новый аккаунт» stub не покажет. Ticket 02 проверяет то, что mutant точно меняет: `fromMemory`, число
  вызовов search и аккаунт, для которого спрошен token.

## Заметки прогонов

- Прогон 16: базовый запуск — 128 test-файлов, импортирующих 12 файлов, каждый по отдельности. Красные на базе, не
  засчитаны (все — test-ы file watcher, вероятно fseventsd на этом Mac): results-list (2 из 23), workflow-read-from-main
  (2 из 17), workflow-reader (4 из 112), profile-move (1 из 7), harness-script-env (1 из 11). Ложные убийства
  перепроверены: mutant `epic.ts:292` сначала уронил один test watcher-а в epic-read, два повтора прошли — считается
  выжившим. Electron — установленный в основном checkout 44.10.2, только на чтение, через
  `ELECTRON_OVERRIDE_DIST_PATH`.
- Прогон 20: на базе все 67 test-файлов зелёные с первого раза; test-ы, зависящие от времени file watch, падали в
  поздних запусках и на чистом дереве (results-list `:309`, `:327`, `:452`; epic-read `:502`) — не засчитаны. У
  `limits.ts` 54 импортёра, запускались 8 test-файлов Limits. Самые долгие — app-orchestrators-pause (183 s),
  codex-auto-continue и link-short-drop (по 112 s). e2e не запускались.
- Прогон 23: 23 test-файла зелёные на базе, кроме results-list (watcher-test-ы `:309`, `:318`, `:327`, `:452`, `:589`
  красные в 2 из 3 базовых запусков). Mutant-ы `results/sources.ts` судили остальные test-ы results-list и
  card-pictures, main-thread-budget. `DetailPanel.tsx` не импортирует ни один test: его рисуют flight-recorder-detail и
  flight-recorder-view через `RunHistoryView`; все 7 mutant-ов пережили оба. Один mutant `Library.tsx` (`:140`) сломал
  синтаксис и сделан заново на `:141`, не засчитан. Весь прогон около 75 минут.
- Метод всех прогонов: один test-файл на запуск, самый близкий первым, предел 5 минут; mutant убит на первом красном
  файле, выживший прогнан против всех файлов, которые импортируют (рисуют) модуль. Test-ы, которые читают модуль через
  другой модуль (как workflow-read-from-main через читатель workflow), в этот набор не входят — отсюда S20-M5.
- Группировка: один Ticket на модуль и один test-файл. S20-M1 и S20-M2 (`limits.ts`) проверяются в одном
  `test/contract/limits-accounts.test.ts`, S23-M1 … S23-M3 (`by-button.ts`) — в `test/contract/story-by-button.test.ts`,
  S23-M5 и S23-M6 (`results/sources.ts`) — в `test/contract/results-list.test.ts`, S23-M8 и S23-M9 (`DetailPanel.tsx`) —
  в `test/unit/flight-recorder-detail.test.tsx`, S23-M10 и S23-M11 (`Library.tsx`) — в `test/unit/library-view.test.tsx`.
  Поэтому Ticket-ов 13 на 19 находок.
- `test/contract/results-list.test.ts` содержит test-ы watcher-а, красные на этом Mac и без mutant-а. Ticket 05
  запускает новые test-ы по имени (`-t`), а остальные test-ы файла судит по CI.

## Дубликаты и пересечения

Открытые Ticket-ы (`Status: open`, `claimed`, `blocked` в `.scratch/*/issues/`) на `171ecb27b` и открытые PR
(`gh pr list --state open --json number,headRefName,files --limit 100`) искали по путям выживших mutant-ов и их
test-файлов.

| Находка | Вердикт | Где |
|---|---|---|
| SX-1 (Ticket 13) | new; общий test-файл | открытый Ticket `mutation-2026-12-13-r11/05` (вход в другой организации, PR #3031) дописывает test в `test/unit/settings-vendor-accounts.test.tsx`, блок «a Vendor with two accounts», про другой mutant той же строки (`VendorsSection.tsx:93`, часть про организацию). Поэтому Ticket 13 — в последней волне: он начинается после того, как PR #3031 придёт на main |
| S23-M10, S23-M11 (Ticket 12) | new; общий файл | Ticket `worfy-polish/230` (blocked, Library в бюджете кадров на CI Mac) называет `src/renderer/results/Library.tsx` (`watchNearIn`) и `test/unit/library-view.test.tsx`. Его test-ы очереди картинок уже на main (`:683`); Ticket 12 дописывает test рядом. Кто приземляется вторым, делает rebase |
| SX-1 (Ticket 13) | new | `worfy-accounts/08` (open) называет `src/renderer/settings/VendorsSection.tsx` (кнопка Add account), не `sameSignIn` |
| S20-M1, S20-M2 (Ticket 01) | new | `worfy-polish/47` (open, flaky e2e на Windows) упоминает `LimitsTracker.watchStatusline` в `src/main/agent/limits.ts`, не `forAccounts` и не `isFirstAccount`; `limits-accounts.test.ts` он не трогает |
| остальные (Ticket-ы 02–11) | new | открытых Ticket-ов и PR, которые меняют эти строки или дописывают эти test-файлы, нет |

## Волны

| Ticket | Файлы (Где в коде) | Migration | Волна |
|---|---|---|---|
| 01 | `src/main/agent/limits.ts`, `src/main/agent/project-limits.ts`, `test/contract/limits-accounts.test.ts` | no | 1 |
| 02 | `src/main/github/pr-search.ts`, `test/contract/pr-search.test.ts` | no | 1 |
| 03 | `src/main/stories/by-button.ts`, `src/main/ipc/stories.ts`, `test/contract/story-by-button.test.ts` | no | 1 |
| 04 | `src/main/harness/migrate/restore.ts`, `src/main/harness/migrate/apply.ts`, `test/contract/harness-migrate-boundaries.test.ts`, `test/contract/harness-migrate-harness.ts` | no | 1 |
| 05 | `src/main/results/sources.ts`, `src/main/product/topic.ts`, `src/main/cards/store.ts`, `test/contract/results-list.test.ts` | no | 1 |
| 06 | `src/main/product/save-signal.ts`, `test/contract/product-save-signal.test.ts` | no | 1 |
| 07 | `src/main/work-track/service.ts`, `test/contract/work-track-service.test.ts` | no | 1 |
| 08 | `src/main/agent/orchestrator-continue.ts`, `test/contract/orchestrator-continue.test.ts` | no | 1 |
| 09 | `src/main/asks/sources.ts`, `test/contract/asks-hub.test.ts` | no | 1 |
| 10 | `src/main/assistant/window/view.ts`, `src/main/assistant/duties/duties.ts`, `test/unit/assistant-window.test.ts` | no | 1 |
| 11 | `src/renderer/flight-recorder/DetailPanel.tsx`, `test/unit/flight-recorder-detail.test.tsx` | no | 1 |
| 12 | `src/renderer/results/Library.tsx`, `src/shared/results/library.ts`, `test/unit/library-view.test.tsx` | no | 1 |
| 13 | `src/renderer/settings/VendorsSection.tsx`, `test/unit/settings-vendor-accounts.test.tsx` | no | 2 |

Общих файлов (ни кода, ни test-ов) у Ticket-ов Epic-а нет, поэтому Ticket-ы 01–12 — во Волне 1. Ticket 13 — во Волне 2:
его test-файл дописывает открытый Ticket `mutation-2026-12-13-r11/05` (PR #3031), и Ticket 13 начинается, когда тот
придёт на main. `project-limits.ts`, `ipc/stories.ts`, `apply.ts`, `harness-migrate-harness.ts`, `topic.ts`,
`cards/store.ts`, `duties.ts` и `shared/results/library.ts` Ticket-ы только читают. `Blocked by` нет ни у одного
Ticket-а, миграций в проекте нет.
