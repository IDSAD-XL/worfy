# 225 — Library подвисает при прокрутке

Type: bug
Status: blocked 2026-12-06T19:54Z
Blocked reason: the code of #2734 was reverted by #2752 (main red: frame-budget part library had 215-833 ms GC frames); it comes back together with the fix of ticket 229 in PR #2751
Waits: agent
PR: #2734
Branch: worfy-polish/225
Blocked by: —
Source: владелец 2026-12-06, скриншот Results в Work panel: прокрутка Library подвисает.

Кто: агент. Глубина review — `medium`.

## Что происходит

Подозреваемые (прочитано в коде 2026-12-06; что из них даёт подвисание, решает замер, а не этот список):

- **Нет виртуализации.** `src/renderer/results/Library.tsx:218-241` рисует каждый день, каждую плитку и каждую строку
  Code story; страница — 300 Results (`LIBRARY_PAGE`, `src/shared/results/library.ts:30`), «Show older» добавляет ещё
  300 к тем же DOM-узлам (`Library.tsx:242-246`).
- **IntersectionObserver на каждую плитку** (`useSeen`, `Library.tsx:48-66`): раз увиденная картинка не выгружается
  никогда, так что после прокрутки до конца в DOM живут все картинки.
- **Перерисовка всего списка раз в минуту.** `useNow()` (`src/renderer/limits/useLimits.ts:43-48`, `REDRAW_MS` =
  60 000, строка 9) стоит в `Library.tsx:262` и отдаёт `now` всему виду; `LibraryTile` (`Library.tsx:68-98`) не
  memo, `onOpen` — новая функция на каждую плитку при каждой отрисовке (`Library.tsx:225`, `:234`). Тот же `now`
  пересчитывает `dayLabel` у каждого дня (`Library.tsx:219-220`).
- **Картинка — файл целиком.** `<img>` без `decoding="async"` и `loading="lazy"`, без уменьшенной копии
  (`src/renderer/project-panel/ResultPicture.tsx:71`); файл Evidence до 8 MB (`EVIDENCE_FILE_LIMIT_BYTES`,
  `src/shared/images.ts:105`) декодируется в плитку ~200 px.
- **`<video preload="metadata">` на каждый клип** (`ResultPicture.tsx:60`): каждый клип в DOM — свой декодер.
- **Два процесса git на картинку Evidence из commit-а** (`git ls-tree` и `git cat-file blob`,
  `src/main/images/stores.ts:8-11`, `:62-75`, `:88`), без кэша: прокрутка с 300 скриншотами — до 600 процессов.
- Тень у плитки — только при наведении (`src/renderer/project-panel/project-panel.css:658-659`);
  `src/renderer/results/library.css:24` — тень самого Dialog-а, не плиток. Не подозреваемый.
- `test/e2e/frame-budget.spec.ts` меряет три части — Canvas (`:414`), Session view (`:428`), карточку Ticket-а
  (`:441`); Library не меряется. Бюджет — решение Epic-а `worfy-perf` (50 ms / 200 ms): ни одного кадра дольше 200 ms,
  p99 — по правилу шума (`test/e2e/frame-budget.spec.ts:72-79`, `test/e2e/frame-budget.ts`).

## Что строить

1. **Сначала красный замер.** Часть `library` в `test/e2e/frame-budget.spec.ts` (после `ticket`, тем же `measurePart`):
   fixture Project-а с ≥300 Results, среди них скриншоты PNG по 4–8 MB и клипы; Library открыта, прокрутка до конца
   и обратно колесом с постоянной скоростью. Бюджет тот же, что у других частей. Число «до» — в «Итог».
