# 230 — Library в бюджете кадров на CI Mac: вернуть часть `library` в проверку

Type: task
Status: claimed 2026-12-06T23:29Z
Branch: worfy-polish/230
Blocked by: None
Source: owner decision 2026-12-06 (а) on #2751

Кто: агент. Глубина review — `medium`.

## Что происходит

- В `test/e2e/frame-budget.spec.ts` часть `library` (прокрутка Library с 300 Results: большие PNG, клипы, рисованные
  плитки) по решению владельца 2026-12-06 (а) — только отчёт: её строки p95/p99/max, медленных кадров и памяти
  печатаются, но бюджет 200 ms её кадры не судит (`REPORT_ONLY_PARTS`, `checkedParts` в `test/e2e/frame-budget.ts`).
  Остальные части (canvas, session-view, ticket) судятся как раньше.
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
2. Вернуть часть `library` в проверку: убрать её из `REPORT_ONLY_PARTS` (`test/e2e/frame-budget.ts`) и комментарий о
   решении владельца в `test/e2e/frame-budget.spec.ts`.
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

- [ ] Часть `library` снова судится бюджетом кадров: её нет в `REPORT_ONLY_PARTS`, unit test это проверяет.
- [ ] Бюджет кадров и timeout-ы не подняты (diff).
- [ ] `pnpm lint`, `pnpm typecheck`, test-ы затронутых модулей — exit 0.
- [ ] `ci-ok` зелёный на head PR с частью `library` как проверкой (macos-e2e, `frame-budget.spec.ts`), и push run `main`
  после merge зелёный.

## Итог
