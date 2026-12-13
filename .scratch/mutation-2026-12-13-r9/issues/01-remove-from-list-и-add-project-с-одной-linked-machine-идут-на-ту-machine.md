# 01 — «Remove from list» и «Add project» с одной Linked machine идут на ту Machine

Type: task
Status: done 2026-12-13T08:42Z
PR: #3010
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — MED», находки M5 и M7

Кто: агент. Глубина review — `low`.

## Что происходит

На коммите `a0102fac3` раздел Projects боковой панели (`src/renderer/shell/sidebar/ProjectsSection.tsx`) делает две
вещи, которые никакой test не держит.

1. «Remove from list» в меню строки Project-а (`remove`, `:597`) шлёт `projects.remove` на Machine этой строки:
   `invokeOn(machine, 'projects.remove', { id: project.id })` (`:599`). Для строки Linked machine (другая Machine,
   связанная с этой через Link) запрос уходит туда через `linked.invoke`.

   Выживший mutant M5: `invokeOn(machine, …)` → `invokeOn(null, …)`. Test-ы остаются зелёными: test строк Linked
   machine с доступом «Read only» (`test/unit/use-projects.test.tsx:284`) кликает «Remove from list» только на
   неактивной строке Mini и проверяет, что ничего не ушло; у строки Zeta (Full access) он смотрит только, что пункт
   активен (`:311`). С mutant-ом Project на Linked machine остаётся, а свой Project этой Machine с тем же путём
   удаляется из списка: id Project-а — hash пути (`src/main/projects/store.ts:90`), у одной папки на двух Machine id
   один.

2. «Add project» (`addProject`, `:564`) при Linked machines сначала спрашивает Machine:
   `if (groups !== null && (link?.linked.length ?? 0) > 0) return setPicking({ kind: 'machine' })` (`:569`).

   Выживший mutant M7: `> 0` → `> 1`. Все test-ы берут 0 или 3 Linked machine. С mutant-ом при ровно одной Linked
   machine шаг выбора Machine пропускается и сразу открывается picker этой Machine: добавить Project на Linked machine
   нельзя.

## Что делаем

Добавить test-ы в `test/unit/use-projects.test.tsx`, блок «the Projects of Linked machines» (`:205`; `loadModules`,
`:209`; `machinesBridge`, `:128`, отвечает на `linked.invoke` и на свой `projects.remove`). Действия — через то, что
видит человек: роли и текст Testing Library.

1. M5: две Linked machine, Zeta с Full access (как в `:284`). Контекстное меню строки Zeta →
   `getByRole('menuitem', { name: 'Remove from list' })` → клик. В `calls` есть
   `['linked.invoke', { machine: Z, channel: 'projects.remove', input: { id: <id строки> } }]`, и нет ни одного вызова
   `projects.remove` на этой Machine.
2. M7: `linkState` с одной Linked machine (`{ id: M, name: 'Mini' }`), `sharing: 'yes'`. Клик по
   `getByRole('button', { name: 'Add project' })` → `findByTestId('add-project-machine')` находит шаг Machine, и в нём
   два варианта: эта Machine и Mini.

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Test M5 в `test/unit/use-projects.test.tsx`: с mutant-ом «`invokeOn(machine, 'projects.remove'` →
      `invokeOn(null, 'projects.remove'`» (`src/renderer/shell/sidebar/ProjectsSection.tsx:599`) красный, без mutant-а —
      зелёный. Исполнитель ставит mutant в своём worktree, запускает test
      (`node scripts/vitest-electron.mjs test/unit/use-projects.test.tsx`), снимает mutant
      (`git checkout -- src/renderer/shell/sidebar/ProjectsSection.tsx`) и записывает оба exit code как evidence.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/use-projects.test.tsx` with mutant M5 (invokeOn(null, projects.remove)) exit 1, without it exit 0 · mac - · 78b77b45c41271ab508ae01dc184dda2949f869d
  - evidence: review pass · PR #3010 · - - · 0418053a306ed197b73d9532e3ca66a5401e3b1d
- [ ] Test M7 там же: с mutant-ом «`(link?.linked.length ?? 0) > 0` → `> 1`» (`ProjectsSection.tsx:569`) красный, без
      mutant-а — зелёный; оба exit code записаны так же.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/use-projects.test.tsx` with mutant M7 (linked.length > 1) exit 1, without it exit 0 · mac - · 78b77b45c41271ab508ae01dc184dda2949f869d
  - evidence: review pass · PR #3010 · - - · 0418053a306ed197b73d9532e3ca66a5401e3b1d
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/use-projects.test.tsx` exit 0 (27 passed; the diff only adds two tests) · mac - · 78b77b45c41271ab508ae01dc184dda2949f869d
  - evidence: review pass · PR #3010 · - - · 0418053a306ed197b73d9532e3ca66a5401e3b1d
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/49082880155/job/150984653161 · ci - · 0418053a306ed197b73d9532e3ca66a5401e3b1d

## Тесты

- `test/unit/use-projects.test.tsx` — критерии 1 и 2 (extend: блок «the Projects of Linked machines», `:205`; `machinesBridge`, `:128`; test «Read only», `:284`)

## Где в коде

- `src/renderer/shell/sidebar/ProjectsSection.tsx` — `addProject` (`:564`, шаг Machine на `:569`), `remove` (`:597`, вызов на `:599`).
- `src/main/projects/store.ts` — `projectId` (`:90`): id — hash пути.
- `test/unit/use-projects.test.tsx` — `machinesBridge` (`:128`), `loadModules` (`:209`), test «Read only» (`:284`).

## Итог

- Два новых test-а в `test/unit/use-projects.test.tsx`, блок «the Projects of Linked machines», сразу после test-а
  «Read only»: `:325` — «Remove from list» на строке Zeta (Full access) уходит `linked.invoke` с
  `{ machine: Z, channel: 'projects.remove', input: { id: 'z-one-00000001' } }`, своего `projects.remove` нет;
  `:346` — с одной Linked machine «Add project» открывает шаг Machine с двумя активными вариантами: эта Machine и Mini.
- Код верен и сейчас: правки в `src/renderer/shell/sidebar/ProjectsSection.tsx` нет. Существующие test-ы не тронуты;
  файл — 27 passed.
- Mutant M5 (`invokeOn(machine, 'projects.remove'` → `invokeOn(null, …)`, `ProjectsSection.tsx:599`) — exit 1, красный
  только test `:325`. Mutant M7 (`> 0` → `> 1`, `ProjectsSection.tsx:569`) — exit 1, красный только test `:346`. Без
  mutant-ов — exit 0. `pnpm typecheck`, `pnpm lint` — exit 0.
