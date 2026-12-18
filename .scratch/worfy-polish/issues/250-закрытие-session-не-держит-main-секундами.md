# 250 — Закрытие Session не держит main секундами

Type: task
Status: done 2026-12-18T02:00Z
PR: #3138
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
  - evidence: test-run pass · `WORFY_MEASURE_CLOSE=1 node scripts/vitest-electron.mjs test/contract/claude-home-close-cost.test.ts` exit 0 (longest block 300 worktree folders: 318 ms before, 12 ms after) · mac - · c085c15246144730789fca0aa72be053e5a271dc
- [ ] Test: после `claudeHome.close` ни один watcher Session не открыт и не шлёт событий; повторное открытие работает
  (красный, если закрытие пропускает путь).
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/claude-home-close.test.ts test/unit/chokidar-close.test.ts` exit 0 · mac - · c085c15246144730789fca0aa72be053e5a271dc
- [ ] Все существующие test-ы `src/main/claude-home/registry.ts`, `src/main/chokidar-close.ts` и `ipc/claude-home`
  зелёные; ни один не ослаблен. Test-ы watcher-ов на Mac, известные как flaky из-за fseventsd, — по правилам
  rules.md.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs <104 unit and contract files importing chokidar-close, claude-home/registry, ipc/claude-home, cards/store, workflow/watch>` exit 0 · mac - · c085c15246144730789fca0aa72be053e5a271dc
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0.
  - evidence: test-run pass · `pnpm lint && pnpm typecheck` exit 0 · mac - · c085c15246144730789fca0aa72be053e5a271dc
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

## Итог

Ветка `worfy-polish/250`. Причина подтвердилась замером. Watch Claude home — один chokidar на `~/.claude` (depth 2), но
chokidar держит свой `fs.watch` на каждую папку и каждый transcript Project-а: на каждую папку worktree под `projects/`
(её оставляет каждый Subagent в своём worktree) — handle папки и handle transcript-а. На macOS libuv ведёт все папки
через один поток FSEvents на процесс. Закрытие handle-а папки останавливает поток и запускает его заново со всеми
оставшимися путями, и main ждёт этого (так устроен libuv; здесь проверено только замером). `close()` chokidar закрывал все handle-ы в
одном ходе event loop, отсюда рост больше линейного: 100 папок — 58 ms, 300 — 310 ms одним блоком.

**Замер** — `test/contract/claude-home-close-cost.test.ts`, по запросу:
`WORFY_MEASURE_CLOSE=1 node scripts/vitest-electron.mjs test/contract/claude-home-close-cost.test.ts`. Синтетическая
Claude home: папка Project-а и N папок worktree, по transcript-у в каждой; подписка окна, затем обработчик
`claudeHome.close`; блоки main считает `async_hooks`, как watchdog. Три круга на каждый N, Mac:

| Папок worktree | handle-ов | Самый долгий блок до | Самый долгий блок после | Ответ close до → после |
| --- | --- | --- | --- | --- |
| 100 | 205 | 57,5–59,6 ms | 10,5–14,3 ms | 58–60 → 56–69 ms |
| 300 | 605 | 300,2–317,9 ms | 11,4–12,0 ms | 300–318 → 288–295 ms |

У владельца было 11,2 s: в его Claude home больше папок worktree, а поток FSEvents общий для всех watcher-ов
приложения, и fseventsd под нагрузкой отвечает медленнее. Общее время закрытия не меняется, меняется только то, что
main больше не стоит всё это время подряд.

**Правка** — `src/main/chokidar-close.ts`, `closeForGood` (через него закрываются все chokidar-watcher-ы приложения:
Claude home, Cards, workflow). Он забирает handle-ы из `_closers` watcher-а до его `close()`, затем `close()` (watcher
сразу закрыт и молчит), затем закрывает handle-ы сам, отдавая event loop каждые `CLOSE_SLICE_MS` = 10 ms. Promise
разрешается после последнего handle-а, так что `claudeHome.close` отвечает, когда ни одного handle-а Session не осталось.
Закрыватель, который бросил ошибку, не останавливает остальные; ошибка — в конце. Повторный вызов для того же
watcher-а, пока первый ещё закрывает, возвращает тот же promise (правка после review: `src/main/workflow/watch.ts`
закрывает заменяемый watcher, а потом весь watch ещё раз). Предел 10 ms — на один вызов: `Promise.all` по нескольким
watcher-ам (`src/main/workflow/watch.ts`, `src/main/cards/store.ts`) может выполнить их первые части подряд; review на
300 папках видел 22,5–25,3 ms — меньше 50 ms, переделывать не стали. Handle общий для watcher-ов одного
пути (`FsWatchInstances` chokidar), поэтому повторное открытие той же Session во время закрытия держит свой handle.

**Test-ы.** `test/contract/claude-home-close.test.ts` (41 папка): после `claudeHome.close` ни одного `FSEventWrap`,
запись во все transcript-ы ничего не присылает, повторное открытие присылает изменение; то же при открытии во время
закрытия. `test/unit/chokidar-close.test.ts`: event loop получает ход до последнего медленного закрывателя; закрыватель
с ошибкой не мешает остальным. Мутанты: без уступки event loop — красные unit test и замер (57 и 291 ms); пропуск
одного закрывателя — красные contract test и unit test-ы. Все 104 файла unit и contract test-ов модулей, которые
вызывают `closeForGood`, зелёные.

Не проверено: пункт «вручную» — на Mac владельца с его Claude home. Открытие watch (`subscribe`) не замерялось: libuv
не ждёт потока FSEvents при открытии handle-а. Токены этой работы не известны.
