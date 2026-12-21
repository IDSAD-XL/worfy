# 17: PR run видит то, что видит push run `main`

Type: task
Status: done 2026-12-21T04:56Z
PR: #3171
Branch: worfy-dev-speed/17
Blocked by: —
Source: аудит flaky test-ов 2026-12-13 (Orchestrator; 25 красных push run-ов `main` 2026-11-18 … 2026-12-12, код
прочитан на `origin/main` d9356bf99): 10 из 25 — детерминированные поломки, которых PR run не видел; [Ticket
10](10-повторный-замер.md), «Итог», метрика «Часы красного `main` в неделю» — 14.52 h (база 7.7 h), до 15 merge-ей с
кодом поверх красного push run-а в одном эпизоде.

Кто: агент. Глубина review — `medium`. Платформенный PR (workflow CI): Windows verdict до merge (ADR-0056).

## Что сделать

Аудит разделил 25 красных push run-ов `main` так: 10 — детерминированные поломки, которые PR run пропустил; 9 — два
e2e test-а бюджета времени на macOS runner-е (отдельные Ticket-ы); 6 — разовые flaky test-ы. Этот Ticket — про
первую группу: PR run должен прогонять то, что потом прогонит push run. Три случая из аудита и что уже сделано:

1. **Точная версия Node в CI, меняется только через PR.** Сейчас не закреплена: `.nvmrc` — `24`, все шаги
   `actions/setup-node` в `.github/workflows/ci.yml` и `windows-tests.yml` — `node-version: 24`. Node 24.23.0 пришёл
   с образом runner-а, не через PR, и три code push-а `main` подряд 2026-12-12 упали на
   `test/contract/harness-hook-stdin.test.ts` (SIGABRT; починено в worfy-polish 237, `ci.yml` и `.nvmrc` там не
   менялись). Сделать: полная версия в `.nvmrc` (текущая версия runner-а, на которой зелёный весь набор после
   worfy-polish 237), все `setup-node` читают её (`node-version-file: .nvmrc`), новая версия приходит PR-ом
   (Dependabot, если он умеет обновлять `.nvmrc`; иначе расписанный job CI, который открывает PR, или ручной PR —
   выбор и причина в «Итог»). Проверить, что `setup-node` с точной версией не берёт Node из образа runner-а молча (лог шага
   «Setup Node» печатает версию).
2. **e2e spec с проверками ширины и раскладки идёт на macOS и в PR run, если PR его выбирает.** Сейчас `macos-e2e`
   на PR гоняет smoke list `scripts/e2e-specs.table.json`, изменённые spec-и, spec-и, у которых каждый test
   пропускается на Windows, и spec-и macOS путей (`macosE2e` в `scripts/ci-scope.mjs`); остальные выбранные spec-и
   идут только в `windows-e2e`. Так `test/e2e/product-session.spec.ts:565` («a narrow chat column keeps the heading
   on one line…») на PR #2615 (worfy-project-panel 03) прошёл только на Windows, где шрифт уже, и красил `main` на
   каждом macOS run-е до worfy-polish 211. Сделать: список spec-ов, чьи проверки зависят от ширины текста и
   раскладки (размеры окна, `boundingBox`, «на одной строке», видимость сжимаемых chip-ов), в таблице spec-ов (новое
   поле рядом со `smoke`); такой spec, выбранный PR-ом для `windows-e2e`, идёт и в `macos-e2e`. Как отобрать spec-и
   в список и сколько их — в «Итог».
3. **Изменённый или новый unit / contract test идёт в PR run на всех системах push run-а, и не один раз.** Linux и
   Windows уже есть: изменённый test-файл всегда в списке `scripts/affected-tests.mjs` (правило 2). Нет macOS:
   `macos-tests` на PR гоняет только macOS-only файлы (`darwinTestFiles`) и только при macOS пути. Случай аудита —
   `test/contract/harness-install.test.ts:1628` («during an install it waits for the install…», PR #2317,
   worfy-polish 167): на PR зелёный на Linux и Windows, в push run-е висел на macOS, Linux и Windows; revert #2324.
   Причина — гонка в самом test-е, которая под лёгкой нагрузкой PR run-а проходила: 21 повтор локально дал
   зависание (worfy-polish 167, «Итог»). Значит, одной системы мало. Сделать: (а) изменённые и новые test-файлы PR-а
   идут и в `macos-tests` (выход `macos-tests-files` в `ci-scope.mjs`); (б) они же идут несколько раз подряд в одном
   из job-ов PR (vitest `repeats` или повтор списка) — сколько раз и в каком job-е, решает implementer по цене в
   минутах. Проверка: старая версия test-а из #2317 (`git show 6e602a77f`) в таком прогоне красная.
