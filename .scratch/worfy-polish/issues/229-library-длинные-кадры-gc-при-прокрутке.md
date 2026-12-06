# 229 — Library: длинные кадры при прокрутке — пауза сборщика мусора, а не отрисовка

Type: task
Status: done 2026-12-06T22:05Z
PR: #2751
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
- `test/e2e/frame-budget.ts`, `test/e2e/frame-budget.spec.ts` — часть `library` только отчёт (`REPORT_ONLY_PARTS`,
  раунд 5, решение владельца 2026-12-06 (а)); бюджеты, ожидания и timeout-ы не менять
- `src/renderer/shell/AppShell.tsx`, `src/renderer/shell/shell.css`, `test/unit/shell.test.tsx`,
  `docs/features/sessions.md` — правка раунда 4 (`content-visibility` вида под Library) снята в раунде 5; в diff PR их нет

## Готово, когда

- [ ] Contract test: копия `?width=` с закреплённым адресом несёт `private, max-age=3600`; без `?width=` и без
  закрепления — `no-store`; mutant-ы красные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/evidence-image-protocol.test.ts test/contract/image-protocol.test.ts` exit 0 · mac - · 6944023f7de3bcb65b2eb5d454b23331d596d6de
  - evidence: review pass · PR #2751 · - - · 70b82acb6db38472ab5f59d64add8d1c30393c17
- [ ] Адрес плитки меняется, когда меняется файл (test).
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/project-panel-results.test.tsx` exit 0 · mac - · 6944023f7de3bcb65b2eb5d454b23331d596d6de
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/results-list.test.ts test/unit/project-panel-results.test.tsx` exit 0 · mac - · cb6528108c87bd3023b553c55d25de0bdbd53220
  - evidence: review pass · PR #2751 · - - · 70b82acb6db38472ab5f59d64add8d1c30393c17
- [ ] Блокировка в обработчике протокола картинок пишется с меткой `protocol:images` (test).
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/image-protocol.test.ts` exit 0 · mac - · 6944023f7de3bcb65b2eb5d454b23331d596d6de
  - evidence: review pass · PR #2751 · - - · 70b82acb6db38472ab5f59d64add8d1c30393c17
- [ ] Бюджет кадров и timeout-ы не подняты (diff).
  - evidence: commit pass · worfy-polish/229: cacheable picture copies at a pinned address; label the images protocol in the watchdog · - - · 6944023f7de3bcb65b2eb5d454b23331d596d6de
  - evidence: review pass · PR #2751 · - - · 70b82acb6db38472ab5f59d64add8d1c30393c17
