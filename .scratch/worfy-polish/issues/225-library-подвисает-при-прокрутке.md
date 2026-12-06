# 225 — Library подвисает при прокрутке

Type: bug
Status: claimed 2026-12-06T11:52Z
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
      после, в CI (`ci-ok` на head PR), с тем же бюджетом, что у других частей.
- [ ] Числа «до» и «после» (p95, p99, самый длинный кадр части `library`) — в «Итог».
- [ ] Test: картинка далеко за экраном выгружена; `<video>` не смонтирован до подхода плитки к экрану; раз в минуту
      перерисовываются только подписи времени (счётчик отрисовок `LibraryTile`).
- [ ] Ни один timeout и ни один бюджет кадров не поднят (diff).
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
- [ ] (вручную) Сделай: в Stable worfy открой Library Project-а worfy, прокрути до конца и обратно, нажми «Show older»
      и прокрути снова → Должно быть: прокрутка не подвисает.
  - needs: mac stable
