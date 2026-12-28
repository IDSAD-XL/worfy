# 575: Update не срывается из-за вспомогательной команды, которая осталась от закрытого worfy

Type: task
Status: open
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
- [ ] Пункт 2: test-ы на сироту, на сироту, которая не слушает SIGTERM, на процесс человека, на занятый заново pid; на Windows — на строках списка процессов.
- [ ] Пункт 3: test: чтение состояния идёт — перезапуск ждёт; чтение зависло — перезапуск идёт после предела.
- [ ] Пункт 4: test или строка в «Итог», где это уже держит существующий test.
- [ ] `docs/features/updates.md` и русская страница говорят новое поведение.
- [ ] CI PR-а зелёный на трёх системах.

## Где в коде

- `src/main/harness/install.ts`, `src/main/harness/codex-install.ts`, `src/main/first-run/tools.ts`, `src/main/workflow/profile.ts`
- `scripts/install-stable.mjs`, `src/main/update/restart.ts`, `src/main/update/wave-boundary.ts`
- test-ы: `test/unit/install-stable-functions.test.ts`, `test/unit/install-stable-update.test.ts`, `test/unit/update-left-process.test.ts`, `test/unit/update-restart-late.test.ts`