4. **Цена.** На free plan 5 macOS job-ов одновременно (шапка `ci-scope.mjs`). По PR-ам окна Ticket-а 10: у скольких
   PR пп. 2 и 3 добавили бы macOS job или spec-и, сколько минут и как меняется медиана code run-а PR (цель epic-а
   ≤ 15 min). Числа — в «Итог». Если медиана выходит за 15 min — вопрос владельцу с ценой, до merge.
5. Шапки `ci.yml`, `ci-scope.mjs`, `e2e-specs.table.json` (`about`); ADR-0081 (выбор test-ов на PR) — датированный
   Amendment о пп. 2 и 3.

## Где в коде

- `.nvmrc`, `.github/workflows/ci.yml` и `.github/workflows/windows-tests.yml` (шаги `actions/setup-node`, job
  `macos-tests`), `.github/dependabot.yml`
- `scripts/ci-scope.mjs` (`macosE2e`, `e2eSpecs`, выход `macos-tests-files`, шапка)
- `scripts/e2e-specs.table.json` (`smoke` и новое поле spec-ов раскладки)
- `test/contract/ci-workflow.test.ts`, `test/contract/ci-scope-e2e.test.ts`
- `docs/adr/0081-per-pr-linux-ci-shards-and-affected-tests.md` (Amendment)

## Готово, когда

- [ ] Версия Node в CI — одна точная, из `.nvmrc`; ни один шаг `setup-node` не пишет `node-version: 24`;
      `test/contract/ci-workflow.test.ts` проверяет это — красный до правки, exit 0 после; как приходит новая
      версия — в «Итог».
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/ci-workflow.test.ts test/contract/ci-scope-e2e.test.ts` exit 0 (457 passed); on the origin/main sources exit 1 (40 failed) · mac - · b42d68fa32c184c0701141a230284e89c9c81f73
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/ci-workflow.test.ts test/contract/ci-scope-e2e.test.ts test/unit/e2e-shard.test.ts` exit 0 (489 passed); mutant always-1-shard in macosPullRequestShards exit 1 (2 failed) · mac - · f9979dadf22d72726b5750906e810c64ad7cb6c8
- [ ] PR, который меняет код под `test/e2e/product-session.spec.ts` и не меняет сам spec, получает его в
      `macos-e2e-files` (`ci-scope.mjs`; test красный до правки, зелёный после); список spec-ов раскладки и правило
      отбора — в «Итог».
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/ci-workflow.test.ts test/contract/ci-scope-e2e.test.ts` exit 0 (457 passed); on the origin/main sources exit 1 (40 failed) · mac - · b42d68fa32c184c0701141a230284e89c9c81f73
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/ci-workflow.test.ts test/contract/ci-scope-e2e.test.ts test/unit/e2e-shard.test.ts` exit 0 (489 passed); mutant always-1-shard in macosPullRequestShards exit 1 (2 failed) · mac - · f9979dadf22d72726b5750906e810c64ad7cb6c8
- [ ] PR с изменённым test-файлом получает его в `macos-tests-files` и в повторный прогон; старый test #2317 в этом
      прогоне красный (запуск и exit code — в «Итог»).
  - evidence: test-run pass · `WORFY_TEST_FILES=test/contract/harness-install.test.ts node scripts/vitest-electron.mjs --shard=1/1 --repeats 9 -t <changedTestNames of 6e602a77f>` on the tree of 6e602a77f exit 1 (6 of 10 timeouts); contract tests exit 0 · mac - · b42d68fa32c184c0701141a230284e89c9c81f73
  - evidence: test-run pass · `node scripts/ci-scope.mjs` (PR outputs) then the repeat step `vitest --shard=1/1 --repeats 9 -t <changed-test-names>` on the 3 changed test files exit 0 (43 tests x10), `--repeated` exit 0; old symlink test under --repeats 9 exit 1 (EEXIST) · mac - · 5d58406c99dc195bc960e23ff51825c22087ffcb
- [ ] Таблица цены п. 4 в «Итог».
  - evidence: commit pass · worfy-dev-speed/17: a PR run sees what the main push run sees · - - · b42d68fa32c184c0701141a230284e89c9c81f73
  - evidence: commit pass · worfy-dev-speed/17: macos-e2e of a pull request splits in 2 past 7 min of tests · - - · f9979dadf22d72726b5750906e810c64ad7cb6c8
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR, включая Windows verdict.

## Итог

**2026-12-19, ветка `worfy-dev-speed/17`.**

