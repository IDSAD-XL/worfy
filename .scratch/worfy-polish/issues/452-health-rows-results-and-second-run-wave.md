# 452 — Health говорит правду о gh и втором аккаунте, Run wave не отправляется дважды, Results не хранит старое

Type: task
Status: done 2026-12-25T16:09Z
PR: #3468
Branch: worfy-polish/452
Blocked by: 436
Source: глубокий review GitHub, First run и Results (Opus, Fable), 2026-12-25; показано чтением кода на ee1f15a52, test-ов ещё нет

Кто: агент. Глубина review — `medium`.

## Что происходит и что делаем

Сначала покажи каждый пункт красным test-ом. Если пункт не подтвердился, исправления не делай и напиши почему.

1. `gh auth status` не ответил за 15 с, и строка GitHub accounts красная: «not signed in to any GitHub host», при старте само открывается First run (`src/main/first-run/checks.ts:549-575`, `tools.ts:124-127`). Без ответа строка — `unknown` с «Couldn't check…», без кнопки Sign in. Та же копия правила в `harness/bin/machine-check:117`. Строка проверяется снова, когда окно получает focus, как `github-access`.
2. «Limits from terminal» показывает OK, хотя второй аккаунт Claude Code не подключён, и «Set up…» пропадает (`checks.ts:527-535`, `actions.ts:334`, `src/main/ipc/first-run.ts:254-263`). Проверка смотрит все аккаунты и называет, какой не подключён; действие читает их список в момент клика.
3. Повторный клик Run wave, пока Orchestrator не взял Ticket-ы, отправляет тот же текст ещё раз (`src/main/actions/launch.ts:481-485`, `:581-596`). Пока Wave этого Epic-а отправлена и ещё стоит в очереди или идёт, второй запуск отказан с причиной, как у PR follow (`:402-420`); из Command palette тоже. Wave, которая кончилась или была убрана из очереди, следующему запуску не мешает. Autopilot не меняется.
4. Results: ушли из раздела во время чтения, создали Code story кнопкой, и её нет в списке до следующего открытия (`src/main/results/sources.ts:284`, `:447-454`, `hub.ts:104-113`). Чтение, законченное после ухода, не попадает в cache.
5. Добавлено координатором 2026-12-25 (глубокий review старта, находка 2): то же в строках инструментов. `src/main/first-run/tools.ts:124-127` отвечает на timeout `code: null, missing: false`, и `tool` и `node` в `checks.ts` делают из этого красную строку «Reinstall it», а First run открывается сам при старте. Одно правило в `runTool` (`timedOut`): git, gh, jq и node, которые не ответили вовремя, — `unknown`, «Couldn't check», и First run из-за них не открывается. Инструмент, которого нет или который ответил ошибкой, остаётся как был.

Test не даёт gh и git дойти до github.com.

## Готово, когда

