# 01 — hide_node не скрывает Node, который ушёл в архив во время ожидания Browser-ов

Type: task
Status: claimed 2026-12-13T06:51Z
Branch: mutation-2026-12-13-r7/01
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — HIGH», находка H2

Кто: агент. Глубина review — `medium`.

## Что происходит

На коммите `1d8ef591b` tool `hide_node` MCP-сервера Canvas (`src/main/mcp/canvas-server.ts:266`) сначала проверяет Node
(`checked`, `:267`–`:271`: Node есть, не в архиве — через `nodeOf`, `:182`; закреплённый (locked) Node скрыть нельзя).
Скрытие Node-а Session может увести с Canvas её Browser-ы, поэтому tool ждёт, пока их страницы ответят про несохранённые
правки (`layout.askBrowsersFirst`, `:275`; в store — `src/main/layout/store.ts:486`). Ожидание может длиться долго:
страница спрашивает человека. После ожидания `:276` проверяет Node ещё раз: `apply({ ...op, id: checked().id }, args.id)`.
Store сам `hide` не проверяет: `case 'hide'` (`src/main/layout/store.ts:254`) ставит `hidden` любому Node, в том числе
Node в архиве.

Выживший mutant: повторная проверка на `:276` убрана (`id: checked().id` → `id: op.id`). Test-ы остаются зелёными:
test скрытия Node-а Session (`test/contract/canvas-tools.test.ts:495`) не меняет Node во время ожидания, а test
закреплённых Node-ов (`:478`) отказывает ещё до ожидания. С таким кодом Node, который человек убрал в архив, пока
Browser-ы отвечали, всё равно становится скрытым: agent видит отказ «archived» (его даёт `nodeOf` внутри `apply`,
`:202`), но запись уже сделана, и после Restore из архива Node возвращается скрытым. Закреплённым Node во время ожидания
сегодня стать не может (операции, которая меняет `locked`, в `src/shared/layout/types.ts` нет), но tool отвечает за это
сам, и второй test это фиксирует.

## Что делаем

Добавить test-ы в `test/contract/canvas-tools.test.ts`, в блок `hide_node of a Session Node` (`:495`) или новым блоком
рядом:

1. Node Session `session:a` и Browser с `openedBy: 'a'`, как в test-е на `:496`. Ответ Browser-ов
   (`store.setBrowserKeeper`, второй аргумент) кладёт Node Session в архив:
   `store.apply(PROJECT, { op: 'archive', batch: 'b', nodes: [{ id: 'session:a', rule: 'idle' }] })` (схема операции —
   `src/shared/layout/types.ts:183`). Затем `hide_node` для `session:a` → отказ с `/archived/`, а в Layout у
   `session:a` `hidden: false`.
2. Свой `CanvasLayout` через `connect(context({ layout }))` (`context`, `:125`): `get` и `apply` идут в настоящий `store`,
   но после `askBrowsersFirst` `get` отдаёт Node с `locked: true`. `hide_node` с `hidden: true` → отказ с `/locked/`, и
   `apply` с операцией `hide` не вызван.

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Новые test-ы в `test/contract/canvas-tools.test.ts`: с mutant-ом «`id: checked().id` → `id: op.id`»
      (`src/main/mcp/canvas-server.ts:276`) каждый красный, без mutant-а — зелёный. Исполнитель ставит mutant в своём
      worktree, запускает test-ы (`node scripts/vitest-electron.mjs test/contract/canvas-tools.test.ts`), снимает
      mutant (`git checkout -- src/main/mcp/canvas-server.ts`) и записывает оба exit code как evidence.
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `test/contract/canvas-tools.test.ts` — критерии 1 и 2 (extend: блок `hide_node of a Session Node`, `:495`; `context`, `:125`)

## Где в коде

- `src/main/mcp/canvas-server.ts` — `nodeOf` (`:182`), `apply` (`:200`), `hide_node` (`:266`), ожидание Browser-ов (`:275`), повторная проверка (`:276`).
- `src/main/layout/store.ts` — `case 'hide'` (`:254`), `setBrowserKeeper` (`:470`), `askBrowsersFirst` (`:486`).
- `src/shared/layout/types.ts` — операция `archive` (`:183`).
- `test/contract/canvas-tools.test.ts` — `context` (`:125`), блок закреплённых Node-ов (`:478`), блок `hide_node of a Session Node` (`:495`).
