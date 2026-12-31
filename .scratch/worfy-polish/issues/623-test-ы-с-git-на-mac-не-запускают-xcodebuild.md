# 623: test-ы с git на Mac не запускают `xcodebuild` при каждом вызове

Type: task
Status: open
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
- [ ] Test: `WORFY_INSIGHTS_URL` вызывающего нет в окружении test-ов.
- [ ] Замер до и после на трёх файлах test-ов с git — в «Итог».
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.

## Где в коде

- `scripts/vitest-electron.mjs`; test-ы, которые запускают его: `git grep -l vitest-electron test`
