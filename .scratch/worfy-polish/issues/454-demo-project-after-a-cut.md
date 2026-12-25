# 454 — Demo project создаётся и удаляется после обрыва

Type: task
Status: done 2026-12-25T16:09Z
PR: #3468
Branch: worfy-polish/454
Blocked by: —
Source: глубокий review «Projects и старт», 2026-12-25 (Opus и Fable; Demo нашли обе модели); показано чтением кода на ee1f15a52, test-ов ещё нет. Stop черновика Profile из того же отчёта отдан ticket-у 435, он держит `connect.ts`

Кто: агент. Глубина review — `medium`.

## Что происходит и что делаем

Сначала покажи каждый пункт красным test-ом. Если пункт не подтвердился, исправления не делай и напиши почему.

1. Создание demo оборвано (выход, crash) после записи Profile: запись `demo` пишется последней (`src/main/getting-started/demo.ts:321`, `:337`, `:343`, `:346`). Дальше «Create demo project» каждый раз берёт новую папку и отвечает «a Profile named worfy-demo that this demo did not create» (`:324-328`), хотя создал его он сам. До `project-connect` worfy пишет в состояние «создаётся» с папкой. Следующий вызов, если `profileIsOurs` подтверждает эту папку, снимает Profile, строку списка и папку и создаёт demo заново. Чужой Profile и чужая папка не трогаются никогда: удаляется только то, что подтверждено и записью, и Profile-ом. Файлы, которые человек положил в папку demo сам, не удаляются молча: правило то же, что у «Remove the demo project».
2. Удаление demo оборвано между снятием Profile (`src/main/getting-started/remove.ts:238`) и записью (`:252`): «Create demo project» отвечает ok и открывает Project без Profile (`demo.ts:195-204`, `:354`), «Remove the demo project» отказывает всегда (`remove.ts:135`, `:220-221`). Удаление, у которого Profile уже нет, а папка из записи есть, идёт дальше без шага Profile; `reopen` проверяет Profile.
3. Скрипт записи Profile для demo не знает о выходе worfy (`src/main/ipc/getting-started.ts:149`; у Add project `signal` есть, `src/main/ipc/projects.ts:123-129`). Сделай так же.

## Готово, когда

- [x] Test-ы на каждый пункт, красные без исправления: для 1 и 2 с временным Harness home и настоящим `project-connect`, обрыв до и после каждого шага; для 1 ещё чужой Profile с тем же именем и файл человека в папке.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9` on getting-started-remove, -demo and -quit-wiring.test.ts: exit 0; 28 of the new tests red without the fix, all three items among them · mac - · a3c53af837716dd037112874b29e10b6725f7204
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9` on getting-started-wiring, -remove and -demo.test.ts: exit 0, 87 passed; the dialog of the creation and the creation during a removal red without the fix · mac - · 98b661bf1c11d3b244c370c6e0aa73a14f5392fe
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9` on getting-started-wiring, -remove and -demo.test.ts: exit 0, 94 passed · mac - · 12cac4739d3489880b68e592978b129ed9ae7dea
- [x] Прежние test-ы Getting started зелёные, mutant-ы красные. `docs/features/onboarding.md` говорит то же, что код.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` over 9 more test files of Getting started and Remove project: exit 0; 34 mutants red, `pnpm typecheck` and `pnpm lint` exit 0 · mac - · a3c53af837716dd037112874b29e10b6725f7204
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` over 9 more test files of Getting started and Remove project: exit 0, 166 passed; 31 more mutants red, `pnpm typecheck` and ESLint on the changed files exit 0 · mac - · 98b661bf1c11d3b244c370c6e0aa73a14f5392fe
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` over 9 more test files of Getting started and Remove project: exit 0, 166 passed; 9 more mutants red, `pnpm typecheck` and ESLint on the changed files exit 0 · mac - · 12cac4739d3489880b68e592978b129ed9ae7dea
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3460 · - - · 0128561ac7404f72322c6baa87addd35fbe2b42c

## Где в коде

- `src/main/getting-started/demo.ts`, `src/main/getting-started/remove.ts`, `src/main/getting-started/state.ts`, `src/main/ipc/getting-started.ts`

## Итог

Все три пункта подтвердились красными test-ами.

- **Создание оборвано.** Папка пишется в `getting-started.json` (`creatingDemo`) до `project-connect`. Следующий «Create demo project» снимает Profile, строку списка и папку, если эту папку называют и запись, и gate registry, и создаёт demo заново. Папка данных
  Project-а остаётся: новое demo на том же месте берёт её Canvas.