**1. Node.** `.nvmrc` — `24.24.0`: на ней зелёный весь набор push run-а 50430518276 (db7f7e32a, после worfy-polish 237) —
шаг «Setup Node» в `linux-tests (1/3)`, `macos-tests (1/3)` и `windows (1/3)` напечатал `Found in cache @ …/node/24.24.0` и
`node: v24.24.0`. Все 11 шагов `actions/setup-node` (7 в `ci.yml`, 4 в `windows-tests.yml`) — `node-version-file: .nvmrc`,
`node-version: 24` нет ни в одном. Точную версию setup-node берёт из tool cache образа или скачивает; другую не берёт, лог
шага печатает её. Новая версия — **ручной PR**, который меняет `.nvmrc`: Dependabot `.nvmrc` не обновляет (такой экосистемы
у него нет), а PR, открытый расписанным job-ом с `GITHUB_TOKEN`, не запускает CI (GitHub не стартует workflow от событий
этого token-а) — нужен PAT или GitHub App, то есть секрет в репозитории ради события раз в несколько недель. Записано в
шапке `ci.yml` («The Node») и `.github/dependabot.yml`; README (строка о `.nvmrc`) поправлен. Test —
`ci-workflow.test.ts` «every setup-node step installs the one exact Node of .nvmrc»: на файлах `origin/main` красный, после
правки exit 0.

