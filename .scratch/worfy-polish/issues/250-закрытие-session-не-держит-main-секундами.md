# 250 — Закрытие Session не держит main секундами

Type: task
Status: claimed 2026-12-17T23:57Z
Blocked by: —
Source: worfy-polish 247 (#3136), «Итог», пункт 5; `diagnostics/main-thread.log` владельца 2026-12-16.

Кто: агент. Глубина review — `medium`.

## Что происходит

- `main-thread.log` владельца 2026-12-16 около 00:00 UTC: два блока main с меткой `claudeHome.close` — 11,2 s и 0,8 s.
  Всё это время окно не принимало ввод.
- Разбор 247 (не замер): вероятная причина — `closeForGood` watcher-а Claude home (`src/main/chokidar-close.ts`,
  вызов из `src/main/claude-home/registry.ts`): на macOS поток FSEvents пересоздаётся на каждый закрываемый watch, и
  закрытие многих путей идёт синхронно подряд.

## Что делаем

1. Воспроизвести на fixture (синтетическая Claude home с несколькими сотнями путей под watch, как у долгой Session
   с сотнями Subagent-ов) и замерить блок main при `claudeHome.close`. Если на fixture блока нет — найти по коду,
   что ещё делает `claudeHome.close` синхронно, и замерить это. Цифры — в «Итог».
2. Закрытие не держит main дольше 50 ms подряд: пути закрываются партиями с уступкой event loop, или один watcher на
   общую папку вместо watcher-а на каждый путь, или закрытие уходит из критического пути ответа — по замеру.
3. Поведение не меняется: после закрытия Session ни один её watcher не остаётся и не шлёт событий; повторное
   открытие той же Session работает.

## Готово, когда

- [ ] Замер на fixture: самый долгий блок main при `claudeHome.close` до и после — в «Итог»; после — меньше 50 ms;
  команда замера в репозитории (по запросу через переменную окружения).
- [ ] Test: после `claudeHome.close` ни один watcher Session не открыт и не шлёт событий; повторное открытие работает
  (красный, если закрытие пропускает путь).
- [ ] Все существующие test-ы `src/main/claude-home/registry.ts`, `src/main/chokidar-close.ts` и `ipc/claude-home`
  зелёные; ни один не ослаблен. Test-ы watcher-ов на Mac, известные как flaky из-за fseventsd, — по правилам
  rules.md.
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0.
- [ ] `ci-ok` зелёный на head PR.
- [ ] вручную: на Mac владельца закрытие долгой Session не замораживает окно; в `main-thread.log` нет блоков
  `claudeHome.close` от 200 ms.

## Тесты

- Новый contract test закрытия Session с множеством путей.
- Замер по запросу — новый файл в `test/contract/`.
- Существующие test-ы, которые импортируют `src/main/claude-home/registry.ts` и `src/main/chokidar-close.ts`.

## Где в коде

- `src/main/chokidar-close.ts` — `closeForGood`
- `src/main/claude-home/registry.ts` — watcher-ы Session
- `src/main/ipc/claude-home.ts` — обработчик `claudeHome.close`
