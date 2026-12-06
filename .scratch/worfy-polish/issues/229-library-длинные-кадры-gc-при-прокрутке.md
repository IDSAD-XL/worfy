# 229 — Library: длинные кадры при прокрутке — пауза сборщика мусора, а не отрисовка

Type: task
Status: claimed 2026-12-06T18:58Z
Branch: worfy-polish/229
Blocked by: None
Source: red main 2026-12-06, frame-budget part library: `test/e2e/frame-budget.spec.ts:326`, часть `library`, на
push run-ах `main` после #2734 (824549269, worfy-polish 225) отдельные кадры 220–833 ms при бюджете 200 ms.

Кто: агент. Глубина review — `medium`.

## Что происходит

- По CPU-профилям упавших повторов длинные кадры Library — паузы сборщика мусора renderer-а посреди прокрутки: в кадре
  384 ms — 266 из 387 ms GC. У частей canvas, session и ticket нет ни одного GC дольше 50 ms.
- Плитка Library снимает свою картинку, когда уходит дальше `KEEP_MARGIN`, и ставит её снова, когда возвращается
  (`src/renderer/results/Library.tsx`). Каждый ответ протокола картинок несёт `Cache-Control: no-store`
  (`src/main/images/protocol.ts`, `IMAGE_HEADERS`; копии `?width=` — через `renditionResponse`). Chromium не берёт
  ответ с `no-store` из своего кэша в памяти, даже для того же документа: каждая новая установка — новый запрос и
  новое декодирование копии ~400 KB (555 запросов картинок за один run, каждый файл 2–3 раза), а старые объекты
  картинок остаются сборщику.
- Вторая, меньшая причина: первое холодное синхронное уменьшение картинки один раз заняло main на 290–330 ms. Журнал
  watchdog-а main (worfy-polish 226) записал его как `unknown`: обработчик протокола картинок без метки.

## Что строить

1. Копия `?width=` с заголовком, который разрешает кэш (`Cache-Control: private, max-age=3600`), — только если адрес
   закрепляет байты: копия из commit-а (`?commit=`), или адрес с версией файла `?v=`. Без закрепления и для всех
   остальных ответов — `no-store`, как было. Устаревшая копия не показывается: адрес плитки меняется вместе с файлом
   (commit — у Tickets из main, время файла на диске — у Tickets из папки).
2. Держать декодированную картинку плитки Library при повторной установке — нужно ли, сказать в «Итог»; самое малое
   изменение.
3. Метка обработчика протокола картинок в watchdog-е main: блокировка в нём пишется как `protocol:images`, не
   `unknown`.

## Где в коде

- `src/main/images/protocol.ts` — заголовок копии, разбор `?v=`, метка обработчика
- `src/shared/images.ts` — `pictureAtWidth` с версией, `IMAGE_VERSION_PARAM`
- `src/renderer/project-panel/ResultPicture.tsx` — версия в адресе плитки
- `test/contract/evidence-image-protocol.test.ts` — заголовок копии и разбор `?v=`
- `test/contract/image-protocol.test.ts` — метка протокола картинок в watchdog-е (там есть mock `electron.protocol`)
- `test/unit/project-panel-results.test.tsx` — версия в адресе плитки
- `src/main/results/sources.ts` — перезапись файла Evidence из папки как событие списка Result-ов (review раунда 1)
- `test/contract/results-list.test.ts` — перезаписанный снимок получает новое время и новый адрес
- `test/e2e/frame-budget.ts`, `test/e2e/frame-budget.spec.ts` — диагностика части `library` (раунд 3): выборка
  аллокаций heap окна и память процессов; бюджеты, ожидания и timeout-ы spec-а не менять
- `test/unit/frame-budget.test.ts` — строки диагностики
- `test/e2e/frame-budget.spec.ts` — только чтение: бюджет и timeout-ы не менять

## Готово, когда

