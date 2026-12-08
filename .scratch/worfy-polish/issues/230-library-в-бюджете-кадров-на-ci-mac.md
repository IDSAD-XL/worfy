# 230 — Бюджет кадров на CI Mac: вернуть части `library` и `ticket` в проверку

Type: task
Status: blocked 2026-12-07T00:52Z
Blocked reason: waits the agent; the no-script stalls of the CI Mac runner (library 207-333 ms, canvas 466 ms in run 47720724299; ticket 249.5 ms with the renderer off the CPU 149 ms in push run 47813598619) are the common cause of both report-only parts, library and ticket; the Library mount queue of #2759 cut the library part's p99 from ~110 to ~36 ms
Waits: agent
PR: #2759
Branch: worfy-polish/230
Blocked by: None
Source: owner decision 2026-12-06 (а) on #2751

Кто: агент. Глубина review — `medium`.

## Что происходит

- В `test/e2e/frame-budget.spec.ts` часть `library` (прокрутка Library с 300 Results: большие PNG, клипы, рисованные
  плитки) по решению владельца 2026-12-06 (а) — только отчёт: её строки p95/p99/max, медленных кадров и памяти
  печатаются, но бюджет 200 ms её кадры не судит (`REPORT_ONLY_PARTS`, `checkedParts` в `test/e2e/frame-budget.ts`).
  Остальные части (canvas, session-view) судятся как раньше.
- Часть `ticket` — тоже только отчёт, по решению владельца 2026-12-08 (ticket 214, раунд 6). Push run 47813598619 на
  159bca134, `macos-e2e (2/3)`: кадр 216,9 ms в попытке, 249,5 ms в retry. Trace retry-я: стадия
  `SendBeginMainFrameToCommit` 278 ms, главный поток renderer-а вне CPU 149 ms (gpu 29 ms, browser 49 ms), промежуток
  между BeginFrame-ами 18 ms. Это простой процесса или машины без скрипта, как у `library`, а не работа JS. Подробности —
  «Итог» ticket-а 214.
- Числа macos-e2e на PR #2751 (worfy-polish 225 и 229): head 50b28be62 (run 47698056648) — самый длинный кадр 583,3 ms,
  на retry 369 ms; head bf3d6d170 — 401,9 ms, на retry 706,9 ms; p95 36–38 ms, p99 99–112 ms.
- Длинные кадры — в первые ~1,5 s части, сразу после открытия Library. Окно в них не выполняет скрипт, CPU низкий.
- Память runner-а CI Mac (7 GB): у машины свободно 57–92 MB, swap 0, уровень давления памяти ядра normal. Окно (Tab)
  держит около 1 GB, main (Browser) 530–680 MB, GPU около 127 MB. Выборка heap окна за всю часть — 10.2 MB аллокаций JS:
  мусор JS причиной не назван.
- Что уже сделано: плитка снимает картинку дальше 1500 px от вида (225), копия `?width=` не шире 480 px кэшируется окном
  по закреплённому адресу (229). Подробности и профили — «Итог» ticket-ов 225 и 229.

## Что строить

1. Найти, что занимает первые ~1,5 s части `library` на CI Mac, и довести самый длинный кадр до бюджета 200 ms.
   Варианты, не обязательство: `decoding="async"` у картинки плитки; копии `?width=` меньше 480 px; меньше картинок,
   смонтированных сразу при открытии Library (например, только те, что в виде, остальные — по мере прокрутки).
2. Вернуть части `library` и `ticket` в проверку: убрать их из `REPORT_ONLY_PARTS` (`test/e2e/frame-budget.ts`) и
   комментарий о решениях владельца в `test/e2e/frame-budget.spec.ts`.
3. Бюджеты, ожидания и timeout-ы spec-а не поднимать.

## Где в коде

- `src/renderer/results/Library.tsx` — плитки, `useNear`, `KEEP_MARGIN`
- `src/renderer/project-panel/ResultPicture.tsx` — картинка плитки и адрес её копии
- `src/main/images/protocol.ts` — копии `?width=`
- `test/e2e/frame-budget.ts` — `REPORT_ONLY_PARTS`, `checkedParts`
- `test/e2e/frame-budget.spec.ts` — часть `library`; бюджет и timeout-ы не менять
- `test/unit/frame-budget.test.ts` — test списка судимых частей
- `test/unit/library-view.test.tsx` — поведение плиток

## Готово, когда

