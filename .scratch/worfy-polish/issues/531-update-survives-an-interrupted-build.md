# 531: Update переживает прерванную сборку, не подменяет работающую копию и не жалуется зря

Type: task
Status: done 2026-12-28T08:55Z
PR: #3590
Blocked by: None — can start immediately
Source: поиск ошибок 2026-12-28, область «update», head `17d054100`

Кто: агент. Глубина review — `high`: Update заменяет приложение. Номера строк — по этому head.

## Что получает человек

Выход из worfy во время сборки не ломает следующие Update. worfy, открытый из Dock посреди перезапуска, не подменяется на ходу. Жалоба на Harness исчезает, когда он встал.

## Что делаем

1. **[med] `index.lock` после прерванного git** (`src/main/update/build.ts:285-301`, `:365`, `:439`, `:457`): перед git-шагами убрать замки, оставленные мёртвым процессом (`index.lock`, `config.lock`, `HEAD.lock`, `shallow.lock`),
   только внутри clone worfy и только когда собственной сборки нет; при втором процессе сборки ничего не трогать. Недоделанный clone чинится сам или делается заново.
2. **[med] Копия, запущенная во время `ditto`** (`scripts/install-stable.mjs:1110`, `:1245-1246`): ещё одна проверка прямо перед `swapIn`; отказ оставляет прежнюю копию целой, готовая сборка остаётся `ready`, человек видит, что делать.
   Старая копия, открытая в этот миг, не помечает `restart.json` как `harnessTaken` за новую (`src/main/update/harness-after-update.ts:78`, `:93-95`).
3. **[low] «The Harness was not updated» при каждом старте** (`harness-after-update.ts:94`, `:95`, `:106`, `:134`; `src/renderer/update/toasts.ts:251`): поле сбрасывается, когда проверка видит `installed`.
4. **Подозрения, проверить:** `rolledBackFrom` короткий, а `check.ts:81` сравнивает строго; `result.json` не записался — старая копия открывается молча (`restart.ts:194-198`); `worfy-stable.json` не записался после замены
   (`install-stable.mjs:1267-1271`); `pnpm install` без TTY после смены store; `install-stable.mjs:178` и чужая команда с путём копии в аргументах (`tail -f`).

## Готово, когда

- [ ] Пункт 1: test с настоящим git, убитым во время checkout и во время первого clone; следующая сборка проходит. Замок живого процесса не удаляется.
  - evidence: test-run pass · `pnpm test test/contract/update-build.test.ts test/unit/update-left-process.test.ts` exit 0 · mac - · decb522a8c82d1154319afb372412a496f8550f3
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/update-build.test.ts test/unit/update-left-process.test.ts` exit 0 · mac - · 69bb4bb6149cb615052a7567c6edb42aa2deffa6
  - evidence: review pass · PR #3583 · - - · 6536c966a73f1c9e41ab1e214fbe02a0441a0642
- [ ] Пункт 2: test на копию, запущенную после начала копирования; прежняя копия цела, повтор проходит.
  - evidence: test-run pass · `pnpm test test/unit/install-stable-update.test.ts test/unit/update-restart-late.test.ts test/contract/update-harness.test.ts` exit 0 · mac - · decb522a8c82d1154319afb372412a496f8550f3
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/install-stable-update.test.ts test/unit/update-restart-late.test.ts test/contract/update-harness.test.ts` exit 0 · mac - · 69bb4bb6149cb615052a7567c6edb42aa2deffa6
  - evidence: review pass · PR #3583 · - - · 6536c966a73f1c9e41ab1e214fbe02a0441a0642
- [ ] Пункт 3: test, красный без исправления.
  - evidence: test-run pass · `pnpm test test/unit/update-harness-lag.test.ts` exit 0, red without the fix · mac - · decb522a8c82d1154319afb372412a496f8550f3
  - evidence: review pass · PR #3583 · - - · 6536c966a73f1c9e41ab1e214fbe02a0441a0642
