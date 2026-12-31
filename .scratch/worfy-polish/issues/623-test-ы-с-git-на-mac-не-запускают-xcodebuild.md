# 623: test-ы с git на Mac не запускают `xcodebuild` при каждом вызове

Type: task
Status: done 2026-12-31T12:36Z
PR: #3725
Blocked by: None — can start immediately
Source: замер 2026-12-31 на Mac владельца; нагрузка 290–390 при пяти одновременных запусках test-ов

Глубина review — `low`.

## Что получает человек

Полный набор test-ов на Mac с Xcode идёт в несколько раз быстрее, а компьютер при этом не задыхается.

## Что сейчас

`/usr/bin/git` на Mac — прослойка, которая ищет настоящий git через Xcode. Когда выбран Xcode, а домашняя папка новая, она каждый раз запускает `xcodebuild -license check`: 270 ms вместо 20 ms на вызов. У каждого test-а домашняя папка своя.

`test/contract/changes-read.test.ts`, 90 test-ов: 196 и 140 s через прослойку, 37 s с настоящим git первым в PATH. С Command Line Tools вместо Xcode прослойка быстрая, поэтому раньше этого не было видно.

## Что делаем

1. `scripts/vitest-electron.mjs` на macOS один раз спрашивает `xcrun --find git` и ставит в начало PATH папку, где лежит только ссылка на этот git, а не весь набор программ Xcode. Не нашёл — PATH прежний, без отказа.
2. То же для shell test-ов Harness-а, где они запускаются одним местом.
3. `WORFY_INSIGHTS_URL` не доходит до test-ов: `scripts/vitest-electron.mjs` убирает её из окружения. Session, которую запустила worfy с этим адресом, передаёт его дальше, и `test/unit/insights-start.test.ts` («a quit before that starts nothing») красный; а test не должен знать настоящий адрес сервера.
4. Test, которому нужен PATH без git, продолжает получать его: он задаёт свой PATH сам.

## Готово, когда

- [ ] Test: на macOS у дочернего процесса первый в PATH — папка с одним git; при отказе `xcrun` PATH прежний; на Windows и Linux ничего не меняется.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/vitest-electron.test.ts test/unit/no-rmsync.test.ts test/unit/insights-start.test.ts` exit 0 · mac - · 0a9c436a9201e832b8fc2d88d59196bd083bcdb1
  - evidence: review pass · PR #3723 · - - · 941359491d9514ca75a6bc21518fa9dfba721ba2
- [ ] Test: `WORFY_INSIGHTS_URL` вызывающего нет в окружении test-ов.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/vitest-electron.test.ts test/unit/no-rmsync.test.ts test/unit/insights-start.test.ts` exit 0 · mac - · 0a9c436a9201e832b8fc2d88d59196bd083bcdb1
  - evidence: review pass · PR #3723 · - - · 941359491d9514ca75a6bc21518fa9dfba721ba2
- [ ] Замер до и после на трёх файлах test-ов с git — в «Итог».
  - evidence: test-run pass · `node scripts/vitest-electron.mjs <file>`, each alone, before and after: test/contract/changes-read.test.ts, main-branch, add-project-git exit 0 · mac - · 0a9c436a9201e832b8fc2d88d59196bd083bcdb1
  - evidence: review pass · PR #3723 · - - · 941359491d9514ca75a6bc21518fa9dfba721ba2
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.

## Где в коде

- `scripts/vitest-electron.mjs`; test-ы, которые запускают его: `git grep -l vitest-electron test`

## Итог

- **До кода.** Один запрос qmd: запрета на это решение нет. Рядом ticket 593 (git, остановленный лицензией Xcode) — он о самом приложении, не о запуске test-ов.
- **Что меняется для человека.** `pnpm test` на Mac с Xcode сам берёт настоящий git; настраивать ничего не нужно.

**Замер.** 2026-12-31, один и тот же Mac, `node scripts/vitest-electron.mjs <файл>`, по одному запуску, средняя нагрузка 38–51 и до, и после (работали другие агенты).

| Файл | Test-ов | До, s | После, s |
|---|---|---|---|
| `test/contract/changes-read.test.ts` | 90 | 103,9 | 31,6 |
| `test/contract/main-branch.test.ts` | 19 | 20,5 | 4,1 |
| `test/contract/add-project-git.test.ts` | 17 | 5,7 | 2,3 |

- **Где лежит ссылка.** `node_modules/.cache/git-of-tests/<hash пути git>/git`. Папка названа по git, на который ссылается, и не меняется: одновременные запуски берут одну и ту же, другой Xcode получает свою, новых папок после запуска не остаётся. Работает и там, где `node_modules` — ссылка на чужой.
- **Когда PATH прежний.** `xcrun` отказал, не ответил за 5 s, назвал не файл или относительный путь; папку нельзя записать, или в ней уже другой git. В stderr ничего не пишется.
- **Уточнение к пункту 1.** PATH меняется, только когда первый git в нём — `/usr/bin/git`. Если раньше стоит другой (например, из Homebrew), он не прослойка, и остаётся он.
- **git за ссылкой находит свои программы.** Проверено на настоящем git Xcode с новой домашней папкой: `git submodule add`, `git merge --no-ff`, `git submodule status`.
- **Пункт 2, shell test-ы Harness-а.** Из `pnpm test` их запускает одно место, `test/harness-scripts-suite.ts`, и оно передаёт PATH дальше: они получают настоящий git без отдельной правки. Запуск руками, `bash harness/bin/tests/<имя>.test.sh`, общего места не имеет, и там всё по-прежнему.
- **Пункт 3.** `WORFY_INSIGHTS_URL` до test-ов не доходит на всех системах.
- **Пункт 4.** Test, который задаёт свой PATH, получает его как есть.
- **Правка вне списка файлов.** `scripts/ci-scope.mjs`: в строке `MACOS_PATHS` о запуске vitest назван `vitest-electron.test.ts`. Без этого красный `test/contract/ci-workflow.test.ts`: у файла появились test-ы только для macOS.
- **Правила сломаны по одному.** 11 раз, в копии дерева. Сначала два (предел времени `xcrun`, сравнение ссылки) ничего не краснили; test-ы исправлены, теперь краснеет каждый.
- **Не проверено.** Весь `pnpm test`, весь `pnpm lint` и gate fast (весь набор на этом Mac агентам запрещён): их держит `ci-ok`. Настоящие Windows и Linux: на Mac скрипту только сказано, что система другая. Mac с Command Line Tools без Xcode.
