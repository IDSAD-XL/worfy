# 09: Вкладка Work — PR-ы, Session-ы, Run history и Code story, Evidence, сводка возвратов

Type: task
Status: claimed 2026-12-09T05:13Z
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
- [ ] Component test: Session-ы, ссылки в Run history с фильтром Epic-а и в Code story; Evidence «N of M verified».
- [ ] Component test: сводка возвратов во вкладке Work — те же данные, что у рамки.
- [ ] Unit test: фильтр Run history по имени Epic-а.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
