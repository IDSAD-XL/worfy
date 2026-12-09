# 09: Вкладка Work — PR-ы, Session-ы, Run history и Code story, Evidence, сводка возвратов

Type: task
Status: done 2026-12-09T06:11Z
PR: #2824
Branch: worfy-epic-overview/09
Blocked by: 05
Source: [spec.md](../spec.md), «Ticket-ы», 9; «Решение», 3 (Work) и 6; решение владельца «Сводка возвратов — да»;
«Решено советником» («PR Ticket-а»); «Связи с другими Epic-ами» (`worfy-ticket-path`); истории 14, 21; «Волны», Wave 4

Кто: агент. Глубина ревью — `medium`.

## Что происходит

- Номера PR — в строках `PR:` Ticket-ов; модель Ticket-а 02 уже связывает PR с Ticket-ом по `Branch:`, `<epic>/<NN>` и
  `Repo:`.
- Session-ы Epic-а показывает рамка (`src/renderer/canvas/actions/EpicSessionHistory.tsx`); Run history фильтруется по
  Ticket-у `<epic>/<NN>` (`src/renderer/flight-recorder/filter.ts`); Code story открывает `src/renderer/stories/open.ts`;
  Evidence Ticket-а — `src/renderer/canvas/nodes/EvidenceMatrix.tsx` и `src/shared/workflow/evidence.ts`.
- Сводка возвратов Epic-а есть: Epic `worfy-ticket-path` влит, кроме приёмки (`src/renderer/canvas/actions/EpicReturns.tsx`,
  канал `src/shared/ipc/epic-returns.ts`, `src/main/ipc/epic-returns.ts`), со своим бюджетом вызовов. Место во вкладке
  Work заполняет этот Epic (правило «добавляет тот, что пойдёт вторым»).
- Сам обзор не вызывает модель и не ходит в GitHub.

## Что строить

1. **PR-ы** из строк `PR:`: номер, Ticket, ссылка наружу (URL строится из номера и репозитория, без запроса к GitHub).
2. **Session-ы** Epic-а — тот же список, что у рамки; щелчок открывает Session.
3. **Ссылки** в Run history с фильтром этого Epic-а (фильтр понимает имя Epic-а, а не только `<epic>/<NN>`) и в Code
   story Epic-а или Ticket-а, если она есть.
4. **Evidence:** по Ticket-у — «N of M verified» и ручные пункты, раскрытие — матрица, как в Ticket-е.
5. **Сводка возвратов** — та же, что открывает рамка (`EpicReturns`), частью вкладки Work; данные — тот же канал,
   без второго бюджета вызовов.
6. Пустые части называются: нет PR, нет Session-ов, нет Evidence.

## Где в коде

- `src/renderer/epic-overview/` — вкладка Work (новый файл, имя — предложение: `WorkTab.tsx`)
- `src/renderer/canvas/actions/EpicSessionHistory.tsx`, `src/renderer/canvas/actions/EpicReturns.tsx`
- `src/renderer/flight-recorder/filter.ts`, `src/renderer/stories/open.ts`
- `src/renderer/canvas/nodes/EvidenceMatrix.tsx`, `src/shared/workflow/evidence.ts`
- `src/shared/ipc/epic-returns.ts` — только чтение
- `test/unit/epic-overview-work.test.tsx` — новый; `test/unit/flight-recorder-filter.test.ts`,
  `test/unit/epic-returns-action.test.tsx`, `test/unit/epic-returns.test.ts`, `test/contract/epic-returns.test.ts` — прогнать

## Test-ы

- Component test-ы: PR-ы из строк `PR:` без вызова GitHub, Session-ы, ссылки в Run history и Code story, Evidence,
  сводка возвратов, пустые части, axe.
- Unit test: фильтр Run history по имени Epic-а.

## Готово, когда

- [ ] Component test: PR-ы из строк `PR:` со ссылкой; ни одного вызова канала GitHub или модели при открытии вкладки.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/epic-overview-work.test.tsx` exit 0 · mac - · ade7bb5c244f771bb8c59bb8f073d0afb573a6e1
  - evidence: review pass · PR #2824 · - - · 4dd4205bff40b41ebbc56cdaad7afb534761f2d3
- [ ] Component test: Session-ы, ссылки в Run history с фильтром Epic-а и в Code story; Evidence «N of M verified».
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/epic-overview-work.test.tsx` exit 0 · mac - · ade7bb5c244f771bb8c59bb8f073d0afb573a6e1
  - evidence: review pass · PR #2824 · - - · 4dd4205bff40b41ebbc56cdaad7afb534761f2d3
