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
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/e2e-start-budget.test.ts` exit 0 (exit 1 before the fix: 6 of 13 red) · mac - · 8bb8845bd5ec5241339e1134e7a726963c73406c
- [ ] `START_RATIO` = 5, ни один timeout не поднят (diff это показывает).
  - evidence: commit pass · worfy-polish/244: cold reference starts and a named check of the one-Ticket start · - - · 8bb8845bd5ec5241339e1134e7a726963c73406c
- [ ] Замер п. 3 в «Итог»: R до и после worfy-project-panel 01–03, номера run-ов, вывод.
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR (с `macos-e2e`, который гоняет
      `epic-frame.spec.ts`).

## Итог

**Холодный против холодного (п. 1).** Выбрана свежая папка данных для каждого reference старта, не чередование.
Папка данных — это `userData` Electron-а (`src/main/index.ts`, `app.setPath('userData', dataRoot())`), поэтому
второй и третий старт в той же папке находили кэши первого. Первый reference идёт в `data`, второй и третий — в
`data-reference-1` и `data-reference-2` (новая функция `listProject` в `test/e2e/epic-frame.spec.ts` вписывает в
папку тот же репозиторий). Чередование оставило бы асимметрию тёплых и холодных стартов внутри R. Строка `perf`
теперь несёт `referenceStarts=…` (все три старта) и `referenceData=fresh`, строка в log — «each in app data of its
own».

**Потолок — своей проверкой (п. 2).** `startBudget` больше не обрезает бюджет на `RUNNER_START_CAP_MS`: на runner-е
он равен `max(3000, 5 × R)`. Медленный R падает раньше, на `slowReference` (`test/e2e/start-budget.ts`), с текстом
«a one-Ticket Project became interactive in … ms … over 4400 ms». Записанное значение — новый файл
`test/e2e/runner-reference-start.ts`: самый медленный R, который runner намерил, 2924 ms (run 47479800901 `main`,
2026-12-05 04:39 UTC, `macos-e2e (3/3)`, retry: старты 2924, 3382, 2332 ms), запас 1.5 — тот же, что у потолка
7.3 s над самым медленным стартом большого Project-а. Предел `REFERENCE_LIMIT_MS` = 2924 × 1.5 = 4386, округлено
вверх до 4400 ms. Там же обычный R — 1204 ms (медиана 108 job-ов 2026-11-09..25, замер worfy-polish 152).
`START_RATIO` = 5, ни один timeout не тронут. `RUNNER_START_CAP_MS` = 7300 остался для
`conversationStartBudget` (`test/e2e/orchestrator-start.spec.ts`). Цена решения: при R до 4400 ms бюджет большого
старта может дойти до 22 s — прежний потолок 7.3 s больше не держит большой старт в абсолютных единицах; держит его
только отношение 5 к R, а R держит своя проверка.

**Замер (п. 3) — неполный.** Аннотаций `perf` в check run-ах GitHub нет: Playwright кладёт их только в свой JSON
отчёт, а `gh api …/check-runs/<id>/annotations` у `macos-e2e` отдаёт одну строку про очередь macOS runner-ов
(проверено на job 145183718973, run 47373812138). Log-и целиком бриф читать запрещает. Единственный разрешённый
источник — artifact `e2e-results-*` упавших job-ов (`e2e-report.json` со stdout test-а), а он есть только у
красных shard-ов, где шёл `epic-frame.spec.ts`. До merge-ей worfy-project-panel 01–03 (2026-12-04 18:17 UTC) таких
run-ов нет: красные push run-ы `main` с 2026-11-29 до того часа — только 47085896694 (12-03, shard 2/3, без этого
test-а) и 46370066782 (11-30, `macos-e2e` зелёный). 5+5 run-ов набрать не удалось. Что есть:

| когда | run | R (три старта) | старт большого | N / R |
|---|---|---|---|---|
| 2026-11-09..25, до правки 152 | 108 job-ов `main` | медиана 1204, p75 1406, p90 1658 | — | медиана 3.33 |
| первый run после 152 | — | 930 | 2338 | 2.51 |
| 2026-12-05 04:39 | 47479800901, попытка 1 | 2248, 2652, 2099 → 2248 | 10250 | 4.6 |
| 2026-12-05 04:39 | 47479800901, retry | 2924, 3382, 2332 → 2924 | 8661 | 3.0 |
| 2026-12-05 05:53 | 47486089545 (числа из аудита) | → 1854 и 2418 | 9059 и 8233 | 4.9 и 3.4 |
| 2026-12-09 14:05 | 48319713195 | 1373, 1378, 1218 → 1373 | 4448 | 3.2 |
| 2026-12-09 16:44 | 48352860936 | 1696, 1808, 1527 → 1696 | 5585 | 3.3 |

Вывод: шум runner-а, не регресс — с оговоркой, что выборка «после» взята только из красных run-ов. Доводы: (1) на
2026-12-05 медленным был весь runner, не один старт: большой старт вырос в той же пропорции, N / R = 3.0–4.9, как
обычно; постоянная добавка к старту Project-а с одним Ticket-ом опустила бы N / R; (2) через четыре дня, на том же
коде worfy-project-panel, R = 1373 и 1696 — внутри прежнего распределения (между p75 и p90 ноября); (3) холодный
первый старт в каждом run-е не медленнее тёплых (1373 против 1378 и 1218, 2248 против 2652 и 2099). Отдельного
тикета на регресс нет. Полный замер 5+5 по зелёным run-ам требует log-ов job-ов — решение за Orchestrator-ом.

**Проверка.** Красный до правки: `node scripts/vitest-electron.mjs test/unit/e2e-start-budget.test.ts` — exit 1,
6 из 13 (бюджет при R = 1854 был 7300 вместо 9270; нет `REFERENCE_LIMIT_MS` и `slowReference`). После — exit 0,
13 из 13. Mutant-ы: вернуть `Math.min(RUNNER_START_CAP_MS, …)` в `startBudget` — 2 красных; предел `slowReference`
вдвое выше — 1 красный; `slowReference` и вне GitHub Actions — 1 красный. `pnpm typecheck` и `pnpm lint` — exit 0.
Сам e2e test (`test/e2e/epic-frame.spec.ts`) локально не запускался: доказательство — job `macos-e2e` на head PR.
