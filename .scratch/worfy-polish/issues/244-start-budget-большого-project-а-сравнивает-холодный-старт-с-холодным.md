# 244 — Start budget большого Project-а сравнивает холодный старт с холодным

Type: bug
Status: claimed 2026-12-13T02:51Z
Branch: worfy-polish/244
Blocked by: —
Source: аудит flaky test-ов 2026-12-13 (Orchestrator; код прочитан на `origin/main` d9356bf99), пункт 4: два красных
push run-а `main` 2026-12-05 (47479800901, 47486089545) на `test/e2e/epic-frame.spec.ts:1113`.

Кто: агент. Глубина review — `medium`.

## Что происходит

- Test «an Auberge-sized Project is interactive within 3 s…» (`test/e2e/epic-frame.spec.ts:1113`, проверка `:1212`)
  на GitHub Actions судит старт большого Project-а относительно: бюджет — `START_RATIO` (5) × R, где R — медиана трёх
  стартов Project-а с одним Ticket-ом (`REFERENCE_STARTS`, `:1111`), но не больше `RUNNER_START_CAP_MS` (7300 ms;
  `startBudget` в `test/e2e/start-budget.ts`). Потолок связывает с R = 1460 ms: дальше относительная проверка молча
  становится абсолютной проверкой wall time.
- Асимметрия в самом test-е: три reference старта идут в одной папке данных приложения (`dataDir`), холодный только
  первый; большой Project получает свежую папку `data-auberge` (`:1135`) и стартует холодным.
- Оба падения 2026-12-05 (04:39 и 05:53): R = 1854, 2418, 2248 и 2924 ms (при замере worfy-polish 152 — 930 ms);
  старт большого Project-а — 9059, 8233, 10250 и 8661 ms, отношения 4.9, 3.4, 4.6 и 3.0. Каждый раз ниже 5, но выше
  потолка 7300 ms. Соседние push run-ы зелёные, test с тех пор не менялся.
- R вырос вдвое между 2026-12-04 и 12-05. Рядом по времени — merge-и worfy-project-panel 01–03 (стартовое окно и
  панель Project-а: #2608, #2611, #2615, 2026-12-04 20:17–23:32 +0200). Это может быть настоящий регресс старта
  Project-а с одним Ticket-ом, а не шум runner-а.

## Что строить

Правило владельца: ни отношение 5, ни один timeout не поднимаются.

1. **Холодный против холодного.** Каждый reference старт получает свою свежую папку данных (как `data-auberge` у
   большого), или старты чередуются: reference, большой, reference. Что выбрано и почему — в «Итог».
2. **Работа потолка — отдельной именованной проверкой.** Вместо `Math.min(RUNNER_START_CAP_MS, …)` в `startBudget`
   — своя проверка R против записанного известного значения R runner-а: файл с числом, откуда оно (run-ы, дата) и
   запасом, рядом с `start-budget.ts`. Аудит назвал образец `test/perf/known/`, но такой папки в репозитории нет —
   место файла выбирает implementer. Медленный старт с одним Ticket-ом тогда падает детерминированно на своей
   проверке с понятным текстом, а не иногда внутри проверки большого старта.
3. **Замер: регресс ли рост R.** По log-ам CI runner-а, которые implementer может прочитать (аннотация `perf`
   `interactive=…ms reference=…ms` из `:1211` в job-ах `macos-e2e` push run-ов `main`): R до merge-ей
   worfy-project-panel 01–03 и после них, по нескольку run-ов с каждой стороны. Числа и вывод (регресс или шум) — в
   «Итог». Регресс — отдельный Ticket с числами, не правка в этом PR.
4. `test/unit/e2e-start-budget.test.ts` — под новую форму `startBudget` и проверки R.

## Где в коде

- `test/e2e/epic-frame.spec.ts` — `REFERENCE_STARTS` (`:1111`), test `:1113`, reference старты и `data-auberge`
  (`:1118–1137`), проверка `:1212`
- `test/e2e/start-budget.ts` — `START_RATIO`, `RUNNER_START_CAP_MS`, `startBudget`
- `test/unit/e2e-start-budget.test.ts`
- новый файл с записанным R runner-а (место — по выбору implementer-а)

## Готово, когда

- [ ] Каждый reference старт и старт большого Project-а идут в одинаковых условиях (свежая папка данных или
      чередование); видно по коду test-а и по строке `perf` run-а.
- [ ] Медленный R падает на своей проверке против записанного значения, с текстом о старте Project-а с одним
      Ticket-ом; test в `test/unit/e2e-start-budget.test.ts` красный до правки, зелёный после.
- [ ] `START_RATIO` = 5, ни один timeout не поднят (diff это показывает).
- [ ] Замер п. 3 в «Итог»: R до и после worfy-project-panel 01–03, номера run-ов, вывод.
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR (с `macos-e2e`, который гоняет
      `epic-frame.spec.ts`).

## Итог