- [ ] Component test: сводка возвратов во вкладке Work — те же данные, что у рамки.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/epic-overview-work.test.tsx test/unit/epic-returns-action.test.tsx` exit 0 · mac - · ade7bb5c244f771bb8c59bb8f073d0afb573a6e1
  - evidence: review pass · PR #2824 · - - · 4dd4205bff40b41ebbc56cdaad7afb534761f2d3
- [ ] Unit test: фильтр Run history по имени Epic-а.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/flight-recorder-filter.test.ts` exit 0 · mac - · ade7bb5c244f771bb8c59bb8f073d0afb573a6e1
  - evidence: review pass · PR #2824 · - - · 4dd4205bff40b41ebbc56cdaad7afb534761f2d3
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/48236122894/job/148078027955 · ci - · 4dd4205bff40b41ebbc56cdaad7afb534761f2d3

## Итог

Вкладка Work — `src/renderer/epic-overview/WorkTab.tsx` и `work-tab.css`; в `EpicOverview.tsx` заглушка Work заменена
панелью с `WorkTab`, остальное не тронуто. При открытии вкладка не зовёт ни один канал: нет GitHub и нет модели.

- **Pull requests** — строки `PR:` из модели обзора (`epic.read`, Ticket 02), с Ticket-ом. Ссылка —
  `<страница репозитория>/pull/<N>`, страница — `repoUrl` модели workflow (из `origin` Project-а). PR другого
  репозитория (`PR: <repo>#N`, где `<repo>` — не последний кусок `repoUrl`) и PR Project-а без страницы на GitHub —
  текст с подсказкой, адрес не угадывается. Открытие — `shell.openExternal`.
- **Sessions** — `epicHistory(useArchive(projectId), epic)`, тот же список, что у «N sessions» рамки. Щелчок —
  `openSessionInProject` с транскриптом Session-а (только чтение).
- **Run history и Code story** — `openRunHistory(projectId, undefined, epic)` (список Run-ов Epic-а, чип «Epic filter»);
  Code story Epic-а и каждого Ticket-а, у которого она есть (`epicStoryPath`, `ticketStoryPath`, `openStoryFile`);
  причина отказа видна в строке `role="alert"`. Кнопки сборки story по кнопке здесь нет: она вызывает модель.
- **Evidence** — по Ticket-у с пунктами раздела «Готово, когда»: «N of M verified», «K of L manual verified» и тексты
  ручных пунктов; «Show the matrix» открывает `TicketEvidence`, как в focus mode. Файл Ticket-а (`tickets.read`)
  читается только при раскрытии.
- **Returns** — `EpicReturnsPanel` из `EpicReturns.tsx`: тот же hook чтения и тот же вывод, что у popover-а рамки
  (hook и тело вынесены внутри файла), канал `epicReturns.read` вызывается только по «Read returns» / «Read again».
- **Пустые части** названы: «No pull requests…», «No archived Sessions of this Epic.», «No Code story yet.», «No
  Evidence…», у Epic-а без Ticket-ов — «No Tickets: no returns to read.»
- **Фильтр Run history** (`filter.ts`): текст, равный имени Epic-а одного из Ticket-ов Run-а, оставляет span-ы
  Ticket-ов именно этого Epic-а, а не Epic-а, чьё имя с него начинается (`shop` ≠ `shop-admin`). Прочие слова — как
  раньше, по подстроке.
- Feature page `docs/features/epic-frames.md` (вкладка Work, файл и test в таблицах) и `docs/features/flight-recorder.md`
  (фильтр по имени Epic-а) — только английские; русский перевод — Ticket 14.

Test-ы: `test/unit/epic-overview-work.test.tsx` (новый, 13 test-ов, axe), `test/unit/flight-recorder-filter.test.ts`
(по имени Epic-а), `test/unit/epic-overview-view.test.tsx` (Work больше не пустая). Mutant-ы: отключённое чтение имени
Epic-а в фильтре, ссылка на PR другого репозитория, чтение возвратов при открытии вкладки — все красные.
