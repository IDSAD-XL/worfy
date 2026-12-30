# 597: qmd не держит гигабайты без дела, test-ы не оставляют процессов

Type: task
Status: done 2026-12-30T12:19Z
PR: #3674
Blocked by: None — can start immediately
Source: просьба владельца от 2026-12-30 «чекни что занимает память»; измерено на его Mac

Кто: агент. Глубина review — `medium`.

## Что случилось

- Сервер `qmd mcp` (qmd 2.8.3) одной Session через два часа занимал 5,3 GB: почти всё в сжатой памяти, `ps` (RSS) показывал 1 GB. Работал он 50 секунд процессора. Каждая Session запускает свой сервер.
  В qmd есть выгрузка моделей после пяти минут покоя (`inactivityTimeoutMs`, `disposeModelsOnInactivity` в `dist/llm.js`, `dist/index.js:87`); сработала ли она и что осталось, не проверено.
- `test/contract/harness-heavy-queue.test.ts` и `harness/hooks/tests/guard-silent.test.sh` запускают `check.cjs`: на Mac нашлось 13 таких процессов без родителя, возрастом больше суток, папки их уже удалены.
- `guard-silent.test.sh` один идёт 204 секунды на Mac в Low Power Mode, и gate дважды обрывал его на 360 секундах (2026-12-30).

## Что делаем

1. Измерить на одном настоящем сервере (его запускает Orchestrator, агент — нет): память (`top -stats mem,cmprs`) до запроса, после и через шесть минут. Записать в «Итог».
2. Память не возвращается — `harness/bin/qmd-mcp` закрывает сервер после покоя и поднимает его при следующем запросе; клиент MCP разрыва не видит. Возвращается — ничего не строить, записать цифры.
3. Процессы `check.cjs` заканчиваются вместе со своим test-ом, также когда test упал или его остановили.
4. `guard-silent.test.sh` разделить по темам, как `profile.test.sh`. Предел времени не поднимать, проверок не терять.

## Готово, когда

- [ ] Измерение из пункта 1 — в «Итог», с решением.
  - evidence: test-run pass · measured by the Orchestrator 2026-12-30 on two real servers, the table in the result: 5374 MB after a query, 617 MB after 6 min idle; with one context at a time 1777 and 527 MB · mac - · af738d63637a16fe9f14ae89d7e2792f844beb7f
  - evidence: review pass · PR #3668 · - - · fc344de3255ef15ac58a7aab0df8563f10d08c0b
- [ ] Test: если сервер закрывается после покоя, следующий запрос отвечен, а запрос во время закрытия не потерян.
  - evidence: test-run pass · not needed, measured by the Orchestrator 2026-12-30: the server gives its memory back by itself, so nothing closes it; the setting instead: `harness-qmd.test.ts` exit 0, new cases with --repeats 9 exit 0, three red before the change · mac - · af738d63637a16fe9f14ae89d7e2792f844beb7f
  - evidence: review pass · PR #3668 · - - · fc344de3255ef15ac58a7aab0df8563f10d08c0b
- [ ] После `harness-heavy-queue.test.ts` и `guard-silent.test.sh`, зелёных и остановленных посередине, процессов `check.cjs` не осталось.
  - evidence: test-run pass · `harness-heavy-queue.test.ts` exit 0, 18 checks seen, 0 left; the run killed by SIGKILL (group, leader) and SIGTERM: 0 left after 5 s; both new cases red with the old check; `guard-silent-check.test.sh` with its guard killed: 0 left · mac - · fc6d829108f09e2a72bb6f388e4e7071c06e854c
  - evidence: review pass · PR #3668 · - - · fc344de3255ef15ac58a7aab0df8563f10d08c0b
- [ ] Каждая часть `guard-silent` — быстрее 90 секунд на Mac в одиночку; число проверок до и после — в «Итог».
  - evidence: test-run pass · the six guard-silent parts alone, one after another: exit 0, 38, 56, 40, 62, 13 and 49 s; 620 checks before, the same and one more home check in each of the five new parts after · mac - · fc6d829108f09e2a72bb6f388e4e7071c06e854c
  - evidence: review pass · PR #3668 · - - · fc344de3255ef15ac58a7aab0df8563f10d08c0b
- [ ] Документация Harness-а (en и ru) обновлена, если поведение qmd изменилось.
  - evidence: commit pass · fix(harness): the qmd server opens one context at a time, a third of the memory at its peak · - - · af738d63637a16fe9f14ae89d7e2792f844beb7f
  - evidence: review pass · PR #3668 · - - · fc344de3255ef15ac58a7aab0df8563f10d08c0b
- [ ] `ci-ok` зелёный на head PR.
  - evidence: review pass · PR #3668 · - - · fc344de3255ef15ac58a7aab0df8563f10d08c0b

## Где в коде

- `harness/bin/qmd-mcp`, `harness/lib/qmd-common.cjs`, `test/contract/harness-heavy-queue.test.ts`, `harness/hooks/tests/guard-silent.test.sh`.

## Итог

Сделаны пункты 1, 3 и 4. Закрытие сервера из пункта 2 не нужно: измерено, что память возвращается сама. Вместо него снижен пик памяти.

