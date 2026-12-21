# 11 — Project, удалённый с Machine, не ломает выбор Project-ов обязанности Assistant

Type: task
Status: done 2026-12-21T02:47Z
PR: #3193
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — MED», находка S25-M3

Кто: агент. Глубина review — `low`.

## Что происходит

На коммите `d2e77091b` в Settings → Assistant → Duties у обязанности, которая работает по Project-ам, есть кнопки
Project-ов и «All Projects» (`DutyProjects`, `src/renderer/settings/AssistantSection.tsx:238`). Выбранными считаются
только Project-ы, которые ещё есть на этой Machine:
`const picked = all ? [] : (duty.projects as readonly string[]).filter((id) => known.has(id))` (`:243`). Клик по Project-у
шлёт новый список, а пустой список — `'all'` (`toggle`, `:244`–`:246`).

Выживший mutant S25-M3: `.filter((id) => known.has(id))` удалено. Когда выбранный Project удалён с Machine, его id
остаётся в каждом новом списке; main отказывает («Not a Project of this Machine», проверка Project-ов обязанности), и
человек не может изменить Project-ы обязанности — снять последний и вернуться к All Projects тоже нельзя.

## Что делаем

Добавить test в `test/unit/settings-assistant.test.tsx`, блок «Settings → Assistant: Duties» (`:206`), рядом с test-ом
«the Projects of a duty: picked ones of this Machine, All Projects back…» (`:222`, его форма — образец). Helper-ы: `panel`
(`:33`), `mount` (`:106`), `tab` (`:115`). В `panel` по умолчанию Project-ы `p-shop` («shop») и `p-api` («api»).

1. `mount(appSettings(), panel({ duties: [<обязанность waits-for-user как в panel(), но projects: ['p-shop', 'p-gone']>, …] }))`,
   вкладка «Duties», группа «Waits for you: Projects».
2. Клик «shop» → `assistant.configureDuty` получил `{ dutyId: 'waits-for-user', projects: 'all' }` (снят последний
   выбранный Project этой Machine).
3. Клик «api» (экран не перерисован новым ответом main, выбор тот же) → `{ dutyId: 'waits-for-user', projects: ['p-shop', 'p-api'] }`.

С mutant-ом на шаге 2 уходит `['p-gone']`, на шаге 3 — `['p-shop', 'p-gone', 'p-api']`.

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Новый test в `test/unit/settings-assistant.test.tsx`: с mutant-ом «удалено `.filter((id) => known.has(id))`»
      (`src/renderer/settings/AssistantSection.tsx:243`) красный, без mutant-а — зелёный. Исполнитель ставит mutant в
      своём worktree, запускает test (`node scripts/vitest-electron.mjs test/unit/settings-assistant.test.tsx`), снимает
      mutant (`git checkout -- src/renderer/settings/AssistantSection.tsx`) и записывает оба exit code как evidence.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/settings-assistant.test.tsx` exit 1 with mutant S25-M3 (filter removed), exit 0 without it · mac - · ada29bc5324d609aa5d1db7c20171660bc5710f8
- [ ] Test нажимает кнопки по ролям и подписям; ни один существующий test не изменён; остальные test-ы файла и
      `test/unit/settings-claude-memory.test.tsx` зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/settings-assistant.test.tsx test/unit/settings-claude-memory.test.tsx` exit 0 (38 passed) · mac - · ada29bc5324d609aa5d1db7c20171660bc5710f8
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: test-run pass · `pnpm lint` exit 0, `pnpm typecheck` exit 0 · mac - · ada29bc5324d609aa5d1db7c20171660bc5710f8

## Тесты

- `test/unit/settings-assistant.test.tsx` — критерии 1 и 2 (extend: блок «Settings → Assistant: Duties», `:206`; образец `:222`)
- `test/unit/settings-claude-memory.test.tsx` — критерий 2 (без изменений)

## Где в коде

- `src/renderer/settings/AssistantSection.tsx` — `DutyProjects` (`:238`, `picked` `:243`, `toggle` `:244`–`:246`).
- `test/unit/settings-assistant.test.tsx` — `panel` (`:33`, обязанность `waits-for-user` с `projects` на `:42`, Project-ы `:54`–`:57`), `mount` (`:106`), `tab` (`:115`), блок `:206`, образец `:222`.

## Итог

- Новый test в `test/unit/settings-assistant.test.tsx` (`:244`), сразу после образца: обязанность `waits-for-user` с
  Project-ами `['p-shop', 'p-gone']`, где `p-gone` на этой Machine нет. Клик «shop» шлёт `projects: 'all'`, затем клик
  «api» (экран не перерисован) — `['p-shop', 'p-api']`.
- Код верен и сейчас: правки в `src/renderer/settings/AssistantSection.tsx` нет. Существующие test-ы не тронуты.
- Mutant S25-M3 (`.filter((id) => known.has(id))` удалено, `AssistantSection.tsx:243`) — exit 1, красный только новый
  test; без mutant-а — exit 0.
- Второй mutant: условие фильтра `known.has(id) || id !== ''` (пропускает любой id) — exit 1, красный только новый test.
- `node scripts/vitest-electron.mjs test/unit/settings-assistant.test.tsx test/unit/settings-claude-memory.test.tsx` —
  exit 0 (38 passed); `pnpm typecheck` — exit 0; `pnpm lint` — exit 0. Gate не запускался (по брифу).
