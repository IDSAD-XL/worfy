# 236 — Красный `main`: части sequence и work-track бюджета кадров дают одиночный кадр 200–385 ms

Type: bug
Status: claimed 2026-12-12T09:14Z
Branch: worfy-polish/236
Blocked by: None — can start immediately
Source: Orchestrator 2026-12-12. Push run 48319713195 на 04c0fe723 (#2855, worfy-agent-turn 11) и push run
48352860936 на f26905405 (#2864), job `macos-e2e (3/3)`: test упал и в попытке, и в retry. Между ними push run на
819c02e65 зелёный.

Кто: агент. Глубина review — `medium`.

## Что происходит

`test/e2e/frame-budget.spec.ts:418` — «renderer frames while a Session streams on the heavy-user fixture: p95, p99 and
the longest frame» — падает на `expect(verdict.failures).toEqual([])` (`:790`) с
`frames-streaming: a frame of N ms, over the budget of 200 ms`. Части `ticket` и `library` — report-only (polish 214,
230); в общий итог идут остальные, и превышают бюджет только две части, которые добавил worfy-agent-turn 11 (#2855
менял только test-ы — код приложения тот же):

| Run | Попытка | sequence max, ms | work-track max, ms | итог max |
|---|---|---|---|---|
| 48352860936 (f26905405) | 1 | 265.9 | 216.6 | 265.9 |
| 48352860936 (f26905405) | retry | 381.4 | 115.7 | 381.4 |
| 48319713195 (04c0fe723) | 1 | 200.8 | 147.8 | 200.8 |

Строки `[frames] slow frame` из лога (f26905405):

- sequence 265.9 ms: «a long animation frame of 259 ms (blocking 192 ms, render 4 ms, style and layout 0 ms), no
  script; main: no block over 200 ms; cpu … renderer 210 %»;
- sequence 381.4 ms (retry): «events: claudeHome.subagentsPushed (sent) ×1; … long animation frame of 385 ms (blocking
  323 ms, render 10 ms) no script»;
- work-track 216.6 ms: «long animation frame of 231 ms (blocking 167 ms, render 210 ms, style and layout 7 ms), scripts
  FrameRequestCallback 6 ms».
- В retry trace части sequence — 142.2 MB, test его не читает (предел 64 MB); `renderer.cpuprofile` retry-я лежит в
  artifact-ах run-а.

«no script» при blocking 192–323 ms и renderer CPU 210 % — похоже на работу вне скриптов кадра: GC, decode, worker,
обработка большого IPC-сообщения (`claudeHome.subagentsPushed`). Это гипотеза, не вывод.

Бюджет 200 ms — решение владельца (worfy-perf, 2026-12-01). Его не поднимают, timeout-ы тоже; части не делают
report-only без решения владельца.

## Что строить

1. Найти, что даёт длинный кадр в Sequence большой Session при прокрутке (1500 px каждые 50 ms) и в живом Work track:
   artifact-ы run-а 48352860936 (`renderer.cpuprofile`, trace work-track), код Sequence (`src/renderer/…sequence…`),
   Work track (`src/renderer/…work-track…`), приём `claudeHome.subagentsPushed` в renderer-е. Что нашли — в «Итог».
2. Убрать причину в коде приложения, чтобы кадр этих частей укладывался в 200 ms на CI Mac. Не менять сценарий части
   так, чтобы он мерил меньше работы (скорость прокрутки, размер fixture, число Subagent-ов остаются).
3. Если причина — размер одного IPC-сообщения или синхронная обработка большого списка, разбить работу по кадрам, как
   `worfy-perf` 06 сделал для `session-delta`.

## Где в коде

- `test/e2e/frame-budget.spec.ts` (`:115-116` описание частей f, g; `:686-720` части; `:770-790` вердикт),
  `test/e2e/frame-budget.ts`
- renderer Sequence и Work track — по grep `sequence-scroll`, `sequence-view`, `work-track-lane`
- приём `claudeHome.subagentsPushed` в renderer-е — по grep
- `test/unit/frame-budget.test.ts`, unit/contract test-ы изменённых модулей

## Готово, когда

- [ ] Причина длинного кадра названа в «Итог» с доказательством (профиль, trace или замер до/после).
  - evidence: commit pass · docs: worfy-polish/236 result: what made the sequence part's long frames · - - · 2dc56cc81d17b8a02d2a7687ca7cf98d45531fa6
- [ ] Unit или contract test на изменённую логику (разбиение работы, кеш, виртуализация — что окажется причиной).
      Красный до правки.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/sequence-view.test.tsx` exit 0, red before the fix · mac - · 2dc56cc81d17b8a02d2a7687ca7cf98d45531fa6
- [ ] `ci-ok` PR-а зелёный, и в нём `macos-e2e` прогнал `frame-budget.spec.ts` с частями sequence и work-track в
      бюджете (scripts/ci-scope.mjs должен выбрать этот spec по изменённым путям); строки
      `[frames] frames-streaming sequence` и `work-track` из лога PR-а — в «Итог» (их вписывает Orchestrator).

## Итог

**Что нашли (artifact-ы retry-я run-а 48352860936: `trace-sequence.json`, `trace-work-track.json`,
`renderer.cpuprofile`).** Часы trace и профиля общие, поэтому длинную задачу trace можно сопоставить с
отсчётами профиля.

- Кадр 385 ms части sequence. В trace это одна задача главного потока renderer-а длиной 363 ms
  (`SimpleWatcher::OnHandleReady`, +14.9 s от начала части). Профиль за те же 355 ms: 333 ms —
  `(garbage collector)`, остальное — React. Рядом в пуле потоков renderer-а 1411 ms параллельной разметки cppgc
  (куча DOM-объектов). Значит, длинный кадр — пауза сборки мусора на главном потоке. Ни IPC-сообщение, ни
  скрипт кадра его не дали. Кадр 259 ms первой попытки описан так же («no script», blocking 192 ms), но профиля
  у первой попытки нет.
- Что держит главный поток в части sequence. За 20.7 s части самая большая работа JS — `yOf` компонента
  `Lifelines` (`SequenceView.tsx`) и его callback-функция `findIndex`: 1932 + 721 ms. Это около 80 % всей работы
  React в части (рендер — 3229 ms). Diagram перерисовывается на каждом шаге прокрутки (`setView` в `onScroll`).
  Вместе с ним перерисовывался и `Lifelines`: для каждого из 60 lane-ов Subagent-ов он дважды просматривал все
  строки turn-а (тысячи). По 500-ms отрезкам профиля на это уходит в среднем около 65 ms из каждых 500 ms. Перед
  паузой и после неё у главного потока не было ни одного idle-отсчёта (14.8–16.5 s части). V8 не смог
  разметить кучу в простое и по шагам и закончил разметку одной атомарной паузой.
- Части work-track в retry-е бюджет не превысили: максимум 115.7 ms, в trace нет ни одной задачи главного потока
  дольше 40 ms. Кадр 216.6 ms первой попытки — фаза отрисовки («render 210 ms, style and layout 7 ms»). Ни
  профиля, ни trace у первой попытки нет, и по ним причину не назвать. Главный поток части загружен на 30–45 %
  синхронными перерисовками по IPC-событиям потока Orchestrator-а: Markdown — 523 ms из 5258, а также карточки
  Canvas и скрытый Session view. Это не код Work track. В этом тикете я это не менял (см. «Что не сделано»).

**Исправление.**
- `src/renderer/agent-turn/sequence.ts:353` — `lifelinesOf` считает линии жизни Subagent-ов за один проход. Он
  строит для строк нарастающую максимальную метку времени (строки идут не по времени) и для каждого конца
  ищет первую строку двоичным поиском. Итог тот же, что у прежнего просмотра всех строк, но работа — lanes × log
  rows, а не lanes × rows.
- `src/renderer/agent-turn/SequenceView.tsx:461` — `Lifelines` обёрнут в `memo`. Его props (`lanes`, `rows`,
  `tops`, `total`) берутся из мемоизированного layout-а и при прокрутке не меняются. Поэтому шаг прокрутки
  `Lifelines` больше не перерисовывает.
- Сценарий части не менялся: скорость прокрутки, fixture и число Subagent-ов прежние. В
  `test/e2e/frame-budget.spec.ts` добавлена только запись о находке в шапке-комментарии. Заодно spec попал в
  изменённые пути, и `scripts/ci-scope.mjs` выбирает его для `macos-e2e` этого PR. Проверено:
  `EVENT=pull_request BASE=4ad39be81 node scripts/ci-scope.mjs`, `macos-e2e-files` содержит
  `test/e2e/frame-budget.spec.ts`; без этой правки spec-а там не было.

**Test-ы** (`test/unit/sequence-view.test.tsx:436`). Все три красные до правки (`lifelinesOf is not a function`):
- `:470`, `:474` — `lifelinesOf` даёт то же, что прежний просмотр всех строк. Проверены строки не по времени,
  секции, строки без времени, часть после следующего сообщения, пустой turn и концы до первой и после последней
  строки.
- `:481` — на turn-е из 600 вызовов четыре шага прокрутки сдвигают окно строк, но `lifelinesOf` не вызывают.

Mutant-ы, каждый красный: без `memo` у `Lifelines` — красный `:481` («expected 5 to be 1»); `>` вместо `>=` в
двоичном поиске — красный `:470`; строки секций в нарастающем времени — красный `:470`.

**Что не сделано.**
- Пауза сборки мусора как таковая зависит от размера кучи и загрузки CI Mac. Исправление снимает самую большую
  лишнюю работу главного потока в части sequence. Уложится ли часть в 200 ms на CI Mac, покажет только
  `macos-e2e` этого PR.
- Фоновые перерисовки (Markdown, Canvas, скрытый Session view) по событиям потока в части work-track не тронуты.
  Это не код Work track, и для такой правки нужен свой тикет.
