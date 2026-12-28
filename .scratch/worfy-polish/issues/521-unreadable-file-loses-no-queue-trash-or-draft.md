# 521: Очереди сообщений, Trash и черновик review не теряются от одного нечитаемого файла

Type: task
Status: done 2026-12-28T07:15Z
PR: #3589
Blocked by: None — can start immediately
Source: поиск ошибок 2026-12-28, область «disk», head `17d054100`

Кто: агент. Глубина review — `high`: потерянные данные человека. Номера строк — по этому head.

## Что получает человек

Сообщения, поставленные в очередь, переживают файл, который эта сборка не прочитала. Удалённую Card можно вернуть, даже если worfy упал в момент удаления. Черновик review не
сжимается до последнего комментария из-за секундного отказа диска при выходе.

## Что делаем

1. **[high] Нечитаемый `live-sessions.json` перезаписывается вместе с очередями** (`src/main/agent/live-sessions.ts:331-349`, запись `:743`; `src/shared/agent/live-sessions.ts:96-113`).
   Неподходящий файл откладывать как `.unreadable-<time>` тем же путём, что `readJsonFile`; отказ системы — повторить чтение (`readAgain`), не запоминать пустой список и не писать, пока
   файл не прочитан. Одна плохая запись не отбрасывает остальные; отброшенная запись не пропадает молча. Человек узнаёт об этом там же, где о других отложенных файлах.
2. **[med] Crash во время удаления Card** (`src/main/layout/trash.ts:294`, `:312`, `:319`, `:425`): `entry.json` писать до переноса файлов; запись, чьи файлы не перенесены, при старте
   приводить в порядок; `purge` не стирает то, что человек не мог увидеть. То же для картинки.
3. **[med] Черновик review при выходе** (`src/main/github/pr-review-draft.ts:814-824`): «файла нет» — только ENOENT; иначе не писать и сказать в log. Комментарий, который ждал записи, не теряется молча.
4. **[low] Повтор неудачной записи `live-sessions.json`** (`:729-732`) с паузами, как `writeAgain` там же.
5. **Подозрения, проверить своим test:** `trash.ts:341` (повреждённый `entry.json`: ответ «restored, or deleted»); `src/main/masking/store.ts:391-397` (папка истории на неподключённом
   томе и удаление таблиц Masking); `src/main/layout/viewports.ts:109`. Неподтверждённое — в «Итог» с причиной.

## Готово, когда

- [x] Пункт 1: test на другую `version`, на одну незнакомую запись, на повреждённый JSON и на отказ чтения: очередь остаётся на диске, следующий turn её не стирает. Красный без исправления.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/live-sessions.test.ts` exit 0 · mac - · d9f14c69ac8a11c1231dcbb60666c56680ccf68f
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/live-sessions.test.ts` exit 0 · mac - · a7daa236ea5d8787ae6781f9297b2868b55e5b1d
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/live-sessions.test.ts` exit 0 · mac - · bb4ec63050adadc41403aae2306508c0ba829395
  - evidence: review pass · PR #3563 · - - · 7e6258360c19cfde203882105805b4e21e7c3f9d
- [x] Пункт 2: test на crash после каждого шага удаления: Card и картинка либо на Canvas, либо в Trash, и через три дня не стёрто то, чего не было в списке.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/trash.test.ts` exit 0 · mac - · d9f14c69ac8a11c1231dcbb60666c56680ccf68f
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/trash.test.ts` exit 0 · mac - · a7daa236ea5d8787ae6781f9297b2868b55e5b1d
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/trash.test.ts` exit 0 · mac - · bb4ec63050adadc41403aae2306508c0ba829395
  - evidence: review pass · PR #3563 · - - · 7e6258360c19cfde203882105805b4e21e7c3f9d