**2. Spec-и раскладки на macOS.** Поле `layout` таблицы `scripts/e2e-specs.table.json`, 12 spec-ов (секунды macOS по
`test/e2e/timings.json`): product-session 72.1, session-controls 134.8, first-run 41, checks-badges 23.9, session-view 22.1,
sidebar-rail 21.9, orchestrator 11.3, limits-vendors 10.8, limits 8.5, session-picker 8.1, toolbar 7.8, memory 4.7 — всего
367 s. Правило отбора: test, чья проверка меряет текст на шрифте системы — заголовок, подпись или строка на одной строке,
обрезана «…», переносится или помещается в ширину, chip уступает место в узкой колонке. Отбор — grep заголовков и
комментариев spec-ов по «one line», «cut», «…», «wrap», «fits», «narrow» и чтение каждого найденного test-а. Не вошли
spec-и, которые меряют только позиции и размеры без текста: `boundingBox` для клика (95 из 200 spec-ов), размер рамки
Browser (browser-viewport), breakpoint (code-story), ширина sidebar (sidebar-resize), px line height (epic-frame).
`macosE2e` добавляет spec-и списка, которые PR выбирает для `windows-e2e`; список не читается или называет несуществующий
spec — `macos-e2e` гоняет всё. Test — `ci-scope-e2e.test.ts` «a pull request that changes src/renderer/session/session.css
and no spec file runs product-session.spec.ts in macos-e2e…» (настоящая таблица и timings, путь из PR #2615): на
`origin/main` красный, после правки exit 0.

**3. Изменённые test-ы.** (а) Изменённый или новый файл `test/unit|contract/**/*.test.ts(x)`, который есть в HEAD, идёт в
`macos-tests-files` (`changedTestFiles`): без macOS пути — он один, часть 1/1; с macOS путём — после macOS-only файлов.
Имя, которое shell разрежет, — весь набор в трёх частях. (б) **Где и сколько:** в `linux-tests`, шаг «Run the changed tests
again, one shard», `--repeats 9` (каждый test 10 раз), каждый shard — свою часть изменённых файлов (`--shard`). Повторяются
только test-ы, которые diff добавляет или меняет (`changedTestNames`: строка diff внутри `it(…)` … `})`, название — в
`-t`), не весь файл: `harness-install.test.ts` идёт 136 s на Linux, весь файл ×10 — около 23 min. Linux — потому что
дешевле macOS и Windows и не critical path (`linux-tests` ≈ 4–5 min против ≈ 14.5 min у `windows (harness-scripts 2/3)`).
Правка helper-а, hook-а или import-а test-а не повторяется (только один прогон на трёх системах) — граница записана `shortcut:`-комментарием
у `changedTestPattern` в `ci-scope.mjs`; такой файл (и test, у которого название на строке после `it(`) называет note
`ci-scope`: «the changed lines of … name no test». В `changed-tests` идут только файлы, из которых прочитано название, и
шаг падает, когда `-t` не нашёл ни одного test-а в одном из них (`node scripts/ci-scope.mjs --repeated` по JSON report-у
vitest; test, пропущенный на этой системе через `skipIf`, считается найденным): иначе название, прочитанное неверно,
дало бы зелёный шаг без единого повтора. Файлы shell test-ов Harness (`harness-scripts-<n>.test.ts`) не идут ни в
`macos-tests`, ни в повтор: в `macos-tests` такой файл один оставлял vitest без файлов (`WORFY_TEST_EXCLUDE`) и валил
job; на Linux и Windows их гоняют свои шаги. **Проверка на старом test-е #2317:** дерево `git archive 6e602a77f` с `node_modules` этой ветки, команда
шага: `WORFY_TEST_FILES=test/contract/harness-install.test.ts node scripts/vitest-electron.mjs --shard=1/1 --repeats 9 -t
"<8 названий, которые changedTestNames даёт по diff 6e602a77f^..6e602a77f>"` — **exit 1**: «during an install it waits for
the install…» — timeout 45 s в 6 из 10 повторов, 7 остальных новых test-ов зелёные; тот же test одним прогоном — exit 0.
Запуск на Mac, не на Linux runner-е.

**4. Цена.** Окно Ticket-а 10: merge-и `main` 2026-11-30 … 12-07 (`git log --first-parent`), 183 с кодом. Правила, таблица и
список macOS-only файлов — этой ветки; время test-файлов — логи push run-а 50430518276 (3 части `linux-tests`, 3 части
`macos-tests`); e2e — `test/e2e/timings.json`. Скрипт — в scratchpad, только чтение git.

| Что добавляет PR run | PR с кодом | Минуты |
| --- | --- | --- |
| п. 3а: новый job `macos-tests (1/1)` (раньше job-а не было) | 125 из 183 (68 %) | test-ы: медиана 3.6 s, max 123 s; плюс установка job-а ≈ 2–3 min (оценка) |
| п. 3б: повтор изменённых test-ов в `linux-tests` | 159 (87 %) | медиана 9 s, max 412 s (1 PR дольше 5 min) |
| п. 2: spec-и `layout` в `macos-e2e` | 139 (76 %) | +367 s (все 12: `windows-e2e` этих PR гонит все spec-и); в одном shard-е `macos-e2e (1/1)` ≈ 6.0 → 12.1 min (установка 133 s, test-ы 225 → 592 s); по решению (в) — 2 shard-а по ≈ 300 s test-ов, ≈ 7 min каждый, второй macOS runner |

Медиана code run-а PR сейчас — **15.0 min** (206 зелёных PR run-ов дольше 4 min, 2026-12-13 … 12-19, `gh run list`);
critical path медианных run-ов (49082706427 и соседи) — `windows (harness-scripts 2/3)`, конец на 14.5 min, e2e в них не
было. пп. 3а и 3б в critical path не выходят. п. 2: у PR, который меняет app, `macos-e2e (1/1)` кончается на ≈ 12.1 min плюс
ожидание macOS runner-а — рядом с 14.5 min; оценка медианы после правки — **15–16 min**, то есть за целью 15 min.
**Решение владельца 2026-12-21: (в).** `macos-e2e` PR делится на 2 shard-а, когда test-ы выбранных spec-ов идут
дольше 7 min по macOS времени `test/e2e/timings.json` (`MACOS_E2E_PULL_REQUEST_SPLIT_SECONDS` = 420 s и
`macosPullRequestShards` в `scripts/ci-scope.mjs`; файл без времени считается самым долгим, как в `e2eShards`). Порог —
константа: время каждого spec-а таблица уже хранит, число shard-ов следует из суммы. Отбор spec-ов не меняется: все
spec-и `layout`, без сужения до `src/renderer/` (вариант (б) отклонён). Числа по таблице: smoke list — 157.6 s → 1 shard;
PR, который меняет `src/renderer/session/session.css` (случай #2615): 28 spec-ов (smoke list, 12 spec-ов `layout`,
spec-и, у которых каждый test пропускается на Windows), 604 s по оценке `scripts/e2e-shard.mjs` → 2 shard-а, 303.9 s и
300.4 s test-ов, с установкой 133 s ≈ 7.3 min каждый против ≈ 12 min в одном. Медиана code run-а PR — снова около
14.5 min critical path `windows (harness-scripts 2/3)`, не `macos-e2e`. Цена — второй macOS runner у 76 % PR с кодом (из
5 одновременных на free plan). Test-ы — `ci-scope-e2e.test.ts`: «splits macos-e2e of a pull request into 2 shards when
its tests take more than 7 min, 1 when they take less» и «… session.css … in 2 shards that together run the whole
selection» (объединение shard-ов `e2e-shard.mjs` равно выбору); mutant «порог всегда даёт 1 shard» красит оба. Записано
в шапке `ci.yml` (job `macos-e2e`) и `ci-scope.mjs`.
