# Code story — mutation-2026-12-13-r5 02: Перенос файлов отказывает, пока Session работает в Workflow folder

Kind: pr · Epic: mutation-2026-12-13-r5 · Ticket: 02 · PR: - · Language: ru

## 1. Что было не так

`profileEditMove` переносит файлы workflow между корнем Project-а (Full mode) и Workflow folder (Silent mode) и
отказывает, пока Session Project-а работает в одной из этих папок. Прогон mutation testing убрал из списка папок
текущую Workflow folder, и все test-ы остались зелёными: test занятой Session кладёт её cwd только внутрь корня
репозитория. С таким кодом перенос Silent → Full проходит, пока Session работает в Workflow folder вне корня.

- Требование: [Что происходит](../issues/02-перенос-файлов-отказывает-пока-session-работает-в-workflow-folder.md#что-происходит)

## 2. Код, который test держит

Code: `src/main/ipc/profile-edit.ts:336-340` · key lines: 336, 337

```ts
      const current = readFields(fixedRun).fields['workflow.folder']
      const folders = [checked, ...(typeof current === 'string' ? [current] : []), ...(folder === null ? [] : [folder])]
      const working = (await sessions()).filter((session) => AT_WORK.includes(session.state) && folders.some((one) => within(session.cwd, one)))
      if (working.length > 0) {
        return { status: 'refused', reason: `a Session of the Project is at work (${working.length === 1 ? 'one Session' : `${working.length} Sessions`}): let it finish or close it, then move the files` }
```

- Что делает: читает из Profile-а текущую Workflow folder и добавляет её в список папок, где ищется занятая Session;
  найдена — перенос отказывает до запуска `profile-set --move`.
- Почему здесь: Ticket называет `profileEditMove` и строки `:336`–`:338`; код не менялся.
- Без него: перенос в Full уносит файлы из Workflow folder, пока Session в ней работает.
- Требование: [Что происходит](../issues/02-перенос-файлов-отказывает-пока-session-работает-в-workflow-folder.md#что-происходит)
- Риски и пробелы test-ов: новая папка из аргумента `folder` (перенос в Silent mode в свою папку) по-прежнему без
  test-а с занятой Session в ней: все вызовы `move` в файле передают `folder: null`.

## 3. Test: занятая Session в Workflow folder вне корня

Code: `test/contract/profile-move.test.ts:253-270` · key lines: 258, 260, 262, 264, 268

```ts
  it('a Session at work in the current Workflow folder, outside the root, refuses the move back to Full', async () => {
    const module = handlers()
    expect(await move(module, 'silent')).toMatchObject({ status: 'moved', mode: 'silent' })
    const before = profileText()
    const movesBefore = moves.length
    sessions = [{ cwd: join(workflow, 'x'), state: 'busy' }]
    const refused = (await move(module, 'full')) as { status: string; reason: string }
    expect(refused.status).toBe('refused')
    expect(refused.reason).toContain('a Session of the Project is at work')
    expect(moves.length).toBe(movesBefore)
    expect(profileText()).toBe(before)
    expect(has(workflow)).toEqual([true, true, true, true])
    expect(has(repo)).toEqual([false, false, false, false])

    sessions = []
    expect(await move(module, 'full')).toMatchObject({ status: 'moved', mode: 'full' })
    expect(has(repo)).toEqual([true, true, true, true])
  })
```

- Что делает: переносит Project в Silent mode настоящим `profile-set --move`, кладёт занятую Session в Workflow folder
  (`workflow` лежит в Harness home, вне корня `repo`) и ждёт отказа переноса в Full: второго вызова `--move` нет,
  Profile тот же, файлы в Workflow folder. Без Session перенос в Full проходит.
- Почему здесь: Ticket просит test в блоке `profileEdit.move over the real bin/profile-set --move`, рядом с test-ом
  занятой Session.
- Без него: mutant «текущая Workflow folder убрана из списка папок» выживает, как в прогоне.
- Требование: [Готово, когда](../issues/02-перенос-файлов-отказывает-пока-session-работает-в-workflow-folder.md#готово-когда)
- Риски и пробелы test-ов: вторая половина (перенос без Session проходит) держит, что отказ дала именно Session, а не
  состояние после первого переноса.

## 4. Как проверено

- `node scripts/vitest-electron.mjs test/contract/profile-move.test.ts` без mutant-ов — exit 0, 8 из 8.
- Mutant «текущая Workflow folder убрана из списка» (`profile-edit.ts:337`) — exit 1, упал новый test.
- Mutant «прочитано поле `mode` вместо `workflow.folder`» (`profile-edit.ts:336`) — exit 1, упал новый test.
- Прогон после снятия mutant-ов — exit 1 на test-е наблюдения за файлами (`:329`, timeout ожидания Ticket-а); новый
  test в нём зелёный.
- `profile-edit.test.ts`, `claude-mcp-allow.test.ts`, `edit-profile.test.tsx` — exit 0; `pnpm typecheck` — exit 0;
  `pnpm lint` — exit 0.

## Проверить себя

1. Почему test сначала переносит Project в Silent mode, а не кладёт Session в Workflow folder сразу?
   Ответ: в Full mode у Profile-а `workflow.folder` пуст, и текущей Workflow folder в списке нет; она появляется только
   после переноса в Silent mode, и только тогда Session в ней должна дать отказ.
   Строки: `test/contract/profile-move.test.ts:255`, `src/main/ipc/profile-edit.ts:336-337`
2. Зачем во второй половине test-а перенос без Session?
   Ответ: он показывает, что отказ первой половины дала занятая Session, а не что-то ещё в состоянии после переноса в
   Silent mode.
   Строки: `test/contract/profile-move.test.ts:267-269`
