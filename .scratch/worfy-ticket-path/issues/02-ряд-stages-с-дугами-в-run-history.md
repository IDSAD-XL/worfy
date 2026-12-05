# 02 — Ряд Stages с дугами в Run history: Detail panel выбранного Ticket-а и вкладка Rounds

Type: task
Status: done 2026-12-04T22:34Z
PR: #2626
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
  - evidence: test-run pass · node scripts/vitest-electron.mjs test/unit/flight-recorder-detail.test.tsx test/unit/flight-recorder-view.test.tsx test/unit/ticket-path.test.ts test/contract/flight-recorder-night-returns.test.ts exit 0 (review round 1: Stage order, the Gate's word, the target of an arc) · mac - · 142fc3013b1843a4170722af7ea159e1df3603bb
  - evidence: test-run pass · node scripts/vitest-electron.mjs test/unit/flight-recorder-detail.test.tsx test/unit/flight-recorder-view.test.tsx test/unit/ticket-path.test.ts test/contract/flight-recorder-night-returns.test.ts test/unit/no-github-git.test.ts exit 0 (CI fix: the e2e Profile account, no git word in the detail test) · mac - · 691ba8c6fb63ae088ce4377d8784c93b4110b913
  - evidence: review pass · PR #2626 · - - · 22ff504a0e49bc0eda82f2d2918c32536862e620
- [ ] Test: ряд строится без нового чтения (ни git, ни `gh` при открытии ряда).
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/flight-recorder-detail.test.tsx test/unit/flight-recorder-view.test.tsx` exit 0 (no call to main when the row opens) · mac - · 44323f5ae5e1b05f171c3f819ffe81c0b38b5f46
  - evidence: test-run pass · node scripts/vitest-electron.mjs test/unit/flight-recorder-detail.test.tsx test/unit/flight-recorder-view.test.tsx exit 0 (no call to main when the row opens) · mac - · 142fc3013b1843a4170722af7ea159e1df3603bb
  - evidence: review pass · PR #2626 · - - · 22ff504a0e49bc0eda82f2d2918c32536862e620
- [ ] axe без нарушений; Stages и причины есть текстом.
  - evidence: review pass · PR #2626 · - - · 22ff504a0e49bc0eda82f2d2918c32536862e620
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: test-run pass · `pnpm lint` exit 0, `pnpm typecheck` exit 0, `node scripts/vitest-electron.mjs <47 unit and contract test files of src/shared/flight-recorder and src/renderer/flight-recorder>` exit 0 · mac - · 44323f5ae5e1b05f171c3f819ffe81c0b38b5f46
  - evidence: test-run pass · pnpm lint exit 0, pnpm typecheck exit 0, node scripts/vitest-electron.mjs <48 unit and contract test files of src/shared/flight-recorder and src/renderer/flight-recorder> exit 0 · mac - · 142fc3013b1843a4170722af7ea159e1df3603bb
  - evidence: test-run pass · pnpm lint exit 0, pnpm typecheck exit 0, node scripts/vitest-electron.mjs <48 unit and contract test files of src/shared/flight-recorder and src/renderer/flight-recorder> test/unit/no-github-git.test.ts exit 0 · mac - · 691ba8c6fb63ae088ce4377d8784c93b4110b913
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/47431862121/job/145398220366 · ci - · 22ff504a0e49bc0eda82f2d2918c32536862e620

## Итог

Ряд Stages с дугами строится из Stage spans, которые Run history уже получил с timeline run-а: новой функцией модели
Ticket-а 01 `stageRowOfTicket` (`src/shared/flight-recorder/ticket-path.ts:437`) поверх `stageRowOfSpans`
(`ticket-path.ts:365`). Событий Ticket-а у экрана нет, поэтому ряд берёт из spans то, что в них есть, а Stages, дуги и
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
- axe — в e2e `test/e2e/flight-recorder-detail.spec.ts`, в обеих темах: на ряде Ticket-а 07 ночного run-а без
  возвратов (`:282`) и в test-е с возвратами (`:347`) — на ряде в Detail panel и во вкладке Rounds. Возвраты даёт
  вариант ответов `gh` ночного run-а `test/e2e/night-returns.ts`: первый commit PR 460 сделан до открытия PR, и у
  Ticket-а 07 две дуги — `Agent review → Implementing · Gate REJECTED` и `Gate & merge → Agent review · new commit ·
  reason unknown`. Вердиктами считаются только комментарии аккаунта Project-а (`github.account`), поэтому test
  кладёт в Claude home stand-in `bin/profile`, который отвечает на `--field github.account` словом `owner`
  (`accountProfile`); без него дуг нет — так упал первый запуск в CI. Contract test
  `test/contract/flight-recorder-night-returns.test.ts` проверяет эти дуги в main без Electron, с теми же ответами
  Profile. e2e локально не запускался (только в CI), поэтому у пункта 3 нет строки evidence.
- Feature page `docs/features/flight-recorder.md` (английская) описывает ряд в Overview и во вкладке Rounds; перевод
  `docs/features/ru/` не правился — по rules.md, его обновит Ticket 07.

Выбор, где Ticket молчит:

- Причина возврата из span-а (`spanCauseOf`, `ticket-path.ts:308`): span `rejected` с причиной `REJECTED comment` или
  `gate:`-commit-ом `REJECTED: …`, `NARROW: REJECTED …` — `Gate REJECTED`; `NARROW …` — `Gate NARROW`;
  `<отметка>: failure` — имя отметки. Другой возврат — `new commit · reason unknown`, если head сменился, иначе новая
  подпись `reason unknown` (`REASON_UNKNOWN`). Оба считаются в `unknownReturns`. Текст commit-а Gate в ряд не попадает.
- Статус `review` head-а, согласный с Gate (`gate: REJECTED` без причины, `from-github.ts`), span раньше называл
  `review: failure`. Ревью round 1: `stagesOf` пишет в причину такого span-а `Gate REJECTED` / `Gate NARROW`
  (`src/shared/flight-recorder/spans.ts:423`), и ряд подписывает его словом Gate, как путь Ticket-а 01 (test
  `test/unit/ticket-path.test.ts:518`). Правка `spans.ts` — вне раздела «Где в коде», её потребовал вердикт.
- Расхождение с путём Ticket-а 01, которое из spans не устранить: возврат не по отметке и не по commit-у (поздний
  красный CI, строка `Status:`) ряд подписывает `reason unknown`, путь — именем события. Возврат, у которого нет span-а
  ни до, ни после (вся петля за нулевое время), ряд не видит.
- Куда ведёт дуга (`targetOf`, `ticket-path.ts:346`): span `rejected` возвращает в Implementing (rework есть только у
  неё), span `stopped` называет Stage сам (`back to <Stage>`, `idOfLabel` — по имени из spans, по каталогу видов Stage
  или `Check «x»`). Первая Stage следующего span-а — только запасной путь для span-а без такой причины. Так дуга не
  промахивается, когда Ticket ушёл со Stage в ту же секунду (отказ и push в одну секунду) или Stage после push прошла
  за нулевое время (test-ы `test/unit/ticket-path.test.ts:529`, `:559`, `:573`).
- Stage, в которую привели только возвраты и в которой Ticket не провёл времени, получает коробку со временем 0 и
  попыткой на каждый возврат (`ticket-path.ts:365`, test `:541`).
- Порядок Stages: Pipeline-а у экрана нет, поэтому Stage, пройденная вперёд, встаёт после предыдущей, а Stage, в
  которую Ticket впервые попал возвратом, — перед Stage, откуда вернулся, и перед любой уже стоящей Stage, чей вид в
  каталоге `STAGE_KINDS` идёт позже (`kindRank`, `ticket-path.ts:336`). Ticket, которого продолженный run подхватил в
  Agent review, показан `Implementing, CI, Agent review`, и дуга идёт влево (test `test/unit/ticket-path.test.ts:507`).
  У check-а места в каталоге нет: он встаёт только перед Stage, откуда вернулся. Передать Pipeline в `RunView` — правка
  схемы IPC и сервиса; ряд обошёлся без неё.
- «≈» у Stage — если span покрывает несколько Stages или граница пришла из git; push и merge из GitHub ряд от
  других событий отличить не может, поэтому «≈» у них нет.
- Число запусков CI и красных внутри Stage CI ряд не показывает: в «Что строить» его нет, а путь 01 считает их по
  событиям check-ов, которых у экрана нет. У Stage из spans поле `ci` — `null` (test `test/unit/ticket-path.test.ts:541`).
- Последняя Stage строки Ticket-а, не дошедшего до Done, отмечена словом `now` в живом run-е и `last` в законченном,
  чтобы её было видно не только по цвету (test-ы `test/unit/flight-recorder-detail.test.tsx:632`, `:676`). Ticket в
  Done такой Stage не имеет.
- Вкладка Rounds считает ряды Ticket-ов в `useMemo` по spans экрана (`LimitsBlock.tsx:203`), не на каждый рендер.
- Во вкладке Rounds — только Ticket-ы, у которых был хоть один возврат; без них блока нет.
- Ticket без возвратов показывает строку `No returns to an earlier Stage.` вместо дуг.