- [ ] Contract test: копия `?width=` с закреплённым адресом несёт `private, max-age=3600`; без `?width=` и без
  закрепления — `no-store`; mutant-ы красные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/evidence-image-protocol.test.ts test/contract/image-protocol.test.ts` exit 0 · mac - · 6944023f7de3bcb65b2eb5d454b23331d596d6de
- [ ] Адрес плитки меняется, когда меняется файл (test).
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/project-panel-results.test.tsx` exit 0 · mac - · 6944023f7de3bcb65b2eb5d454b23331d596d6de
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/results-list.test.ts test/unit/project-panel-results.test.tsx` exit 0 · mac - · cb6528108c87bd3023b553c55d25de0bdbd53220
- [ ] Блокировка в обработчике протокола картинок пишется с меткой `protocol:images` (test).
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/image-protocol.test.ts` exit 0 · mac - · 6944023f7de3bcb65b2eb5d454b23331d596d6de
- [ ] Бюджет кадров и timeout-ы не подняты (diff).
  - evidence: commit pass · worfy-polish/229: cacheable picture copies at a pinned address; label the images protocol in the watchdog · - - · 6944023f7de3bcb65b2eb5d454b23331d596d6de
- [ ] `pnpm lint`, `pnpm typecheck`, test-ы затронутых модулей — exit 0; `ci-ok` зелёный на head PR (часть `library`
  в `frame-budget.spec.ts`).
  - evidence: gate pass · `gate fast` exit 0 · mac - · 6944023f7de3bcb65b2eb5d454b23331d596d6de
  - evidence: gate pass · `gate fast` exit 0 · mac - · cb6528108c87bd3023b553c55d25de0bdbd53220
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` 15 test files of the touched modules, `pnpm typecheck`, `pnpm lint` exit 0 · mac - · bef45bca4984ce975e207dc88903f9a857461c17

## Итог

- Копия `?width=` получает `Cache-Control: private, max-age=3600` (`PICTURE_COPY_CACHE`,
  `src/main/images/protocol.ts`), только когда адрес закрепляет байты: копия из commit-а, или копия файла из папки с
  `?v=<n>`. Без закрепления, без `?width=`, для HEAD и 404 — `no-store`, как было. `?v=` — одно целое число, иначе 404.
- Почему устаревшая копия не показывается. Ключ кэша окна — адрес. Адрес файла из папки сам по себе не меняется при
  перезаписи файла. Поэтому `ResultPicture` добавляет `?v=<время Result-а в ms>` к копии Result-а из папки (`commit` —
  null). Для Evidence из папки это время изменения файла на диске (`src/main/results/sources.ts`), у снимка в двух
  темах — более позднее из двух (`src/shared/results/rules.ts`). У Result-а из commit-а адрес уже несёт commit. Если
  store читает папку при любом commit-е, копия без `?v=` остаётся `no-store`.
- Раунд 2 (review раунда 1, finding med). Watch Tickets не видит `evidence/` (`src/main/workflow/watch.ts`,
  `ticketsIgnored`): снимок, переснятый под тем же именем без правки Ticket-а, не перечитывал список Result-ов, и плитка
  оставалась со старым `?v=` и копией из кэша окна до часа. Выбран вариант (a): fixture e2e (heavy user, часть
  `library`) — Project без git, Evidence читается из папки (`test/e2e/frame-budget.spec.ts`, `writeLibraryResults`), и
  вариант (b), кэш только по commit-у, кадрам e2e не помог бы. Теперь `ResultSources` запоминает реальный путь и время
  каждого файла, прочитанного из папки, и опрос папок тем (раз в 2 s, пока список смотрят) делает `lstat` этих путей;
  другое время или пропавший файл — событие, список читается заново, плитка просит новый адрес (test в
  `test/contract/results-list.test.ts`). Цена — `lstat` каждого такого файла раз в 2 s в main, в e2e около 300 файлов;
  не замерена. Остаётся дыра: файл, переписанный со старым временем изменения (`cp -p`), получит прежний адрес до часа.
- Держать декодированную картинку плитки в самом Library (пункт 2) не стал. Кэш окна по закреплённому адресу снимает
  повторный запрос и декодирование без изменения логики `KEEP_MARGIN`. e2e проверяет эту логику (`data-frames-kept`),
  и правка в ней — лишний риск для починки красного `main`. Если CI покажет, что паузы сборщика остались, следующий шаг —
  держать в DOM последние N картинок.
- Метка: `installImageProtocol` оборачивает обработчик в `labelled('protocol:images', …)`. Блок в обработчике, и после
  `await` тоже, пишется в журнал watchdog-а main как `protocol:images` (test в `test/contract/image-protocol.test.ts`).
  Само уменьшение картинки осталось синхронным в main: перенос — ticket 227.
- Test-ы сначала красные: 8 test-ов в трёх файлах, exit 1; в раунде 2 — test перезаписи снимка, exit 1. После правки
  15 test-файлов затронутых модулей — exit 0, 446 test-ов. Mutant-ы, все красные: копия с диска закреплена всегда
  (2 test-а); копия из commit-а не закреплена; повторный ответ копии из commit-а без кэша (finding low раунда 1);
  обработчик без метки; плитка без версии; опрос без `filesMoved`; чтение из папки не запоминает файлы.
- e2e локально не запускался. Первый CI run PR (head a14f3c90e) выбрал по путям 16 e2e spec-файлов без
  `frame-budget.spec.ts`: прежняя строка «Итог», что PR запустит все spec-файлы, была неверной — я проверил `e2eSpecs`
  со списком из одного spec-файла. `main` был красным, и #2752 откатил 225 (#2734) как починку `main`. Теперь ветка
  возвращает 225 обратно (merge `origin/main`, затем revert commit-а revert-а 5bb675c32) вместе с 229. PR правит
  `test/e2e/frame-budget.spec.ts`, и CI запускает этот spec-файл. Доказательство — часть `library` зелёная на head PR.
  Возьмёт ли Chromium копию из кэша и уйдут ли паузы сборщика, покажет только этот run.
- Бюджет кадров и timeout-ы не менялись. В `test/e2e/` в раунде 3 добавлена только диагностика (ниже).
- Раунд 3. Кэш копий кадры не убрал: CI run 47694571072 на 27aa167e7, часть `library` — max 529.2 ms (первая попытка)
  и 325.3 ms (retry). Что измерено по CPU-профилю retry (`renderer.cpuprofile` из artifact-а, 71 s, выборка 1 ms):
  - Окно части `library` (около 31 s прокрутки) — idle 20.1 s, `(program)` (работа Blink вне JS) 8.4 s, GC 0.9 s,
    JS около 1.6 s. Самые долгие паузы GC — 263, 191 и 113 ms. В 300 ms перед ними почти нет JS: idle и `(program)`.
  - Кадр 325 ms: один отсчёт 222 ms внутри `useNear` (рендер плитки Library). В то же время у main блок 235 ms
    (`unknown`), а CPU в окне кадра низкий: main 14 %, renderer 6 %. Это простой процесса или машины, а не работа JS.
    Подобная картина у кадров 189.7, 143.3 и 146.5 ms (idle или `(program)`, CPU ниже 50 %).
  - Кадры 251 и 181 ms — это GC 195 и 135 ms без кода worfy в кадре («entries of worfy's code: none», React renders:
    none).
  - Подозреваемые по брифу: (a) Canvas под Library перерисовывается от потока Session (`Flow` 260 ms, `useSubagentTrees`
    165 ms за окно), но так же он работает в части `ticket`, где GC-пауз нет, — не отличает `library`; (b) плитки:
    `LibraryTile` 241 ms всего за окно; (c) `resultAge` 16 ms — мало; (d) картинки — их декод и DOM Blink в JS-профиле
    не видны.
  - Гипотезы, не доказаны: паузы GC и простои — давление памяти на runner-е (Chromium на macOS запускает полный GC по
    сигналу нехватки памяти; простой с низким CPU похож на подкачку), источник — картинки 480 px (до ~0.9 MB в
    декодированном виде каждая, 300 разных адресов), которые кэш 229 может держать дольше, чем `no-store`.
- Причину, которую можно доказать, профиль не назвал, поэтому код приложения в раунде 3 не менялся. Добавлена
  диагностика: перед частью `library` и после неё test печатает свободную память машины и working set каждого вида
  процесса (`memoryLine`, читается в main). На retry во время части окно ещё делает выборку аллокаций heap
  (`HeapProfiler.startSampling`); профиль пишется в `renderer-library.heapprofile` в вывод test-а, а крупнейшие места
  аллокаций — строкой `[frames] library heap:` (`heapLine`). Ничего из этого не проверка, внутри измерения нет действий
  Playwright со страницей. Следующий красный CI run назовёт места аллокаций JS и покажет, не кончается ли память.
