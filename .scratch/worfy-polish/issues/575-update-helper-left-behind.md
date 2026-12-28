# 575: Update не срывается из-за вспомогательной команды, которая осталась от закрытого worfy

Type: task
Status: done 2026-12-28T13:16Z
PR: #3610
Blocked by: None — can start immediately
Source: неудачный Update на Mac владельца, 2026-12-28 10:20Z, worfy 0.4.0+26bbada51 → 0.4.0+41e0de0

Кто: агент. Глубина review — `high`: Update заменяет приложение, а здесь установщик завершает процессы. Номера строк — по `99930c061`.

## Что случилось

worfy обновился, запустился и сразу начал следующий Update. В этот миг он читал состояние Harness-а в Codex: `codex plugin list --json`. worfy закрылся, команда осталась и не ответила. Её предел в 10 секунд держит сам worfy (`runTool` в `src/main/harness/install.ts:639`), а он уже закрыт.
Установщик ждал 120 секунд и отказал: «the stable copy still ran 120 s after worfy quit … Still running: pid … (codex plugin list --json)». Человек остался на старой версии, хотя сделать ничего не мог.

## Что получает человек

Update доходит до конца, даже когда от worfy осталась зависшая вспомогательная команда.

## Что делаем

1. **При выходе worfy завершает свои команды.** `runTool` (`src/main/harness/install.ts`) и его тёзка для первого запуска (`src/main/first-run/tools.ts:102`) ставят процесс на список `endOnExit` (`src/main/workflow/profile.ts:373`), как уже делают qmd и скрипты Harness-а.
   Проверить остальные `execFile` и `spawn` программ **внутри копии** (Codex, Claude Code, ripgrep, Node из копии): всё, что может пережить выход, — туда же или с названной причиной, почему нет.
2. **Установщик не сдаётся из-за сироты.** `scripts/install-stable.mjs`: процесс копии, который принадлежал worfy и остался без родителя, через 20 секунд ожидания получает SIGTERM, ещё через 5 секунд — SIGKILL (Windows: `taskkill /T /F` по pid).
   Перед каждым сигналом pid сверяется с временем старта и с путём внутри копии: чужой процесс с тем же номером не трогаем. Процесс, который человек запустил сам (`startedOutside`), и открытый руками worfy (`openedByHand`) не трогаем никогда: там всё остаётся как в 531.
   Завершённые процессы названы в `restart.log`.
3. **Update сразу после запуска.** Проверить: worfy, который только что обновился и ещё читает состояние Harness-а, начинает следующий Update на границе Wave (`src/main/update/wave-boundary.ts`). Чтение состояния, которое идёт, — работа: перезапуск его дожидается, но не дольше предела чтения.
4. **Отказ не теряет Update.** После отказа такого рода сборка остаётся `ready`, и человек видит в сообщении, что нажать, чтобы повторить. Проверить, так ли это; если нет — исправить.

## Готово, когда

- [ ] Пункт 1: test с настоящим дочерним процессом, который не отвечает; после выхода родителя его нет. Красный без исправления.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/commands-end-with-worfy.test.ts --repeats 9` exit 0; red without endOnExit · mac - · 4b69601469a8ecc7a0c4eb61badb4a402b4aa5d1
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/commands-end-with-worfy.test.ts --repeats 9` exit 0 after the review · mac - · 0a6714f8d1d9d0b4310db245b3c9e9fe4ee8777d
  - evidence: review pass · PR #3601 · - - · 214914e8c7fbfedc6a7900a5d38de938c2ffbf01
- [ ] Пункт 2: test-ы на сироту, на сироту, которая не слушает SIGTERM, на процесс человека, на занятый заново pid; на Windows — на строках списка процессов.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/install-stable-left-behind.test.ts --repeats 9` exit 0 · mac - · 4b69601469a8ecc7a0c4eb61badb4a402b4aa5d1
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/install-stable-left-behind.test.ts --repeats 9` exit 0 after the review · mac - · 788fc6efe57067c773a570fe3d68aff7cc3b4b72
  - evidence: review pass · PR #3601 · - - · 214914e8c7fbfedc6a7900a5d38de938c2ffbf01
- [ ] Пункт 3: test: чтение состояния идёт — перезапуск ждёт; чтение зависло — перезапуск идёт после предела.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/update-restart.test.ts -t "ticket 575" --repeats 9` exit 0 · mac - · 4b69601469a8ecc7a0c4eb61badb4a402b4aa5d1
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/update-restart.test.ts --repeats 9` exit 0 after the review · mac - · 788fc6efe57067c773a570fe3d68aff7cc3b4b72
  - evidence: review pass · PR #3601 · - - · 214914e8c7fbfedc6a7900a5d38de938c2ffbf01