- [x] Пункты 3 и 4: test, красный без исправления.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/live-sessions.test.ts test/contract/pr-review-draft.test.ts` exit 0 · mac - · d9f14c69ac8a11c1231dcbb60666c56680ccf68f
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/live-sessions.test.ts test/contract/pr-review-draft.test.ts` exit 0 · mac - · a7daa236ea5d8787ae6781f9297b2868b55e5b1d
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/live-sessions.test.ts test/contract/pr-review-draft.test.ts` exit 0 · mac - · bb4ec63050adadc41403aae2306508c0ba829395
  - evidence: review pass · PR #3563 · - - · 7e6258360c19cfde203882105805b4e21e7c3f9d
- [x] `docs/features/storage-and-diagnostics.md` говорит то, что делает код.
  - evidence: test-run pass · `node scripts/check-feature-docs.mjs` exit 0 · mac - · d9f14c69ac8a11c1231dcbb60666c56680ccf68f
  - evidence: test-run pass · `node scripts/check-feature-docs.mjs` exit 0 · mac - · a7daa236ea5d8787ae6781f9297b2868b55e5b1d
  - evidence: test-run pass · `node scripts/check-feature-docs.mjs` exit 0 · mac - · bb4ec63050adadc41403aae2306508c0ba829395
  - evidence: review pass · PR #3563 · - - · 7e6258360c19cfde203882105805b4e21e7c3f9d
- [ ] CI PR-а зелёный.

## Где в коде

- `src/main/agent/live-sessions.ts`, `src/shared/agent/live-sessions.ts`, `src/main/layout/trash.ts`, `src/main/github/pr-review-draft.ts`

## Итог

Все пункты подтвердились и исправлены, три подозрения из пункта 5 тоже.

1. **Очередь сообщений.** worfy не пишет `live-sessions.json`, пока не прочитал его. Повреждённый файл и файл другой `version` откладываются как `live-sessions.json.unreadable-<time>`, тем же `readJsonFile`, что и остальные файлы состояния. Одна незнакомая запись не мешает другим: они идут дальше, а файл с ней остаётся в копии с таким же именем. Отказ системы: повторы чтения в первые 0,15 секунды, потом попытки с паузами от 0,1 до 4 секунд и последняя при выходе. До этого в файл ничего не пишется, автоматический архив не убирает Session Node этого Project, worktree любого scheduled run остаётся, а run, который оборвал рестарт, кончается как Interrupted. Человек узнаёт об этом из предупреждения в log, как и о других отложенных файлах.
2. **Trash.** `entry.json` пишется до переноса файлов. Удаление, оборванное crash-ем, при старте отменяется: файлы Card или картинки возвращаются к Node, который ещё на Canvas, а запись исчезает. Если место уже занято (Card создали заново), не трогается ничего. Запись, которую Trash показать не мог, не стирается и через три дня, и тогда log называет её при каждом старте. То же с записью, чьи файлы лежат в Trash, если `layout.json` пропал, не читается или был отложен после удаления.
3. **Черновик review.** При выходе «файла нет» значит только ENOENT. Если файл не прочитался и со второй попытки, он остаётся как был, а log говорит, сколько изменений потеряно.
4. **Повтор записи.** Неудачная запись `live-sessions.json` повторяется сама с теми же паузами, пока не удастся. Попытки уступают «да» на запрос разрешения, у которого свой порядок с удалением файла.
5. **Подозрения.** Restore записи с повреждённым `entry.json` говорит, что файлы остались в `trash/<label>`, а не «restored, or deleted». Таблицы Masking не удаляются, пока диск с папкой истории не подключён; папка, удалённая с подключённого диска, по-прежнему значит «истории нет». Камеры Project-ов не удаляются, если список Project-ов когда-то был отложен как нечитаемый.

Решения:

- Записи, прочитанные позже в том же запуске, ждут в файле следующего старта: продолжать Session посреди работы человека worfy не начинает.
- Отложенный файл не читается обратно сам, даже после Roll back и нового Update: он лежит рядом, и тексты очереди в нём.

Чего проверить нельзя или что осталось:

- Настоящий отказ Windows (файл держит антивирус), по-настоящему полный диск и отключённый том не проверялись: в test-ах отказ подставлен.
- Потерю питания это не закрывает: файл не проталкивается на диск через fsync, как и раньше.
- Если после отключения тома на его месте осталась пустая папка, а папка истории лежала прямо в ней, worfy примет историю за удалённую и таблицы Masking удалит.
- Пока в папках истории Vendor-а лежит ссылка без цели, хотя бы и забытая, таблицы Masking его Session не удаляются.
- Известно и не исправлено: запись Trash с файлами, сделанная до того, как `layout.json` отложен, остаётся в Trash навсегда, а tooltip обещает три дня. Restore для неё работает.
- Изменения черновика, которые ждали записи, при отказе во время выхода теряются, хотя и не молча.

Review, раунд 1 (REJECTED). Два замечания [med] и все пункты Consider исправлены, у каждого свой test:

- Пока `live-sessions.json` не прочитан, `runQueues` и `runQueue` бросают ошибку, а `messageWaits` отвечает «не прочитан». Старт и Remove worktree оставляют worktree run-а. Run, который оборвал рестарт, не продолжается: иначе он кончился бы так, будто человек ничего не писал.
- `tells` спрашивает и о `projects`, `sessions`, `archived_sessions`: ссылка без цели значит «не известно», таблицы Masking остаются.
- Ход, начатый и законченный, пока файл не читался, убирает прежнюю запись своего Node: следующий старт не покажет законченную Session прерванной.
- Trash: «файла нет» значит только ENOENT и ENOTDIR. Restore записи, чей файл пропал, называет этот файл и ничего не меняет.
- Черновик review, который записан, но чей lock не удалился, больше не называется потерянным.
- Отказ Remove worktree после позднего чтения просит перезапустить worfy: Continue появится на Node только тогда.
- Два выживших mutant-а красные: у `savedNodes` свои test-ы, а test старта Trash ждёт конца уборки прошлого старта.

Review, раунд 2 (REJECTED). Замечание [med], оба пункта Consider и пункты Noted, кроме одного (выше), исправлены, у каждого свой test:

- Первое удачное чтение `live-sessions.json` после отказа сразу пишет всё, что накопилось, кто бы его ни вызвал: `waitingNodes`, `messageWaits`, `notRead` или повтор по таймеру. Раньше сообщение, поставленное в очередь за это время, терялось при выходе, а законченный ход оставался в файле как прерванный.
- Run, который оборвал рестарт, ждёт файл три секунды, все run-ы одного Project-а вместе, и только потом кончается как Interrupted. Если за это время worfy закрывают, run остаётся прерванным рестартом и решается при следующем старте.
- Отказ Remove worktree называет путь файла, который система не отдаёт.
- Restore записи без файла говорит, что остаток лежит в Trash до трёх дней после удаления.
- Restore, оборванный crash-ем до возврата Node, больше не теряет запись через три дня: log называет её, а повторный Restore возвращает всё.
- Ссылка без цели глубже `projects` и `sessions` тоже значит «не известно»: таблицы Masking остаются.

Файлов не было в «Где в коде»: `src/main/work-track/transcripts.ts` (обход папок истории Claude Code), `src/main/schedules/run.ts`, `src/main/schedules/run-queue.ts`, `src/main/schedules/app.ts`, `src/main/storage/json-file.ts` (`copyAside` отдаёт имя копии), `src/main/layout/store.ts` (`savedNodes`), `src/main/ipc/trash.ts`, `src/main/ipc/canvas-images.ts`, `src/main/masking/store.ts`, `src/main/layout/viewports.ts`, `tsconfig.test.node.json`. Разбор текста `live-sessions.json`, который звали только test-ы, переехал в `test/live-sessions.ts`.