- [ ] `pnpm lint`, `pnpm typecheck`, test-ы затронутых модулей — exit 0; `ci-ok` зелёный на head PR. Часть `library`
  в `frame-budget.spec.ts` как проверка бюджета перенесена в ticket 230: по решению владельца 2026-12-06 (а) она
  только печатает свои кадры и не роняет test.
  - evidence: gate pass · `gate fast` exit 0 · mac - · 6944023f7de3bcb65b2eb5d454b23331d596d6de
  - evidence: gate pass · `gate fast` exit 0 · mac - · cb6528108c87bd3023b553c55d25de0bdbd53220
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` 15 test files of the touched modules, `pnpm typecheck`, `pnpm lint` exit 0 · mac - · bef45bca4984ce975e207dc88903f9a857461c17
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` 16 test files of the touched modules (with test/unit/shell.test.tsx), `pnpm typecheck`, `pnpm lint` exit 0 · mac - · 4d2136524bcc57a48ccde36bd1c830211a54730c
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` frame-budget, shell, library-view and 4 image-protocol test files (251 tests), `pnpm typecheck` exit 0 · mac - · e4a58af6ad85da2088ba05ecec6d3ebdfd63df40
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/47705594685/job/146265130881 · ci - · 70b82acb6db38472ab5f59d64add8d1c30393c17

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
- Раунд 4. CI run 47698056648 на 50b28be62: часть `library` — 583.3 ms, на retry 369 ms. Что измерено:
  - Перед частью: у машины свободно 64.6 MB из 7168 MB; Browser (main) 531.6 MB, GPU 126.9 MB, Tab (окно) 1019.9 MB.
    Перед retry: Browser 680.2 MB, Tab 1087.4 MB. После части Tab 934 MB, после retry 833 MB.
  - Выборка heap окна за всю часть retry — 10.2 MB аллокаций JS (анонимная функция 1.9 MB, `jsxProd` 1.7 MB,
    `ChipIcon` 0.6 MB, `titlesOf` 0.4 MB, `LibraryTile` 0.3 MB). Доказано: паузы GC — не от мусора JS, который
    создаёт worfy во время прокрутки.
  - Не доказано: что машина под давлением памяти. На macOS «свободно» считает только ничьи страницы, система держит их
    мало и сама; 64.6 MB ещё не нехватка. Поэтому строка памяти теперь печатает и то, что давление доказывает: swap в
    работе (`sysctl -n vm.swapusage`) и уровень давления ядра (`kern.memorystatus_vm_pressure_level`: normal, warning,
    critical) — `pressureOnMac`, `parseSwapUsage`, `pressureLevel` в `test/e2e/frame-budget.ts`. Их читает процесс
    test-а, а не main: он на той же машине, а в функции, которую передаёт `app.evaluate`, у main нет `require`. Ещё
    строка печатает JS heap самого main и память его объектов вне heap (`process.memoryUsage`, внутри `memoryInMain`):
    это покажет, держит ли main байты копий картинок.
  - Что изменено в приложении: пока Library открыт, вид под ним не рисуется. `AppShell` ставит на область вида
    `data-covered="library"`, `shell.css` даёт ей `content-visibility: hidden`. Под этим слоем Blink не делает layout,
    paint и растр Canvas большого Project-а (React Flow с Node-ами fixture). Компоненты остаются смонтированными:
    у React Flow и Terminal-ов сохраняется состояние, после закрытия вид рисуется как был (test в
    `test/unit/shell.test.tsx`; mutant-ы — атрибут не ставится, правило CSS другое — красные). Видимая цена: за
    затемнённым фоном Library окно пустое, а не Canvas; так же сказано в `docs/features/sessions.md`. Другие слои на всё
    окно (Settings, Guide, Keyboard shortcuts) вид под собой не скрывают, их не трогал.
  - Не сделано, с доводами. Перерисовку React Canvas от потока Session не остановил: выборка показала 10.2 MB JS за
    всю часть, а `Flow` и `useSubagentTrees` так же работают в части `ticket`, где пауз нет. Остановить её можно только
    размонтированием (`<Activity>` лишь откладывает рендер), а это теряет состояние Canvas. Плитка вдали от вида уже
    снимает `<img>` целиком (test «a picture far out of view is unloaded» в `test/unit/library-view.test.tsx`).
    `width`/`height` у `<img>` не добавлял: Chromium декодирует сразу в меньший размер только JPEG, копия — PNG 480 px,
    атрибуты размер декода не меняют (довод, не замер). В main: кэш копий ограничен 48 MB, декодов всего 6 (у 300
    снимков 6 разных файлов), полные `nativeImage` живут только внутри `resizeWithNativeImage`. Что держит 530–680 MB
    main, не известно; это покажет новая строка памяти main.
  - Гипотеза, не доказана: длинные кадры — от нехватки памяти runner-а (около 1 GB у окна, 0.5–0.7 GB у main при 7 GB
    машины), а не от работы worfy. Проверит следующий CI run: уровень давления и swap до и после части.
- Раунд 5. Раунд 4 (bf3d6d170) тоже красный на macos-e2e: часть `library` — max 401.9 ms, на retry 706.9 ms; p95
  36–38 ms, p99 99–112 ms. Длинные кадры — в первые ~1.5 s части, окно не выполняет скрипт, CPU низкий. У машины
  свободно 57–92 MB, swap 0, давление normal, у окна около 1 GB. Значит, гипотеза о нехватке памяти не подтвердилась:
  swap не используется, ядро давления не видит.
  - Решение владельца 2026-12-06, вариант (а): часть `library` — только отчёт. Её строки p95/p99/max, медленных кадров и
    памяти печатаются, но бюджет её кадры не судит (`REPORT_ONLY_PARTS`, `checkedParts` в `test/e2e/frame-budget.ts`;
    unit test, mutant красный). Остальные части (canvas, session-view, ticket) судятся как раньше; бюджеты и timeout-ы
    не менялись. Довести Library до 200 ms на CI Mac и вернуть проверку — ticket 230.
  - Правка раунда 4 (`content-visibility: hidden` вида под Library, её test и строка в `docs/features/sessions.md`)
    снята: CI она не позеленила, а за Library оставляла пустое окно. Диагностика swap и давления осталась.
  - `origin/main` (ae09697c0, только документы) влит в ветку.
  - Head 14911da96 был красным на linux-tests и windows full-suite: contract test
    `test/contract/test-timeout-scale.test.ts:91` нашёл голое число лимита — `timeout: 5_000` у вызова `sysctl` в
    `pressureOnMac`. Лимит теперь идёт через общий множитель лимитов test-ов: `ms(5_000)` из `test/time-scale.ts`;
    само число не поднято.
