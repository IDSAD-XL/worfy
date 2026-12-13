# 06 — Interrupt активен, пока Session ждёт ответа о разрешении

Type: task
Status: done 2026-12-13T13:03Z
PR: #3086
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — MED», находка S19-M1

Кто: агент. Глубина review — `low`.

## Что происходит

На коммите `7aa0b65d9` шапка Session view держит кнопку Interrupt (остановить текущий ход): `<Interrupt
testId="session-interrupt" disabled={!busy} … />` (`src/renderer/session/SessionView.tsx:556`, сама кнопка — `:187`).
Ход, который ждёт ответа о разрешении, всё ещё идёт, поэтому `busy` включает и это состояние:
`const busy = state === 'busy' || state === 'needs_permission'` (`:271`). Когда окно не видит самого запроса, alert в
чате прямо говорит: «The Session waits for an answer this window cannot show. Interrupt refuses the request.»
(`:457`–`:458`).

Выживший mutant S19-M1: `busy = state === 'busy'`. Пока Session ждёт ответа о разрешении, Interrupt выключен, хотя
alert предлагает именно его, — человек не может остановить ход. Test-ы `needs_permission`
(`test/unit/session-view.test.tsx:859`, `:868`) проверяют alert и карточку запроса, а test Interrupt (`:999`) идёт в
состоянии `busy`. Mutant выжил во всех 10 test-файлах SessionView.

## Что делаем

Добавить test в `test/unit/session-view.test.tsx`, блок «SessionPanel» (`:799`), рядом с test-ом «interrupts the running
turn from the header» (`:999`). Проверка — через то, что человек видит и нажимает.

1. `answers['orchestrator.view'] = () => ({ view: view({ state: 'needs_permission' }) })` (`view` — `:251`),
   `answers['agent.requests'] = () => ({ requests: [] })`, `await mountPanel()` (`:801`).
2. Alert «… Interrupt refuses the request.» на экране (как на `:863`), кнопка Interrupt шапки
   (`screen.getByTestId('session-interrupt')`, её текст — «Interrupt») не выключена.
3. Клик по ней → в `asked` вызов `{ channel: 'agent.interrupt', input: { sessionId: 'pending-1' } }` (как на `:1003`).

С mutant-ом на шаге 2 кнопка выключена, и клик на шаге 3 ничего не шлёт.

Пересечение: открытый PR #2990 (`mutation-2026-12-13-r6/01`) и открытый Ticket `mutation-2026-12-13-r6/03` тоже
дописывают test-ы в этот файл, про другие mutant-ы. Кто приземляется вторым, делает rebase.

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Новый test в `test/unit/session-view.test.tsx`: с mutant-ом «`state === 'busy' || state === 'needs_permission'` →
      `state === 'busy'`» (`src/renderer/session/SessionView.tsx:271`) красный, без mutant-а — зелёный. Исполнитель
      ставит mutant в своём worktree, запускает test (`node scripts/vitest-electron.mjs test/unit/session-view.test.tsx`),
      снимает mutant (`git checkout -- src/renderer/session/SessionView.tsx`) и записывает оба exit code как evidence.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/session-view.test.tsx` exit 1 with mutant S19-M1 (busy = state === busy), exit 0 without it; second mutant header disabled={state !== busy} exit 1 · mac - · e8815729997d1ea283116488a65b28d7ad3832ae
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/session-view.test.tsx` exit 0 (101 passed), only an added test in the diff · mac - · e8815729997d1ea283116488a65b28d7ad3832ae
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `test/unit/session-view.test.tsx` — критерий 1 (extend: блок «SessionPanel», `:799`; `mountPanel`, `:801`; образцы `:859`, `:999`)

## Где в коде

- `src/renderer/session/SessionView.tsx` — `Interrupt` (`:187`), `busy` (`:271`), alert (`:457`–`:458`), кнопка в шапке (`:556`).
- `test/unit/session-view.test.tsx` — `view` (`:251`), блок «SessionPanel» (`:799`), `mountPanel` (`:801`), test-ы `needs_permission` (`:859`, `:868`), test Interrupt (`:999`).

## Итог

- Только test: код верен, новый test без mutant-а зелёный; `src/renderer/session/SessionView.tsx` не тронут.
- Новый test «interrupts from the header while the Session waits for a permission answer this window cannot show»
  (`test/unit/session-view.test.tsx:1024`): Session в `needs_permission`, запроса окно не видело; alert на экране,
  Interrupt шапки включён, клик шлёт `agent.interrupt` для `pending-1`.
- Mutant S19-M1 (`busy = state === 'busy'`, `SessionView.tsx:271`) — exit 1; второй mutant
  (`disabled={state !== 'busy'}` у Interrupt шапки, `:556`) — exit 1; без mutant-ов — exit 0 (101 passed).
- Ни один существующий test не изменён. `pnpm typecheck`, `pnpm lint` — exit 0.