2. **Правки** — по замеру, сколько нужно, чтобы часть стала зелёной:
   - оконная отрисовка дней и плиток или `content-visibility: auto` с `contain-intrinsic-size` у дня и плитки;
   - `LibraryTile` и `StoryRow` в `memo`, `onOpen` — устойчивая функция (`useCallback` с id Result-а);
   - `now` — только в подписи времени (свой маленький компонент с `useNow`), не во всём виде;
   - `<img decoding="async" loading="lazy">`; картинка далеко за экраном выгружается (`seen` снова false);
   - уменьшенная копия для больших картинок (размер плитки × devicePixelRatio) или предел размера через меньшую копию;
     где её держать — в кэше папки данных worfy (ADR-0005), не в репозитории;
   - `<video>` не монтируется, пока плитка не у экрана; до того — первый кадр картинкой или рисованная плитка;
   - чтения git для Evidence — кэш по (commit, путь) в памяти main и/или одно `git cat-file --batch` на repository
     вместо двух процессов на файл.
3. Не поднимать timeout-ы и бюджет кадров (правило владельца в `rules.md`, «Timeout-ы test-ов не подстраивают по
   одному»).

## Где в коде

- `src/renderer/results/Library.tsx:48-66`, `:68-98`, `:100-119` (`StoryRow`), `:164`, `:218-246`, `:262`
- `src/renderer/project-panel/ResultPicture.tsx:54-73` — `<video>` и `<img>`
- `src/renderer/results/library.css`, `src/renderer/project-panel/project-panel.css:626-700` — плитки
- `src/renderer/limits/useLimits.ts:43-48` — `useNow` (не менять; брать уже в подписи)
- `src/main/images/stores.ts:62-75`, `:83` (`committedFile`), `:117` (`evidenceImageStore`) — чтение Evidence из
  commit-а
- `src/shared/results/library.ts:30` — `LIBRARY_PAGE`
- `test/e2e/frame-budget.spec.ts`, `test/e2e/frame-budget.ts` — часть `library` и fixture
- `test/unit/library-view.test.tsx`, `test/unit/library.test.ts`, `test/contract/results-list.test.ts`
- `test/contract/evidence-from-commit.test.ts`, `test/contract/evidence-image-protocol.test.ts` — кэш чтений git, если
  он будет

## Готово, когда

- [ ] Часть `library` в `test/e2e/frame-budget.spec.ts` (≥300 Results, большие PNG, клипы) красная до правки и зелёная
      после, в CI (`ci-ok` на head PR), с тем же бюджетом, что у других частей. Не выполнен: перенесён в ticket 230 —
      по решению владельца 2026-12-06 (а) часть `library` только печатает свои кадры, пока ticket 230 не вернёт проверку.
  - evidence: review pass · PR #2734 · - - · 643f4480f7f247f80574dbb656f32e3baea99847
- [ ] Числа «до» и «после» (p95, p99, самый длинный кадр части `library`) — в «Итог».
  - evidence: review pass · PR #2734 · - - · 643f4480f7f247f80574dbb656f32e3baea99847