- [ ] Каждое подозрение подтверждено и исправлено или записано в «Итог».
  - evidence: test-run pass · `pnpm test test/unit/update-check.test.ts test/unit/update-restart-late.test.ts test/unit/install-stable-functions.test.ts test/contract/update-build.test.ts` exit 0 · mac - · decb522a8c82d1154319afb372412a496f8550f3
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/update-check.test.ts test/unit/update-restart-late.test.ts test/unit/install-stable-functions.test.ts test/contract/update-build.test.ts` exit 0 · mac - · 69bb4bb6149cb615052a7567c6edb42aa2deffa6
  - evidence: review pass · PR #3583 · - - · 6536c966a73f1c9e41ab1e214fbe02a0441a0642
- [ ] CI PR-а зелёный на трёх системах.

## Где в коде

- `src/main/update/`, `scripts/install-stable.mjs`, `src/renderer/update/toasts.ts`

## Итог

Подтвердились все три пункта и все пять подозрений.

1. **Прерванная сборка.** В состояние Update-а пишется процесс идущего шага (`buildProcess`: pid и время). Перед первым git-шагом следующая сборка
   ждёт его до 10 секунд. Если он ещё работает, сборка кончается с причиной и ничего не трогает: ни замков, ни `dist`, ни clone. Иначе она
   убирает `index.lock`, `config.lock`, `HEAD.lock`, `shallow.lock`, а также замок `refs/remotes/origin/main` и `reftable/tables.list.lock`. Делает она это только в
   собственном clone и не по ссылке. Clone без `HEAD`, remote, папки объектов или refs делается заново. Отданный системой заново pid узнаётся по времени старта; если время неизвестно,
   процесс считается живым.
2. **worfy, открытый посреди перезапуска.** `scripts/install-stable.mjs` смотрит на процессы ещё раз прямо перед заменой, и при Update, и при возврате. При отказе прежняя
   копия цела, сборка остаётся `ready`. Человек видит: «worfy was opened before the restart had ended: press Restart now again. Nothing was changed.»
   `restart.json` называет процесс замены (`helper`): открытая рано копия ждёт его конца, показывает итог в открытом окне, а новый перезапуск до этого отклоняет.
   Запись `restart.json` помечает только та копия, которую она называет.
3. **«The Harness was not updated».** Поле сбрасывается, когда проверка Harness-а видит `installed`, кто бы его ни поставил.
4. **Подозрения:**
   - короткий `rolledBackFrom` сравнивается с полным SHA через `sameCommit`;
   - без `result.json` старая копия говорит один раз: «the restart left no result, and <версия> runs»;
   - если `worfy-stable.json` не записался, а работает новая копия, Update считается установленным;
   - `pnpm install` без TTY: на настоящем pnpm 11.22.0 после смены store exit code 1, `ERR_PNPM_ABORTED_REMOVE_MODULES_DIR_NO_TTY`. С
     `--config.confirmModulesPurge=false` exit code 0. Переменная `pnpm_config_confirm_modules_purge` не помогла;
   - `tail -f` с путём копии больше не процесс копии. node, python и shell, которые запускают script из копии, считаются по-прежнему.

После review (REJECTED, один med; взяты он и все low):

- **med:** сборка, которая падала раньше взгляда на прежний шаг (нет pnpm, нет окружения, полный диск), забывала его и убирала `dist` под живым шагом. Теперь
  этот взгляд стоит первым, а без ответа запись, замок и `dist` остаются.
- Ожидание процесса замены кончается с его `result.json` или через 10 минут, даже если в его группе процессов кто-то живёт. Git в clone не запускает fsmonitor daemon.
- Fetch идёт с `--no-tags`: замок, оставшийся на tag-е, сборке не мешает.
- Группа процессов без лидера, записанная до старта системы, считается законченной: после перезагрузки номер мог достаться другим.
- `slow.sh` из test-ов кончается и без своего файла, так что красный test не оставляет вечных процессов.
- На macOS worfy, открытый руками, пока завершаются дети старой копии, получает отказ сразу и со словами, что делать.
- Script из копии узнаётся и у node по пути с пробелом, у framework Python, `node24`, fish, ksh, perl и ruby.
- На три выживших mutant-а есть test-ы.

С какого Update-а работает:

- **Уже в том, который это приносит:** всё в `scripts/install-stable.mjs` (взгляд перед заменой, правило о `tail -f`, текст отказа, отказ сразу на macOS). Script берётся из clone на новом commit-е, а не из старой копии.
- **С первого старта новой копии:** сброс жалобы на Harness, короткий `rolledBackFrom`, «работает новая копия, значит установлено».
- **Со следующего Update-а:** замки и процесс шага сборки, настройка pnpm, `helper` в `restart.json`, поздний итог, запись, которую старая копия не трогает.

Что осталось:

- Между последним взглядом и переименованием папки есть доля секунды; копия, открытая в неё, не видна.
- Clone с повреждёнными index или объектами (пропало питание) сам не чинится: нужно удалить папку `repo`.
- После неудачного переименования при возврате `worfy-stable.json` может назвать не ту версию; узнать это нечем.
- «Restart now» отклоняется, пока процесс замены не оставил итог, но не дольше 10 минут. На Windows worfy, открытый, пока завершаются дети старой копии, ждёт
  две минуты и видит прежнюю причину («quit it»): список процессов Windows не показывает аргументов, и открытую руками копию не отличить от её же программы в роли node.
- На полном диске, когда состояние называет прежний шаг, `dist` упавшей сборки остаётся: спросить о шаге она не успела.
- Настоящий перезапуск, Dock, Windows и e2e (`update-toolbar.spec.ts`, `update-toasts.spec.ts`) в этой работе не запускались.
