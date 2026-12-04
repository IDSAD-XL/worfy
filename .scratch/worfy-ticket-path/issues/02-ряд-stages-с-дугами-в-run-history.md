# 02 — Ряд Stages с дугами в Run history: Detail panel выбранного Ticket-а и вкладка Rounds

Type: task
Status: claimed 2026-12-04T20:30Z
Branch: worfy-ticket-path/02
Blocked by: 01
Source: [spec.md](../spec.md), «Ticket-ы», 2; «Решение», пункт 5; «Решения по реализации» («Run history»); «Решения по
test-ам», Seam 3; истории 7, 10, 15; «Волны», Wave 2; [прототип](../../../docs/product/affectui/prototype-ticket-path.html),
вариант A

Кто: агент. Глубина ревью — `medium`.

## Что происходит

- В Run history `Retries` и вкладка Rounds считают повторы работы агентов, CI и gate, а не возвраты Stage
  (`docs/features/flight-recorder.md`).
- Spans run-а уже посчитаны при открытии Run history (ADR-0092).

## Что строить

1. Ряд Stages с дугами в Detail panel выбранного Ticket-а и во вкладке Rounds: Stages в ряд с временем и попытками;
   одна дуга на пару «откуда → куда» со счётом возвратов; причины строкой под дугами. Вид — вариант A прототипа.
2. Ряд строится из уже посчитанных spans run-а через модель Ticket-а 01. Нового чтения нет.
3. Stages окрашены, как в Stepper-е; вид на токенах worfy. Stages и причины доступны screen reader-у текстом.

## Где в коде

- `src/renderer/flight-recorder/DetailPanel.tsx` — Detail panel Run history
- `src/renderer/flight-recorder/LimitsBlock.tsx` — вкладка Rounds
- `src/renderer/flight-recorder/RunHistoryView.tsx` — Run history
- `src/renderer/pipeline/Stepper.tsx` и `src/renderer/pipeline/stepper.css` — цвета Stages
- `test/unit/flight-recorder-detail.test.tsx` — component test-ы Detail panel
- `test/e2e/flight-recorder-detail.spec.ts` — e2e Detail panel

## Готово, когда

- [ ] Component test-ы: ряд Stages с дугами и счётом в Detail panel выбранного Ticket-а и во вкладке Rounds; причины
      под дугами; Ticket без возвратов — ряд без дуг.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/flight-recorder-detail.test.tsx test/unit/flight-recorder-view.test.tsx test/unit/ticket-path.test.ts` exit 0 · mac - · 44323f5ae5e1b05f171c3f819ffe81c0b38b5f46
- [ ] Test: ряд строится без нового чтения (ни git, ни `gh` при открытии ряда).
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/flight-recorder-detail.test.tsx test/unit/flight-recorder-view.test.tsx` exit 0 (no call to main when the row opens) · mac - · 44323f5ae5e1b05f171c3f819ffe81c0b38b5f46
- [ ] axe без нарушений; Stages и причины есть текстом.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: test-run pass · `pnpm lint` exit 0, `pnpm typecheck` exit 0, `node scripts/vitest-electron.mjs <47 unit and contract test files of src/shared/flight-recorder and src/renderer/flight-recorder>` exit 0 · mac - · 44323f5ae5e1b05f171c3f819ffe81c0b38b5f46

## Итог

Ряд Stages с дугами строится из Stage spans, которые Run history уже получил с timeline run-а: новой функцией модели
Ticket-а 01 `stageRowOfTicket` (`src/shared/flight-recorder/ticket-path.ts:372`) поверх `stageRowOfSpans`
(`ticket-path.ts:327`). Событий Ticket-а у экрана нет, поэтому ряд берёт из spans то, что в них есть, а Stages, дуги и
счёт собирает теми же функциями, что и путь Ticket-а 01 (`stagesInRow`, `arcsOf`). Test
«has the Stages, attempts, times and arcs of the path from the same events» (`test/unit/ticket-path.test.ts:411`)
сверяет ряд из spans с путём из тех же событий: Stages, попытки, время и дуги совпадают.