- [ ] Части `library` и `ticket` снова судятся бюджетом кадров: их нет в `REPORT_ONLY_PARTS`, unit test это проверяет.
  Перенесено: ждёт агента — одиночные остановки runner-а CI Mac без script-а, общая причина обеих частей (решение
  Orchestrator-а, раунд 3; часть `ticket` — решение владельца 2026-12-08, ticket 214).
  - evidence: review pass · PR #2759 · - - · cacde3b8eb399883504cdf682fbaa54530b29e00
- [ ] Бюджет кадров и timeout-ы не подняты (diff).
  - evidence: commit pass · worfy-polish/230: Library tiles take turns to mount; judge the library part again · - - · 5e66f08bf
  - evidence: review pass · PR #2759 · - - · cacde3b8eb399883504cdf682fbaa54530b29e00
- [ ] `pnpm lint`, `pnpm typecheck`, test-ы затронутых модулей — exit 0.
  - evidence: test-run pass · `pnpm lint` exit 0, `pnpm typecheck` exit 0, `node scripts/vitest-electron.mjs` on 7 test files of the touched modules exit 0 · mac - · 5e66f08bf
  - evidence: test-run pass · `pnpm lint` exit 0, `pnpm typecheck` exit 0, `node scripts/vitest-electron.mjs` on 5 test files of the touched modules exit 0 (round 2) · mac - · 511ba7bea
  - evidence: review pass · PR #2759 · - - · cacde3b8eb399883504cdf682fbaa54530b29e00
- [ ] `ci-ok` зелёный на head PR с частью `library` как проверкой (macos-e2e, `frame-budget.spec.ts`), и push run `main`
  после merge зелёный.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/47723207593/job/146318925937 · ci - · cacde3b8eb399883504cdf682fbaa54530b29e00

## Итог

Сделано (ветка `worfy-polish/230`):

- **Плитки у вида ставят картинки по очереди** (`watchNearIn`, `src/renderer/results/Library.tsx`). Раньше плитка
  ставила `<img>` или `<video>` в тот же момент, когда наблюдатель называл её близкой. При открытии Library наблюдатель
  называет близкими сразу все плитки вида и 200 px вокруг, и на CI Mac около 44 картинок ставились в одном кадре. Теперь
  близкая плитка встаёт в очередь. Каждый кадр анимации (`requestAnimationFrame`) пускает `MOUNT_PER_FRAME` = 4 картинки:
  сначала те, что в виде списка, затем ближайшие (`distanceFromView`, по `getBoundingClientRect` списка и плитки).
  Остальные идут в следующих кадрах. Плитка, ушедшая из 200 px до своей очереди, из очереди выходит и встаёт снова, когда
  вернётся. Плитка, чья картинка ещё стоит (не дальше 1500 px), очереди не занимает. Закрытие Library отменяет
  запрошенные кадр и idle callback.
  - Цель — источник (a): около 44 декодирований и загрузок на GPU в одном кадре. Попутно и (c): первые запросы копий
    `?width=` приходят в main не все сразу, а по 4 за кадр. Сам main (`src/main/images/*`) и ширину копии не трогал:
    их меняет PR #2758 (ticket 228).
- **Клип ставит `<video>` только в idle time** (`requestIdleCallback`), по одному за кадр и только когда ни одна
  картинка не ждёт. Без `requestIdleCallback` — на следующем кадре.
  - Цель — источник (b): запуск media pipeline (`preload="metadata"`, декод первого кадра) у нескольких `<video>`
    вместе с картинками.
  - `preload="none"` и рисованная плитка вместо `<video>` до наведения — не сделано. ADR-0120 (пункт 2), spec
    worfy-results и `docs/features/sessions.md` говорят: «у клипа — первый кадр со знаком ▶». Без `<video>` первого
    кадра нет, а постера клипа main не делает. Поэтому клип показывает первый кадр, как раньше, только позже картинок.
- `decoding="async"` у картинки плитки уже стоял (225), не менял.
- **Часть `library`** в раундах 1–2 судилась снова (`REPORT_ONLY_PARTS` пуст); в раунде 3 она снова только отчёт
  (см. ниже). Бюджет кадров, ожидания и timeout-ы не менялись.
- **Диагностика**: все прежние строки остались. Новая строка `[frames] library: N pictures and M clips mounted in the
  first 1.5 s of the part, … over the whole part` — счёт `<img>` и `<video>`, добавленных в список Library, через
  `MutationObserver` в окне (`startMountsInWindow`, `stopMountsInWindow`, `mountLine`). Запускается и читается через
  DevTools session окна до и после замера; не проверка.