- **Файлы человека.** Папка удаляется без вопроса, только если она ровно такая, какой её оставило создание: digest всей папки вместе с `.git` пишется в `creatingDemo`, index проверяет `git status`. При любом отличии или если в ней работает Session или Terminal, спрашивает системное окно «Create the demo project again?». «Cancel» ничего не меняет, создание отвечает причиной. Оба окна, создания и удаления, называют git worktrees этого репозитория в других папках.
- **Папка без Profile** (обрыв раньше `project-connect`) остаётся, demo получает следующее имя. Подтвердить её нечем.
- **Удаление оборвано.** «Remove the demo project» идёт дальше без шага Profile, если `bin/profile` отвечает кодом 3, ни одна запись gate registry с именем `worfy-demo` не называет другую папку, а в папке лежат git и Ticket demo. Проверка содержимого добавлена сверх ticket-а: без неё чужая папка на месте demo ушла бы по одной записи. Вопрос задаётся всегда.
- **«Create demo project» для demo без Profile** подключает ту же папку к Harness заново, ничего не удаляя, и открывает Orchestrator с моделью из записи. Если на месте demo лежит другая папка, снимается только запись.
- **Выход worfy.** `project-connect` demo получает сигнал `will-quit`, и при создании, и при удалении. Раньше его обрывал только самый конец процесса worfy (`killRunningHarnessScripts`), поэтому Profile мог записаться уже после `will-quit`. Убитый на записи скрипт оставляет `creatingDemo`, и следующее создание снимает Profile.

Что стоит знать:

- Demo, оборванное прежней версией worfy, записи не имеет: его Profile по-прежнему убирается вручную или через «Remove project…» его строки.
- Не распознаётся обрыв внутри самого `project-connect` при записи, между папкой Profile и gate registry: это две соседние синхронные записи скрипта Harness.
- Если удаление оборвано после того, как строка ушла из списка, а шаг 6 не отмечен, панель Getting started не предлагает ни «Create», ни «Remove». Это renderer, вне следа ticket-а.
- Test отката после ошибки `project-connect` раньше проверял, что `getting-started.json` нет. Теперь файл есть, и test проверяет, что в нём нет ни `demo`, ни `creatingDemo`.

### После review (первый круг)

- **[med] Вопрос не открывался.** Default export `src/main/ipc/getting-started.ts` терял `confirm`, поэтому создание поверх изменённой папки отказывало всегда. Теперь `confirm` обязателен, а `test/contract/getting-started-wiring.test.ts` проверяет сам default export с подменённым `dialog`: вопрос создания, вопрос удаления, шаги, модель Orchestrator-а, сигнал выхода. Он заменил `getting-started-quit-wiring.test.ts`.
- **Работа внутри `.git`.** Commit, stash, hook, config и файл из `.gitignore` теперь меняют digest, и worfy спрашивает.
- **Orchestrator** закрыт до конца удаления папки: test проверяет порядок.
- **`project-connect --remove` убит посередине.** Если Profile ушёл, а запись в gate registry осталась, создание отказывает и говорит, что убрать из `gate/config.json`; удаление идёт до конца. Саму запись worfy не правит: это дело `harness/bin/project-connect`, вне следа ticket-а.
- **Создание во время удаления** ждёт его конца, и наоборот: очередь одна (`DemoQueue`).
- **Найдено test-ом по дороге.** Если `--remove` убит до своего commit-а, прежний Profile остаётся в git Harness home, и такой же новый Profile отказывал каждый раз с «nothing to commit». Теперь в правилах Profile demo последней строкой стоит время подключения, и тексты всегда разные.
- Не обработан `index.lock`, который остаётся в Harness home после убитого git: `project-connect` отказывает словами git.

### После review (второй круг)

- **Большая папка.** Содержимое читается, только если число записей и общий размер те же, что оставило создание; обход останавливается на первой лишней записи. Чтение асинхронное, окна worfy не ждут.
- **Очередь.** Test держит `catch` в `DemoQueue`: ошибка до начала одного действия не останавливает следующие.
- **Ссылка человека** внутри `.git`, другое место ссылки из git template и другой файл того же размера вызывают вопрос: на каждый случай есть test.

Проверено: test-ы с временными домашней папкой и Harness home, настоящие git и `project-connect`; `--repeats 9`, `pnpm typecheck`, ESLint; mutant-ы красные: 34 до review и 40 после. Не проверялись окно Electron, e2e и Windows; gate fast не запускался, полный run делает CI.