- [ ] Test: картинка далеко за экраном выгружена; `<video>` не смонтирован до подхода плитки к экрану; раз в минуту
      перерисовываются только подписи времени (счётчик отрисовок `LibraryTile`).
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/library-view.test.tsx test/contract/evidence-from-commit.test.ts` exit 0 · mac - · 664c80c4b77efef85b5555cfc3acee423ec9a774
  - evidence: review pass · PR #2734 · - - · 643f4480f7f247f80574dbb656f32e3baea99847
- [ ] Ни один timeout и ни один бюджет кадров не поднят (diff).
  - evidence: test-run pass · `git diff origin/main..HEAD -U0 | grep -E "^-.*(timeout|FRAME_BUDGET|maxMs|frameMs|setTimeout)"` exit 1, no line · mac - · 664c80c4b77efef85b5555cfc3acee423ec9a774
  - evidence: review pass · PR #2734 · - - · 643f4480f7f247f80574dbb656f32e3baea99847
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/47669959835/job/146155577951 · ci - · 643f4480f7f247f80574dbb656f32e3baea99847
- [ ] (вручную) Сделай: в Stable worfy открой Library Project-а worfy, прокрути до конца и обратно, нажми «Show older»
      и прокрути снова → Должно быть: прокрутка не подвисает.
  - needs: mac stable

## Итог

Сделано (ветка `worfy-polish/225`):

- **Замер.** В `test/e2e/frame-budget.spec.ts` — часть d `library`: после части c тест пишет в Workflow Project
  heavy-user fixture 300 скриншотов и 24 клипа (Evidence-строки в конце 324 файлов Ticket-ов, файлы — в
  `<epic>/evidence/`), открывает Library через Command palette, нажимает «Show older», пока она есть, и крутит список
  колесом по 150 px каждые 50 ms до конца и обратно (`measurePart('library', …)`). Бюджет тот же: части судятся вместе
  (`judgeFrames`, сценарий `frames-streaming`). Скриншоты — 6 PNG из шума от 4,2 до 7,5 MB (`noisePng`, без сжатия),
  каждый под 50 именами жёсткими ссылками: на диске 35 MB вместо 1,7 GB; у каждой картинки свой день. Клипы — копии
  `test/fixtures/evidence-clip/clip.webm`. Помощники и их unit-тесты — `test/e2e/frame-budget.ts`,
  `test/unit/frame-budget.test.ts`. Круг 3: колесо внутри замера — события `mouseWheel` через
  `Input.dispatchMouseEvent` DevTools session окна, положение списка — `Runtime.evaluate` той же session
  (`wheelToEnds`, `wheelBy`); ни одного действия Playwright между стартом и остановкой записи. Причина: на run-е PR
  macos-e2e часть шла 316 s, p95 153 ms, макс. 1699,5 ms — trace Playwright снимал DOM списка вокруг каждого из ~138
  `mouse.wheel`, и эти снимки попадали в кадры. Событие колеса, а не `scrollTop` из скрипта: ближе к прокрутке
  человека, Chromium обрабатывает его как колесо мыши.
- **Картинки у экрана, не все прокрученные.** `useSeen` заменён на `useNear` (`src/renderer/results/Library.tsx`):
  плитка ставит `<img>` или `<video>`, когда подходит к видимой части списка на 200 px, и снимает, когда уходит дальше
  1500 px. Наблюдателей два на весь список (`watchNearIn`), их `root` — сам прокручиваемый список (круг 2: в первом
  круге было по два на плитку, 648 на 324 Results, и без `root` поля считались от окна).
  `<img decoding="async" loading="lazy">` (`ResultPicture.tsx`).
- **Плитка — копия картинки не шире 480 px** (круг 4). Плитка просит `?width=480` (`pictureAtWidth`,
  `src/shared/images.ts`). Main делает PNG через `nativeImage` один раз на файл и хранит копию в памяти, до 48 MB
  (`src/main/images/protocol.ts`, `renditions`). Ключ меняется вместе с файлом: device, inode, размер и время
  изменения; у файла commit-а — commit и имя. Плитки одной картинки ждут одной копии. Открытый скриншот — целый файл.
- **Минутные часы перерисовывают только подписи.** `now` ушёл из вида: время плитки и строки (`Age`), название дня
  (`DayTitle`) и то, что слышит screen reader (`TileName`, `StoryName`), — маленькие компоненты, которые читают одни
  часы на всю Library (`useMinute`, `useSyncExternalStore`, один таймер; круг 2 — вместо `useNow` на каждую подпись).
  `LibraryTile` и `StoryRow` — `memo`, `onOpen` — одна функция на весь список (`useCallback`).
- **Плитки вдали не раскладываются и не рисуются**: `content-visibility: auto` с `contain-intrinsic-size` у кнопки
  плитки и строки (`library.css`).
- **git для Evidence из commit-а**: место файла в commit-е (`git ls-tree`) запоминается по (repository, commit, путь),
  до 4096 записей (`listedIn`, `src/main/images/stores.ts`); картинка, прочитанная снова, — один процесс git, а не два.
  Не найденный файл не запоминается: в partial clone blob может прийти со следующим fetch.

Числа CI (macos-e2e, часть `library`):

- Круг 2 (колесо через `mouse.wheel` Playwright, в замере снимки trace): часть шла 316 s, p95 153 ms, самый длинный
  кадр 1699,5 ms — число мерило trace, а не Library.
- Круг 3, head 9ed020fbb, run 47656582630 (колесо через DevTools session, плитка — целый скриншот): p95 34,6 ms,
  p99 83,7 ms, самый длинный кадр 332,8 ms (retry: 34,9 / 81,5 / 336,9 ms). У медленных кадров нет script-а, render и
  layout 0–9 ms, CPU main до 161 %, renderer-а до 188 %, сборка мусора renderer-а 216 ms в кадре 336,9 ms. Это «до»
  для копии картинки. «Колесо 21 шаг вниз и 117 вверх» — не рост списка: клик Playwright по «Show older» прокрутил
  список к концу, и замер начинался почти внизу. С круга 4 замер начинается сверху.
- Круг 4 (копия не шире 480 px): числа даст macos-e2e на head PR.
- После возврата вместе с 229 (PR #2751): часть `library` осталась красной на CI Mac — run 47698056648 (50b28be62):
  583,3 ms, retry 369 ms; head bf3d6d170: 401,9 ms, retry 706,9 ms (p95 36–38 ms, p99 99–112 ms), длинные кадры —
  в первые ~1,5 s части, без script-а и при низком CPU; swap 0, давление памяти normal. По решению владельца
  2026-12-06, вариант (а), часть `library` — только отчёт: её строки печатаются, но бюджет её кадры не судит
  (`REPORT_ONLY_PARTS` в `test/e2e/frame-budget.ts`). Первый пункт «Готово, когда» не выполнен и перенесён в ticket 230
  (Library в бюджете кадров на CI Mac).

Локально e2e не запускался (бриф: без локального e2e и без запуска Electron): числа — только из CI, строка
`[frames] frames-streaming library: …` в логе job-а macos-e2e. «До» самых первых правок CI не дал: тестовый commit без
правки не прогонялся отдельно. Замер на уровне renderer-а (jsdom, unit-тесты
`test/unit/library-view.test.tsx`, счётчик отрисовок картинки плитки): раз в минуту до правки перерисовывалась каждая
плитка (2 из 2 в тесте), после — ни одна; открытие скриншота поверх Library до правки перерисовывало все плитки, после —
ни одной; картинок в DOM после прокрутки до правки — все прокрученные, после — только в 1500 px от экрана.

Выбрано, где тикет молчит:

- `content-visibility`, а не оконная отрисовка: меньше кода, клавиатура, поиск по странице и screen reader видят все
  плитки. Свойство — на кнопке, а не на `li` и не на дне: paint containment не срезает focus ring кнопки, а у дня с
  300 плитками угаданная высота была бы далека от настоящей.
- Уменьшенная копия (круг 4) — в памяти main, не в кэше папки данных: меньше кода, нет файлов для уборки. Цена:
  после перезапуска копии делаются снова. `nativeImage` уменьшает синхронно в main thread — один раз на файл; в e2e
  это 6 разных файлов (300 скриншотов — жёсткие ссылки на 6 PNG, у ссылок один inode). Копия на диске и уменьшение
  вне main process — если первый показ многих новых больших скриншотов окажется медленным.
- Кэш места файла в commit-е вместо одного `git cat-file --batch`: долгоживущий процесс на repository с его жизненным
  циклом — больше кода и новая точка отказа; кэш убирает половину процессов при повторном чтении.
- Имя плитки для screen reader-а — `aria-labelledby` на скрытый `span` внутри кнопки вместо `aria-label`: так время в
  имени обновляется без перерисовки плитки. Тесты читают accessible name, а не атрибут.
- Клип до подхода к экрану — пустая рамка плитки, как было (не первый кадр и не рисованная плитка): такая плитка
  дальше 200 px от экрана и не видна.
- Evidence для части d пишется после части c, а не в fixture до запуска: части a–c меряют то же, что и раньше.
