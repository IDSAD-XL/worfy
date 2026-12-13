# 03 — Другое сообщение после своего prompt-а видно в чате

Type: task
Status: done 2026-12-13T08:51Z
PR: #3027
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — MED», находка M2

Кто: агент. Глубина review — `low`.

## Что происходит

На коммите `b6e5df1a4` store событий Session-ов (`src/renderer/session/store.ts`) показывает отправленное сообщение
сразу. Событие `prompt` (`:541`) кладёт строку user notice и запоминает её текст в `echo` (`:546`). Claude Code потом
присылает ту же user notice ещё раз. `:549` выбрасывает только её: `event.type === 'notice' && event.kind === 'user' &&
log.echo !== null && event.text === log.echo`. Другая user notice, пришедшая раньше эха, проходит.

Выживший mutant: убрано `&& event.text === log.echo`. Test-ы остаются зелёными: test эха
(`test/unit/session-view.test.tsx:331`) присылает только само эхо, и никакая другая notice не приходит раньше него.
С таким кодом после своего prompt-а пропадает первая user notice, даже если это другое сообщение (из второго окна, с
Linked machine, из очереди). А настоящее эхо потом встаёт вторым экземпляром.

## Что делаем

Добавить test в `test/unit/session-store.test.tsx`, новым `it` в блок `an event that is not a delta` (`:219`), через
`open()` (`:49`): он уже присылает Session A `prompt('go')`, так что `echo` равно `'go'`. Затем
`accept(A, { type: 'notice', kind: 'user', text: 'b', at: 1 }, { type: 'notice', kind: 'user', text: 'go', at: 1 })`
→ `shown(A)` равно `['notice: go', 'notice: b']`.

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Новый test в `test/unit/session-store.test.tsx`: с mutant-ом «убрать `&& event.text === log.echo`»
      (`src/renderer/session/store.ts:549`) он красный, без mutant-а — зелёный. Исполнитель ставит mutant в своём
      worktree, запускает test (`node scripts/vitest-electron.mjs test/unit/session-store.test.tsx`), снимает mutant
      (`git checkout -- src/renderer/session/store.ts`) и записывает оба exit code как evidence.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/session-store.test.tsx` exit 1 with the mutant (`&& event.text === log.echo` removed, src/renderer/session/store.ts:549), exit 0 without it · mac - · 1635775778a2bce523905e1c4bb8cc570bf62af4
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/session-store.test.tsx` exit 0, 36 of 36 passed; git diff origin/main shows only an added it · mac - · 1635775778a2bce523905e1c4bb8cc570bf62af4
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `test/unit/session-store.test.tsx` — критерии 1 и 2 (extend: блок `an event that is not a delta`, `:219`; `open()`, `:49`)

## Где в коде

- `src/renderer/session/store.ts` — событие `prompt` (`:541`), `echo` (`:546`), выброс эха (`:549`).
- `test/unit/session-store.test.tsx` — `open()` (`:49`), блок `an event that is not a delta` (`:219`).

## Итог

- Код верен: новый test зелёный на текущем `src/renderer/session/store.ts`, правки кода нет.
- Новый test в `test/unit/session-store.test.tsx:256`, последним в блоке `an event that is not a delta`: после
  `prompt('go')` приходят user notice `b`, затем эхо `go`; в чате `['notice: go', 'notice: b']`.
- Mutant M2 (убрано `&& event.text === log.echo`, `store.ts:549`): новый test красный (exit 1), остальные 35 —
  зелёные; без mutant-а все 36 зелёные (exit 0).
- Второй mutant (`echo: event.type === 'result' ? null : log.echo` заменено на `echo: null`, `store.ts:556`, то есть
  любое событие сбрасывает ожидание эха): тоже красный только новый test (exit 1). До этого тикета он выживал в этом
  файле.
- `pnpm typecheck` exit 0, `pnpm lint` exit 0. Gate по брифу не запускался.