- Detail panel: в Overview выбранного Ticket-а под полями — ряд Stages (`src/renderer/flight-recorder/DetailPanel.tsx:282`).
- Вкладка Rounds: под списком попыток `#N` — ряд каждого Ticket-а, который возвращался
  (`src/renderer/flight-recorder/LimitsBlock.tsx:203`).
- Вид — новый компонент `src/renderer/flight-recorder/StageRow.tsx` и `stage-row.css`, вариант A прототипа: Stages
  в ряд с временем и `×N`, одна дуга на пару «откуда → куда» со счётом, строка причин на дугу под дугами. Точка Stage
  окрашена, как точка Stepper-а: пройденная — `--ready-dot`, последняя — `--working-dot` и цвета working; дуги — цвета
  флага `↺` Stepper-а (`--blocked-ring`, `--blocked-text`). Stepper и `stepper.css` не правились: цвета взяты из тех же
  токенов. `RunHistoryView.tsx` тоже не правился: ряд встал в DetailPanel и LimitsBlock.
- Screen reader: дуги и их счёт — картинка (`aria-hidden`); Stages — список `Stages`, у каждой имя, время и
  «N attempts» текстом; причины — список `Returns` (test «gives a screen reader…», `test/unit/flight-recorder-detail.test.tsx:658`).
- Без нового чтения: test-ы открывают ряд в Detail panel и во вкладке Rounds, и fake bridge не получает ни одного вызова
  main (`test/unit/flight-recorder-detail.test.tsx:648`, `test/unit/flight-recorder-view.test.tsx:1150`). В e2e число
  чтений `gh` до и после открытия ряда одно и то же (`test/e2e/flight-recorder-detail.spec.ts:282`).
- axe — в e2e `test/e2e/flight-recorder-detail.spec.ts`, на ряде Ticket-а 07 ночного run-а в обеих темах. Локально
  не запускался (e2e только в CI), поэтому у пункта 3 нет строки evidence.
- Feature page `docs/features/flight-recorder.md` (английская) описывает ряд в Overview и во вкладке Rounds; перевод
  `docs/features/ru/` не правился — по rules.md, его обновит Ticket 07.

Выбор, где Ticket молчит:

- Причина возврата из span-а (`spanCauseOf`, `ticket-path.ts:308`): span `rejected` с причиной `REJECTED comment` или
  `gate:`-commit-ом `REJECTED: …`, `NARROW: REJECTED …` — `Gate REJECTED`; `NARROW …` — `Gate NARROW`;
  `<отметка>: failure` — имя отметки. Другой возврат — `new commit · reason unknown`, если head сменился, иначе новая
  подпись `reason unknown` (`REASON_UNKNOWN`). Оба считаются в `unknownReturns`. Текст commit-а Gate в ряд не попадает.
- Расхождение с путём Ticket-а 01, которое из spans не устранить: статус `review` head-а со словом Gate в span-е
  виден как `review: failure`, и ряд подписывает его `review`, а путь — `Gate REJECTED`. Возврат через Stage, пройденную
  за нулевое время, span-а не имеет, и ряд его не видит. Возврат не по отметке и не по commit-у (поздний красный CI,
  строка `Status:`) ряд подписывает `reason unknown`, путь — именем события.
- Порядок Stages — в порядке, в котором строка Ticket-а до них дошла: Pipeline-а у экрана нет.
- «≈» у Stage — если span покрывает несколько Stages или граница пришла из git; push и merge из GitHub ряд от
  других событий отличить не может, поэтому «≈» у них нет.
- Число запусков CI и красных внутри Stage CI ряд не показывает: в «Что строить» его нет, а путь 01 считает их по
  событиям check-ов, которых у экрана нет. У Stage из spans поле `ci` — `null`.
- Последняя Stage строки Ticket-а, не дошедшего до Done, отмечена словом `now` в живом run-е и `last` в законченном,
  чтобы её было видно не только по цвету. Ticket в Done такой Stage не имеет.
- Во вкладке Rounds — только Ticket-ы, у которых был хоть один возврат; без них блока нет.
- Ticket без возвратов показывает строку `No returns to an earlier Stage.` вместо дуг.