1. **Измерение** (Orchestrator, 2026-12-30, два настоящих сервера на Mac, основной процесс, MB):

   | | до запроса | 1-й запрос | 2-й запрос | 4 мин покоя | 6 мин покоя | 3-й запрос | 5,5 мин покоя |
   | --- | --- | --- | --- | --- | --- | --- | --- |
   | как было | 92 | 5374 | 5400 | 5252 | 617 | 5464 | 826 |
   | `QMD_EMBED_PARALLELISM=1` | 92 | 1777 | 1637 | 1531 | 527 | 1659 | 623 |

   Запросы, секунды: как было 88 / 45 / 64, с настройкой 91 / 43 / 52. Оба сервера работали одновременно на загруженном Mac в Low Power Mode, поэтому строки сравнимы только между собой.

   Решения Orchestrator-а, без владельца:
   - Сервер после покоя не перезапускаем: примерно через пять минут без запросов он сам отдаёт память.
   - `harness/bin/qmd-mcp` даёт серверу `QMD_EMBED_PARALLELISM=1`, если пользователь не задал своё число. Пустая строка — не задано. Пик падает до трети, запрос не медленнее.

   Фоновое обновление индекса, которое запускает тот же `qmd-mcp`, настройку не получает: `qmd embed` проходит много документов, и его скорость не измеряли.
   Windows идёт через тот же код: сервер запускается в `qmd-mcp` в одном месте.
2. **Что говорит код qmd 2.8.3** (прочитано до измерения).
   - Выгрузка для `qmd mcp` включена. Сервер берёт `createStore` из `dist/index.js`, а там `inactivityTimeoutMs` — 5 минут и `disposeModelsOnInactivity: true`.
     Timer ставится заново после каждой работы с моделью и снимает сначала contexts, потом все три модели (`unloadIdleResources` в `dist/llm.js`).
   - После выгрузки должны остаться runtime llama.cpp, SQLite и сам Node. Гигабайтам там взяться неоткуда, поэтому из чтения не следует, что память не вернётся.
   - Одно слабое место: у выгрузки нет ни предела времени, ни повтора. Если освобождение первого context-а зависнет или даст ошибку, остальные contexts и модели останутся
     до следующего запроса. Ошибка видна в stderr сервера: `Error unloading idle resources`; зависание не видно нигде. Случилось ли это у сервера с 5,3 GB, по коду не узнать.
   - На GPU qmd открывает до восьми contexts для embedding и до четырёх для rerank; `QMD_EMBED_PARALLELISM` ограничивает и те и другие. Отсюда разница в пике.
3. **Процессы test-ов.** Процессы `check.cjs` оставлял только `harness-heavy-queue.test.ts`: `afterEach` знал лишь те проверки, которых test дождался, а в остановленном run-е не работал вовсе.
   Теперь проверка кончается сама, когда нет процесса test-ов или её папки, а `afterEach` берёт pid-ы из файлов самих проверок. В `guard-silent` такого процесса нет: похожий
   `count-check.cjs` кончается сразу. Но подставной `silent-check`, который висит нарочно, жил до двух минут после убитого guard-а; теперь он уходит вместе с guard-ом.
   Доказано по pid-ам, которые записали сами проверки: зелёный run — 18 проверок, осталось 0; run, убитый посередине (SIGKILL группе, SIGKILL и SIGTERM одному процессу), — 0 через 5 секунд.
   На Windows между `heavy` и проверкой стоит `cmd.exe`, поэтому проверка смотрит на процесс test-ов, а не на своего родителя.
4. **`guard-silent.test.sh` — шесть частей** и общий `guard-silent-world.sh`. На Mac, по одной подряд:

   | Часть | О чём | Проверок | Секунд |
   | --- | --- | --- | --- |
   | `guard-silent` | commit, ветка, PR, attribution | 103 | 38 |
   | `guard-silent-folder` | в какой репозиторий пишет команда, все написания | 116 | 56 |
   | `guard-silent-file` | файл с текстом, `case` | 106 | 40 |
   | `guard-silent-api` | `gh api` | 83 | 62 |
   | `guard-silent-full` | Full mode, раздел 1 guard-а | 157 | 13 |
   | `guard-silent-check` | проверка опаздывает или падает | 60 | 49 |

   До: 620 проверок, 255 секунд одним файлом. После: те же 620 и ещё пять — сверка настоящей домашней папки теперь в каждой части. Строки разрезаны script-ом и сверены с прежним файлом.
   Секунды частей — в `MEASURED_SECONDS`; для Windows это оценка: прежние 198 секунд, поделённые в той же пропорции. `coverage.json` не менялся: test-ов в нём нет.

Документация: на странице `skills-agents-and-hooks.md` (en и ru) названы части test-а, на странице `harness.md` (en и ru) — сколько памяти занимает сервер qmd и когда отдаёт её.

Из qmd: ADR-0043 (qmd — часть Harness-а); о памяти сервера раньше ничего не решали.

Не проверено: Windows, `gate fast`, CI. Настоящий qmd запускал только Orchestrator, для измерения.