- [x] Test-ы на каждый пункт, красные без исправления.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9` on the 7 changed test files: exit 0; the new tests red without the fix · mac - · 7fd23837f6585307f3aa593c548077a8b7ab0cac
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9` on the 4 test files changed after review round 1: exit 0 · mac - · 3930a4fbc1657e332f10af00d0469cb454b38569
- [x] git, gh, jq и node без ответа за отведённое время — `unknown`, и First run из-за них не открывается; test с программой, которая не отвечает, для git и node.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/contract/first-run-checks.test.ts` exit 0 · mac - · 7fd23837f6585307f3aa593c548077a8b7ab0cac
- [x] Прежние test-ы First run, Health, Run wave и Results зелёные, mutant-ы красные. Страницы `docs/features` говорят то же, что код.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` over 60 test files of the touched modules: exit 0; 23 mutants red, `pnpm typecheck` exit 0 · mac - · 7fd23837f6585307f3aa593c548077a8b7ab0cac
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` over 23 neighbour test files after review round 1: exit 0; 18 mutants red, tsc on the 4 projects exit 0 · mac - · 3930a4fbc1657e332f10af00d0469cb454b38569
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3457 · - - · 0128561ac7404f72322c6baa87addd35fbe2b42c

## Где в коде

- `src/main/first-run/`, `src/main/ipc/first-run.ts`, `harness/bin/machine-check`, `src/main/actions/launch.ts`, `src/main/results/`

## Итог

Подтвердились все пять пунктов: для каждого есть test, красный без исправления. Ветка стоит на Ticket-е 436.

**1. `gh auth status` без ответа**

- Строка GitHub accounts — `unknown`, «Couldn't check: gh did not answer within 15 s», без «Sign in…» и без команды. Это правило действует и тогда, когда gh завершён сигналом или выдал слишком много текста: про вход и тогда ничего не известно.
- `harness/bin/machine-check` печатает ту же строку.
- Строка проверяется снова, когда окно получает focus, если она не в `ok` и ей больше 5 минут (`ghAuthCheck`, `src/main/ipc/first-run.ts`). Ответ попадает и в отметку о закрытии First run: сбой, который человек уже видел, не открывает окно при следующем старте.

**2. «Limits from terminal»**

- Проверка смотрит все аккаунты Claude Code, папка которых есть, и называет по имени каждый, где нет bridge. При одном аккаунте текст прежний.
- «Set up…» читает список аккаунтов при каждом клике.
- Если хотя бы одному аккаунту bridge поставить нельзя, кнопки нет: действие тогда не пишет никому.

**3. Run wave**

- Повторный запуск отказан с причиной: Wave отправляется, стоит в очереди или идёт. Идёт она, пока жив turn или фоновые задачи, начатые после её начала. Задача, которая жила раньше (например, dev server), не считается. Если держат только задачи, отказ называет первую и число остальных и говорит, что делать: подождать или попросить Orchestrator их остановить. Command palette вызывает тот же метод.
- Память о Wave хранит новый `src/main/actions/sent-waves.ts`, а не запись Binding, как у PR follow: Binding остаётся после удаления из очереди, и его перезаписывает следующая Wave.
- Wave, которая кончилась или была убрана из очереди, ничего не держит. Autopilot не изменён.
- Предел: «continue» для Wave без фоновых задач считается другим сообщением, и следующий клик пройдёт. После restart worfy о Wave не помнит. Задача, о которой человек попросил, пока живы задачи Wave, считается её задачей; отказ её называет. Драйвер Codex о фоновых задачах не сообщает, поэтому там Wave кончается вместе со своим turn-ом.
- Имя задачи в отказе маскируется целиком, прежде чем обрезается до 60 символов, а скрытые символы в нём видны как `\u001B`.
- `test/e2e/ship-ticket.spec.ts` ждал, что второй клик встанет в очередь; теперь ждёт отказа. Локально e2e не запускался.

**4. Results**

- Прочитанные stories остаются в памяти, только пока за Project-ом следит окно. Остальные caches этого чтения не хранят старое: времена commit-ов лежат по SHA, списки папок каждое чтение пишет заново.

**5. git, gh, jq и node без ответа**

- `runTool` отдаёт `timedOut`, строка — `unknown` без «Reinstall it», и First run из-за неё не открывается. Инструмент, которого нет или который ответил ошибкой, остался красным.
- jq на Windows не обязателен: без ответа он `warn`, и machine-check кончается с exit 0, как и без jq.
- Следствие: `unknown` не мешает шагу 1 Getting started, как и у других строк (`firstRunPasses`, `src/main/getting-started/progress.ts`). Раньше timeout git или node этот шаг задерживал.

Не тронуто: окно First run и sidebar сами добавляют «Couldn't check:» к тексту, который уже с него начинается (`src/renderer/shell/FirstRunChecks.tsx`, `src/renderer/shell/Sidebar.tsx`), поэтому слова видны дважды. Так было и раньше у timeout GitHub; файлы вне Ticket-а.

Проверено: изменённые test-файлы с `--repeats 9`, test-файлы затронутых модулей по одному, `pnpm typecheck`, eslint на изменённых файлах; 23 mutant-а красные. После review, круг 1: четыре изменённых test-файла с `--repeats 9`, 23 соседних по одному раз, ещё 18 mutant-ов красные, среди них пять, которые раньше выживали. После круга 2: `test/contract/run-wave-again.test.ts` с `--repeats 9`, 9 соседних test-файлов, ещё 6 mutant-ов красные.

Не проверялись окно Electron, e2e, настоящие gh, claude и codex и Windows; gate fast не запускался, полный run делает CI.
