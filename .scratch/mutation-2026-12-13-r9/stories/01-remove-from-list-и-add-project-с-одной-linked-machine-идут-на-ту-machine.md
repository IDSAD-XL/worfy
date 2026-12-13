# Code story — mutation-2026-12-13-r9 01: «Remove from list» и «Add project» с одной Linked machine идут на ту Machine

Kind: pr · Epic: mutation-2026-12-13-r9 · Ticket: 01 · PR: - · Language: ru

## 1. Что было не так

Прогон mutation testing нашёл двух выживших mutant-ов в разделе Projects боковой панели
(`src/renderer/shell/sidebar/ProjectsSection.tsx`). M5: `remove` шлёт `projects.remove` на эту Machine, а не на Machine
строки (`invokeOn(machine, …)` → `invokeOn(null, …)`). M7: шаг выбора Machine в «Add project» открывается только при
двух и больше Linked machine (`> 0` → `> 1`). Test-ы оставались зелёными: test «Read only» кликает «Remove from list»
только на неактивной строке, а test-ы, которые кликают «Add project», берут не одну Linked machine (в этом файле —
две). Ticket — только test-ы; код верен,
правки кода нет.

- Требование: [Что происходит](../issues/01-remove-from-list-и-add-project-с-одной-linked-machine-идут-на-ту-machine.md#что-происходит)

## 2. «Remove from list» на строке Linked machine уходит на неё

Code: `test/unit/use-projects.test.tsx:339-343` · key lines: 342, 343

```tsx
    fireEvent.contextMenu(row)
    fireEvent.click(screen.getByRole('menuitem', { name: 'Remove from list' }))
    // The id is a hash of the path: the same folder on this Machine has the same id, so a removal sent here would drop this Machine's own Project.
    await waitFor(() => expect(calls).toContainEqual(['linked.invoke', { machine: Z, channel: 'projects.remove', input: { id } }]))
    expect(calls.filter(([channel]) => channel === 'projects.remove')).toEqual([])
```

- Что делает: открывает контекстное меню первой строки Zeta (Linked machine с Full access), кликает «Remove from list»
  по роли `menuitem` и ждёт вызов `linked.invoke` к Zeta с каналом `projects.remove` и id строки; своего
  `projects.remove` на этой Machine быть не должно.
- Почему здесь: Ticket называет этот файл и блок «the Projects of Linked machines»; `machinesBridge` уже отвечает и на
  `linked.invoke`, и на свой `projects.remove`, поэтому видно, куда ушёл запрос.
- Без него: с M5 запрос уходит на эту Machine; Project на Zeta остаётся, а свой Project этой Machine с тем же путём
  пропадает из списка (id — hash пути, `src/main/projects/store.ts:90`), и ни один test этого не видит.
- Требование: [Что делаем, п. 1](../issues/01-remove-from-list-и-add-project-с-одной-linked-machine-идут-на-ту-machine.md#что-делаем)
- Риски и пробелы test-ов: ответ Zeta на `projects.remove` (новый список) и его показ в группе Zeta не проверены;
  отказ Zeta тоже.

## 3. С одной Linked machine «Add project» спрашивает Machine

Code: `test/unit/use-projects.test.tsx:352-356` · key lines: 353, 355

```tsx
    fireEvent.click(screen.getByRole('button', { name: 'Add project' }))
    const step = await screen.findByTestId('add-project-machine')
    const options = within(step).getAllByTestId('add-project-machine-option')
    expect(options.map((option) => option.getAttribute('data-machine-id'))).toEqual([null, M])
    expect(options.map((option) => (option as HTMLButtonElement).disabled)).toEqual([false, false])
```

- Что делает: при ровно одной Linked machine (Mini, `sharing: 'yes'`) кликает кнопку «Add project» и ждёт шаг выбора
  Machine с двумя активными вариантами: эта Machine (без `data-machine-id`) и Mini.
- Почему здесь: Ticket, п. 2; граница «одна Linked machine» — та, которую сдвигает M7.
- Без него: с M7 «Add project» сразу открывает picker этой Machine, и добавить Project на единственную Linked machine
  нельзя.
- Требование: [Что делаем, п. 2](../issues/01-remove-from-list-и-add-project-с-одной-linked-machine-идут-на-ту-machine.md#что-делаем)
- Риски и пробелы test-ов: что дальше делает выбор Mini (просмотр её папок) — не проверено здесь, это держат другие
  test-ы шага Machine.

## 4. Как проверено

`node scripts/vitest-electron.mjs test/unit/use-projects.test.tsx`: с mutant-ом M5 — exit 1, красный только test
«Remove from list»; с mutant-ом M7 — exit 1, красный только test «Add project»; без mutant-ов — exit 0, 27 из 27.
`pnpm typecheck`, `pnpm lint` — exit 0.

## Проверить себя

1. Почему M5 не просто «ничего не удаляет», а опасен для этой Machine?
   Ответ: id Project-а — hash пути, у одной папки на двух Machine id один; запрос с id строки Zeta, отправленный на эту
   Machine, удаляет её собственный Project с тем же путём. Поэтому test требует, чтобы своего `projects.remove` не было.
   Строки: `test/unit/use-projects.test.tsx:341-343`
2. Почему для M7 нужна именно одна Linked machine, а не две, как в test-е «Read only»?
   Ответ: mutant сдвигает границу с `> 0` на `> 1`; при двух Linked machine оба условия истинны, и разницу видно
   только при ровно одной.
   Строки: `test/unit/use-projects.test.tsx:352-355`

## 5. Что нашёл review и что осталось

> VERIFIED: mutation-2026-12-13-r9/01 — the new test kills the ticket's mutant
>
> Review depth: low (batch review, lens correctness). Projects section: Remove from list on a row of a Linked machine goes to that machine and never to this one (use-projects.test.tsx:325, both sides asserted); Add project with exactly one Linked machine asks for the Machine with two enabled choices (:346). M5 (ProjectsSection.tsx:599 invokeOn(null)) and M7 (:569 > 1) are each red on their own test; a third mutant that sends the remove to both machines is red on :343. Tests drive the menu item and button a person sees; no existing test changed.
>
> Checked: the ticket's mutant applied to the source makes the new test red (exit 1); without it the file is green twice in a row (exit 0); the diff under test/ only adds; no sleeps or timing bounds; paths via join; «Итог» line numbers and counts match.