- Видимое поведение: картинки при открытии Library появляются за несколько кадров, клипы — после картинок. Это
  сказано в абзаце Library `docs/features/sessions.md`. Русская страница абзаца о Library не имеет.

Проверки:

- Test-ы `test/unit/library-view.test.tsx` (6 новых, describe «the tiles near the view take turns to mount»): кадр
  пускает 4 картинки, сначала те, что в виде; остальные идут в следующих кадрах, и ни одна не остаётся; клип — только в
  idle time, после картинок, по одному, с `preload="metadata"`; картинка, пришедшая пока клип ждёт, идёт первой; плитка,
  ушедшая до очереди, не ставит картинку и ставит при возврате; стоящая картинка не занимает очередь; закрытие не
  оставляет кадра и idle callback. Прежние test-ы файла прокручивают очередь (`runTurns`) и не изменились по смыслу.
- `test/unit/frame-budget.test.ts`: судятся все четыре части; `mountLine` считает первые 1,5 s и всю часть.
- Mutant-ы, все красные: (1) прежнее поведение — плитка ставит картинку сразу, как только близка (5 test-ов);
  (2) без сортировки по расстоянию от вида (1); (3) клип в очереди картинок (2); (4) после кадра оставшиеся не получают
  следующий кадр (1); (5) закрытие не отменяет кадр (1); (6) стоящая картинка снова занимает очередь (1);
  (7) `library` снова в `REPORT_ONLY_PARTS` (1).
- gate fast не дал вердикта: lint (41 s) и typecheck прошли, а шаг test-ов завис на 8 минут — worker vitest стоял в
  `uv_fs_event_start` → `open` (`sample` процесса), известное зависание `fs.watch` на этом Mac (так же у ticket-а 228, и на
  базе). Gate остановлен по указанию Orchestrator-а (exit 143) и не повторялся; доказательство — запуски test-файлов
  затронутых модулей по именам, `pnpm lint`, `pnpm typecheck`.
- Раунд 2 (review раунда 1, два finding-а med и один low). (1) Пока клип ждал idle callback, `nextFrame` не просил
  кадр, и картинки, пришедшие в это время, ждали idle time. Теперь кадр просится всегда, когда ждёт картинка; test
  «a picture that comes near while a clip waits for idle time mounts on the next frame» красный на прежней строке.
  (2) `requestIdleCallback` получил `{ timeout: CLIP_IDLE_DEADLINE_MS }` (500 ms): окно, которое не простаивает ни в
  одном кадре, всё равно покажет клип; test с подделкой idle, которая соблюдает timeout, красный без него. (low) Test
  закрытия Library проверяет и отменённый idle callback; mutant без `cancelWhenIdle` красный. Абзац Library в
  `docs/features/sessions.md` говорит о полусекунде и о картинках, которые клип не задерживает. Gate не запускался
  (зависает на этом Mac); test-файлы по именам — exit 0, 159 test-ов; `pnpm typecheck`, `pnpm lint` — exit 0.
- Раунд 3. CI run 47720724299 на 9e0c2a55b, macos-e2e: часть `library` — p99 35,5 ms, max 332,9 ms (первая попытка),
  p99 37,5 ms, max 207,4 ms (retry); до ticket-а p99 ~84–112 ms, max 400–707 ms. В первые 1,5 s ставилось 8–16 картинок
  и 1 клип (было около 44). Оставшиеся длинные кадры 233–333 ms — без script-а, render 1–14 ms, CPU 19–27 %; в той же
  попытке часть `canvas`, которая судится на `main` неделями, дала кадр 466 ms того же вида. Это одиночные остановки
  runner-а CI Mac (ticket 214), код Library их не уберёт. Решение Orchestrator-а: правку Library оставить, часть
  `library` — снова только отчёт по решению владельца 2026-12-06 (а): `REPORT_ONLY_PARTS` = {`library`} с комментарием,
  unit test набора восстановлен, вся диагностика и строка счёта картинок остались. Пункт 1 «Готово, когда» не отмечен и
  перенесён: ждёт ticket 214.
- e2e локально не запускался (бриф). Уйдут ли длинные кадры первых 1,5 s, покажет только macos-e2e на head PR: строка
  `[frames] frames-streaming library: …` и новая строка счёта картинок и клипов.