- [ ] Пункт 4: test или строка в «Итог», где это уже держит существующий test.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/update-restart-late.test.ts` exit 0; the build stays ready · mac - · 4b69601469a8ecc7a0c4eb61badb4a402b4aa5d1
  - evidence: review pass · PR #3601 · - - · 214914e8c7fbfedc6a7900a5d38de938c2ffbf01
- [ ] `docs/features/updates.md` и русская страница говорят новое поведение.
  - evidence: commit pass · worfy-polish/575: the Updates page tells what happens to commands left behind · - - · 4b69601469a8ecc7a0c4eb61badb4a402b4aa5d1
  - evidence: review pass · PR #3601 · - - · 214914e8c7fbfedc6a7900a5d38de938c2ffbf01
- [ ] CI PR-а зелёный на трёх системах.

## Где в коде

- `src/main/harness/install.ts`, `src/main/harness/codex-install.ts`, `src/main/first-run/tools.ts`, `src/main/workflow/profile.ts`
- `scripts/install-stable.mjs`, `src/main/update/restart.ts`, `src/main/update/wave-boundary.ts`
- test-ы: `test/unit/install-stable-functions.test.ts`, `test/unit/install-stable-update.test.ts`, `test/unit/update-left-process.test.ts`, `test/unit/update-restart-late.test.ts`

## Итог

1. **worfy завершает свои команды при выходе.** На список `endOnExit` поставлены: `runTool` установщика Harness-а, `runTool` первого запуска,
   «Add to claude.ai» (`src/main/ipc/integrations.ts`) и каждый Codex app-server. Своей группы процессов у них нет, поэтому список теперь
   умеет завершать и одиночный процесс. Установщик Harness-а, кроме того, шлёт SIGKILL через 2 секунды после своего предела: раньше команда, которая
   не слушает SIGTERM, оставалась жить.
   Не на списке, с причиной:
   - Claude Code Session-ов: их закрывает сам выход из worfy, а оставшийся процесс при выходе завершает Agent SDK, но только вне Windows. На Windows
     зависший Claude Code остаётся установщику (пункт 2);
   - вход в аккаунт и Terminal-ы: их закрывает registry terminal-ов;
   - запуск contract в Health: его останавливает свой сигнал отмены, вместе с дочерними процессами;
   - git, gh, ps, скрипты Harness-а: это программы не из копии, Update они не держат.
   Node и ripgrep из копии сам worfy не запускает.
2. **Установщик не сдаётся из-за сироты.** Через 20 секунд после выхода worfy — SIGTERM, ещё через 5 — SIGKILL; на Windows оба раза
   `taskkill /F`, с `/T` только если всё под командой лежит в копии. Сигнал получает только процесс, для которого верно всё сразу: программа лежит в копии; его видели под этим worfy, пока worfy
   работал; pid, время старта и программа прежние; родителя больше нет. Список процессов читается заново прямо перед каждым сигналом. Каждый завершённый
   процесс назван в `restart.log`.
   Не завершаются никогда: `startedOutside` и `openedByHand` (всё как в 58 и 531), то, что человек или агент запустил из shell, в том числе в
   Terminal-е worfy, и script-ы копии под системным node или shell: это может быть идущий `land` или gate. Их, как раньше, ждут 120 секунд и называют.
   **Предел.** Команду, которая осталась от прежнего worfy, упавшего или убитого, следующий worfy не знает, и её никто не завершает. Update ждёт 120 секунд и
   отказывает, причина называет pid и программу. Человек завершает этот процесс сам (Activity Monitor, Task Manager) и нажимает «Restart now». Файла с
   pid-ами в этом ticket-е нет.
3. **Update сразу после запуска.** Подтвердилось: чтение Harness-а работой не считалось, и граница Wave перезапускала посреди него. Теперь перезапуск, который
   worfy делает сам («Restart when idle» и граница Wave), дожидается чтения или установки Harness-а, не дольше 120 секунд (предел одной команды).
   «Restart now» не ждёт: его команды завершит пункт 1. Кнопки от чтения не меняются, «Roll back» его не ждёт.
4. **Отказ не теряет Update.** Сборка остаётся `ready`: это уже держат `test/unit/update-restart-late.test.ts` («… and the build stays ready») и
   `test/contract/update-restart.test.ts` («a refusal of the helper gives ok: false with its reason, and the build stays ready»). Текст говорил «then try again»
   и не называл кнопку; теперь «quit it, then press Restart now again».

С какого Update-а работает:

- **Уже в том, который это приносит:** пункт 2 и новый текст отказа. Script берётся из clone на новом commit-е.
- **С первого старта новой копии:** пункты 1 и 3.

Red без исправления: без `endOnExit` в четырёх местах красные `commands-end-with-worfy.test.ts` (названы все три команды) и новый test в
`integrations-claude-ai.test.ts`. Без сверки времени старта, программы, родителя и без свежего списка красный `install-stable-left-behind.test.ts`. Без предела
ожидания красный `update-restart.test.ts`.

После review (REJECTED: один med и семь low, взяты все):

- **med:** страницы Updates и этот ticket обещали, что команду упавшего worfy завершит установщик. Это не так: предел назван в пункте 2 и на обеих страницах.
- `taskkill /T` раньше мог завершить и то, что агент запустил из shell под зависшей командой. Теперь тогда завершается только сама команда.
- Список `ps`, в котором нет понятного времени старта, раньше читался как «процессов копии нет», и работающую копию можно было заменить. Теперь это отказ со словами.
  `ps` получает `LC_TIME=C` и UTF-8 для букв, а `LC_ALL` убирается. `LC_ALL=C` не подошёл: `ps` на macOS печатает кириллицу в пути кодами, и копию в такой
  домашней папке он бы не показал. Test-ы идут с `LC_ALL=de_DE.UTF-8`, с `C` и без языка вообще.
- При выходе worfy не шлёт сигнал группе, чей главный процесс уже завершился: номер мог достаться другому. Цена: то, что script Harness-а или `qmd pull` оставил
  после своего конца, при выходе worfy больше не завершается. Раньше завершалось (решение review PR #507), его test переписан.
- «Roll back» больше не получает отказ, пока «Restart when idle» ждёт чтения Harness-а: ждущий перезапуск уступает. Если в диалоге нажать Cancel, желание остаётся
  и пробует снова через минуту, как при любом временном отказе.
- Текст ожидания в Settings и в toast-е называет чтение и установку Harness-а.
- Test-ы на то, что перезапуск ждёт и установку, и включение Harness-а.

Не проверено: настоящий Update, настоящие `codex` и `claude`, Windows (там test с настоящими процессами запустит CI), e2e.
