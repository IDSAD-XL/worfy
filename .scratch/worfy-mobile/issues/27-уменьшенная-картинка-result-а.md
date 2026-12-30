# 27: Уменьшенная картинка Result-а

Type: task
Status: open
Blocked by: None — can start immediately
Source: [spec.md](../spec.md); порядок — [tickets.md](../tickets.md)

Кто: агент. Глубина review — `medium`. Размер — S. Номера строк — по commit-у `e7f48acec`, места искать по словам.

## Что получает человек

Ничего до Ticket-а 14.

## Что строить

Новая часть в `results.file`: копия снимка или картинки Card-а, 600 точек по ширине. `src/shared/ipc/results.ts`, `src/shared/images.ts`, `src/main/ipc/results.ts`, `src/main/results/`.

## Готово, когда

- [ ] копия делается по запросу и не пишется в репозиторий; снимок уже 600 точек отдаётся как есть;
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/results-file.test.ts --repeats 9` exit 0 · mac - · caeb291d241f78c30086cb4d0d8418eb673a043e
- [ ] светлая и тёмная картинка, клип, Code story, битый файл и файл больше предела — у каждого свой верный ответ;
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/results-file.test.ts test/contract/image-protocol.test.ts test/contract/copy-renderer.test.ts` exit 0 · mac - · caeb291d241f78c30086cb4d0d8418eb673a043e
- [ ] прежние части отвечают как раньше; размер копии для настоящих снимков из `evidence/` записан;
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/results-file.test.ts` exit 0; the sizes stand in the result · mac - · caeb291d241f78c30086cb4d0d8418eb673a043e
- [ ] сетка из 60 запросов не держит главный поток: test главного потока зелёный.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/main-thread-budget.test.ts -t results-small-pictures --repeats 9` exit 0 · mac - · caeb291d241f78c30086cb4d0d8418eb673a043e
- [ ] Верно всё из раздела «Для каждого Ticket-а» в [tickets.md](../tickets.md).

## Итог

`results.file` получил две части: `light-small` и `dark-small`. Это картинка той же темы, не шире 600 точек. Ни одно окно worfy их пока не просит; ими пользуется Ticket 14.

**Вызов.** `results.file` с `{ projectId, resultId, part: 'light-small' | 'dark-small', offset, length }`; `offset` и `length` можно не писать. Право прежнее: чтение, Read only достаточно.

| Ответ | Когда |
|---|---|
| `file`: `extension` (`.jpg`, или `.png`, если есть прозрачная точка), `size`, `mtimeMs`, `base64` | копия готова; `size` и `extension` — отправленного, а не исходника |
| `file` с исходным `extension` | картинка не шире 600 точек или копия не меньше исходника: отдаётся сам файл, у него может быть несколько кусков |
| `no-copy` | файл есть, а копии нет: клип или картинка, которую не прочитать или не удалось уменьшить за 2 s. Целый файл по-прежнему можно просить частями `light` и `dark` |
| `missing` | Code story, тема без картинки, файла нет, Result-а нет в списке |
| `too-large` | файл больше 8 MB; копия не делается |
| ошибка вызова | Project не этой Machine |

`no-copy` — новый ответ, и прежние части его не дают.

**Старый worfy** не знает этих частей и отказывает: `results.file: invalid input … Invalid option: expected one of "light"|"dark"|"prototype"`. Телефон получает ошибку вызова, а не файл. Ему остаётся показать на плитке значок вида. Сам он целые файлы для сетки просить не должен.

**Кто уменьшает.** Готовый код worfy-polish 227 и 228: на macOS PNG уменьшает Quick Look, остальное — скрытый renderer. Для телефона есть два отличия (`offMainOnlyResizer`):

- `nativeImage` в main не запускается никогда. Плитка окна в крайнем случае получает копию от main; здесь вместо этого ответ `no-copy`.
- Копия ждёт, пока скрытый renderer будет готов. У плитки окна первую копию делает main, и сетка из 60 картинок после запуска досталась бы ему вся.

**Замер** (1184 картинки из `evidence/` этого репозитория, script скрытого renderer-а в headless Chrome на этом Mac, ширина 600):

| | Исходник | Копия |
|---|---|---|
| медиана | 144 KB | 21 KB |
| самая тяжёлая | 905 KB | 162 KB |
| 60 самых тяжёлых вместе | 26,5 MB | 2,4 MB |

- Уменьшены 1156, ещё 28 уже не шире 600 точек, ошибок нет. PNG вышли 116 копий, остальные JPEG. Самый большой ответ — 233 KB: узкая картинка как есть.
- Одна копия — 8 ms по медиане, 31 ms самая долгая; 60 самых тяжёлых подряд — 1,0 s. Quick Look (`qlmanage`) сделал 60 самых тяжёлых PNG за 1,1 s.
- **Очередь нужна, cache — нет.** Предел в 2 s считается с начала работы. Если начать 60 картинок сразу, на машине вдвое медленнее последние могут не успеть. Поэтому вместе с чтением файла делаются четыре сразу (`COPIES_AT_ONCE`). Повторная копия дешевле, чем хранить её.
- Главный поток на 60 картинках по 1 MB: p99 4,2 ms, самая долгая задержка 8,3 ms. Без очереди 9,1 и 13,6 ms. Бюджет — 50 и 200 ms. Это новый сценарий `results-small-pictures`; в нём скрытый renderer подменён.

**Пределы и Masking.** Картинку находит тот же код, что и целую: по id Result-а из списка этой Machine, с проверкой имени и ссылок, до 8 MB, из commit-а своей строки. Поэтому Linked machine не получает ничего, чего не могла прочитать раньше. Masking меняет текст, а картинки и раньше уходили как есть. Копия сделана из тех же точек, их в ней меньше, и метаданных файла в ней нет.

**Поиск в qmd:** worfy-polish 227 (копии вне main), worfy-results 13 (`results.file`), ADR-0120. Решений против нет.

**Вне списка файлов Ticket-а:** `src/main/images/protocol.ts` и `src/main/images/copy-renderer.ts`: там живёт код уменьшения.

**Для Ticket-а 14.** Сначала подписаться через `results.get`: без подписки каждый `results.file` заново читает весь список Results. Одинаковые запросы, пришедшие до начала работы, делаются один раз.

**Известные пределы.**

- PNG не шире 600 точек отдаётся как есть без проверки содержимого, и битый тоже.
- У анимации в GIF копия — один кадр.
- На macOS копию Quick Look в JPEG кодирует main. Это картинка 600 точек шириной, в настоящем Electron время не измерено.

**Test-ы.** Кроме своих: 252 файла, которые называют изменённые файлы или сканируют репозиторий, семью частями; все зелёные с первого раза.

**Mutant-ы:** 9, все красные.

**Не проверено:** настоящий Electron (Quick Look и скрытый renderer внутри worfy), Windows, полный `pnpm test`, gate fast, e2e, телефон.
