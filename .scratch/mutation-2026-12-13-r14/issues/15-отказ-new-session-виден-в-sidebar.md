# 15 — отказ main в «New session» виден в разделе Sessions sidebar

Type: task
Status: done 2026-12-21T02:47Z
PR: #3193
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — MED», находка S27-M6

Кто: агент. Глубина review — `low`.

## Что происходит

На коммите `d2e77091b` кнопка «New session» раздела Sessions в sidebar (`sidebar-new-session`,
`src/renderer/shell/sidebar/SessionsSection.tsx:246`) открывает меню Vendor-ов (`NewSessionVendor`, `:239`); выбор зовёт
`newSession` (`:164`), а тот — `sessions.new`. Отказ main показывается в разделе:
`if (!result.ok) { setProblem(result.error); return }` (`:168`–`:170`), текст — с role `alert` (`:337`). Если main не
ответил списком Vendor-ов (`sessions.vendors`), меню сразу выбирает Vendor по умолчанию
(`src/renderer/session/NewSessionVendor.tsx:81`–`:86`).

Выживший mutant S27-M6: `setProblem(result.error)` удалён. Отказ `sessions.new` (например, Vendor не вошёл) ничего
видимого не делает: человек жмёт кнопку, и ничего не происходит. Test-ы файла проверяют отказ только для «New Product
Session» (`:196`), у которого свой обработчик (`newProductSession`, `:178`).

## Что делаем

Добавить test в `test/unit/sidebar-section.test.tsx`, блок «Sessions: New Product Session» (`:129`), рядом с test-ом
«shows main's refusal in the section and stays on the Canvas» (`:196`, его форма — образец). Helper-ы: `preload` (`:135`,
на `sessions.vendors` отвечает отказом — меню берёт Vendor по умолчанию), `draw` (`:161`).

1. `preload({ ok: false, error: 'Codex is not signed in' })`; `await draw()`.
2. Клик `sidebar-new-session` (в `act`) → `(await screen.findByRole('alert')).textContent` — `Codex is not signed in`;
   среди вызовов `preload` есть `sessions.new` без `kind`.

С mutant-ом alert-а нет.

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Новый test в `test/unit/sidebar-section.test.tsx`: с mutant-ом «`setProblem(result.error)` удалён из `newSession`»
      (`src/renderer/shell/sidebar/SessionsSection.tsx:169`) красный, без mutant-а — зелёный. Исполнитель ставит mutant в
      своём worktree, запускает test (`node scripts/vitest-electron.mjs test/unit/sidebar-section.test.tsx`), снимает
      mutant (`git checkout -- src/renderer/shell/sidebar/SessionsSection.tsx`) и записывает оба exit code как evidence.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/sidebar-section.test.tsx` exit 1 with mutant S27-M6 (setProblem(result.error) removed from newSession), exit 0 without it · mac - · cae57cd0e
- [ ] Test нажимает кнопку и читает alert по роли; ни один существующий test не изменён; остальные test-ы файла,
      `test/unit/linked-read-only.test.tsx` и `test/unit/sidebar-all-projects.test.tsx` зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/sidebar-section.test.tsx test/unit/linked-read-only.test.tsx test/unit/sidebar-all-projects.test.tsx test/unit/history-popover.test.tsx test/unit/shell.test.tsx test/unit/show-archived-node.test.tsx test/unit/vendor-badge.test.tsx` exit 0 · mac - · cae57cd0e
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `test/unit/sidebar-section.test.tsx` — критерии 1 и 2 (extend: блок «Sessions: New Product Session», `:129`; образец `:196`)
- `test/unit/linked-read-only.test.tsx`, `test/unit/sidebar-all-projects.test.tsx` — критерий 2 (без изменений)

## Где в коде

- `src/renderer/shell/sidebar/SessionsSection.tsx` — `newSession` (`:164`, отказ `:168`–`:170`), `newProductSession` (`:178`), меню (`:239`), кнопка (`:246`), alert (`:337`).
- `src/renderer/session/NewSessionVendor.tsx` — `sessions.vendors` и Vendor по умолчанию (`:81`–`:86`).
- `test/unit/sidebar-section.test.tsx` — блок `:129`, `preload` (`:135`), `draw` (`:161`), образец (`:196`).

## Итог

- Новый test «New session shows main's refusal in the section» в `test/unit/sidebar-section.test.tsx:210`, блок
  «Sessions: New Product Session». Он жмёт `sidebar-new-session`; `preload` отказывает в `sessions.vendors`, меню
  сразу берёт Vendor по умолчанию, `sessions.new` отвечает отказом `Codex is not signed in`. Test читает этот текст из
  alert-а по роли и проверяет, что `sessions.new` спрошен один раз, с `{ projectId }` и без `vendor` и `kind`.
- Код верен и сейчас: без mutant-а файл зелёный (exit 0, 16 test-ов), код не менялся.
- Mutant S27-M6 «`setProblem(result.error)` удалён из `newSession`» (`SessionsSection.tsx:169`) — exit 1, красный
  только новый test.
- Mutant «`setProblem('Could not start the Session')` вместо ошибки main» (`:169`) — exit 1, красный только новый test.
- Mutant «`pick.current(undefined)` удалён» (`NewSessionVendor.tsx:84`, нет Vendor-а по умолчанию) — exit 1, красный
  только новый test.
- Существующие test-ы не менялись. Все 7 файлов test-ов, которые импортируют `SessionsSection`, — exit 0 (144 test-а);
  `pnpm typecheck` и `pnpm lint` — exit 0. `ci-ok` на head PR ждёт Orchestrator.
