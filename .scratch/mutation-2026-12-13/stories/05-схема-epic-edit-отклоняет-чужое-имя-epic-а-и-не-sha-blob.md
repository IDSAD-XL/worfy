# Code story — mutation-2026-12-13 05: Схема `epic.edit` отклоняет чужое имя Epic-а и blob, который не SHA

Kind: pr · Epic: mutation-2026-12-13 · Ticket: 05 · PR: - · Language: ru

## 1. Что было не так

Код верен, но два его правила ничем не охранялись. Прогон mutation testing 2026-12-13 снял `.regex(EPIC_NAME)` с
поля `epic` схемы `epic.edit` (mutant M1) и ослабил `OBJECT_ID` до `/^.+$/u` (mutant M2), и все test-ы остались
зелёными. С M1 Epic `'../..'` делает «папкой Epic-а» папку выше Tickets root, и `readOnlyReason` открывает для правки
код продукта. С M2 blob из запроса уходит в `git cat-file blob <blob>`: `HEAD:src/x` читает любой файл репозитория,
`--batch` становится флагом git.

- Требование: [Что происходит](../issues/05-схема-epic-edit-отклоняет-чужое-имя-epic-а-и-не-sha-blob.md#что-происходит)

## 2. Test: blob, который не SHA, не доходит до git

Code: `test/contract/epic-edit.test.ts:248-260` · key lines: 253, 256, 257

```ts
  it('refuses by the schema a version that is not an object id: git never sees it, nothing is kept', async () => {
    // A blob other than main's goes to `git cat-file blob <blob>`: a flag or a `<rev>:<path>` there would read any file
    // of the repository, or change what git does.
    const { runGit } = await import('../../src/main/workflow/main-ref')
    const ran: string[][] = []
    Object.assign(deps, { git: (cwd: string, args: string[]) => (ran.push(args), runGit(cwd, args)) })
    for (const blob of ['--batch', 'HEAD:src/app.ts']) {
      const refused = await edit('demo-shop', spec(), { kind: 'main', blob }, '## Проблема', '## Проблема\n\nЧужое.\n\n')
      expect(refused, blob).toMatchObject({ ok: false, error: expect.stringMatching(/^epic\.edit: invalid input\n[^]*version/u) as string })
      expect(ran.filter((args) => args.includes(blob)), blob).toStrictEqual([])
    }
    expect(existsSync(editsFile())).toBe(false)
  })
```

- Что делает: в Full mode, где у Project-а есть main, правит spec с `version: { kind: 'main', blob }` для `--batch` и
  `HEAD:src/app.ts`. Требует отказ схемы по полю `version` и проверяет, что git-runner, подставленный в `deps.git`, ни
  разу не получил этот blob аргументом.
- Почему здесь: Ticket называет `test/contract/epic-edit.test.ts`. Test стоит в разделе «Full mode», а не в «the edit
  channels»: только здесь есть git-репозиторий с main, и только здесь blob, отличный от blob-а main, дошёл бы до
  `git cat-file blob`.
- Без него: ослабленный `OBJECT_ID` никто не замечает, и запрос из renderer-а читает через `git cat-file` любой файл
  репозитория или передаёт git флаг.
- Требование: [Готово, когда, п. 1](../issues/05-схема-epic-edit-отклоняет-чужое-имя-epic-а-и-не-sha-blob.md#готово-когда)
- Риски и пробелы test-ов: `epic.undo` здесь не вызывается: в Full mode Undo не передаёт blob в git. Поле `base` в
  `pendingEditSchema` проверяет тот же `OBJECT_ID`, но это ответ, а не запрос, и test его не трогает.

## 3. Test: имя Epic-а не выводит за Tickets root

Code: `test/contract/epic-edit.test.ts:368-385` · key lines: 376, 378, 379, 380, 382

```ts
  it('refuses by the schema an Epic name that leaves the Tickets root: a file of code above it is not touched', async () => {
    // The Epic folder is `<Tickets root>/<epic>`, and every file in it can be edited: `../..` would make it the folder
    // above the Workflow folder, product code included.
    const { diskVersion } = await import('../../src/main/ipc/epic')
    const path = join(workflow, 'product', 'sync', 'run.sh')
    write(path, '## Steps\necho ok\n')
    const version = diskVersion(readFileSync(path), lstatSync(path).mtimeMs)
    const before = snapshot(workflow)
    expect(await edit('demo-sync', path, version, '## Steps', '## Steps\necho mine\n')).toMatchObject({ ok: false, error: expect.stringMatching(/product code/u) as string })
    for (const epic of ['../..', '..']) {
      const refused = await edit(epic, path, version, '## Steps', '## Steps\necho mine\n')
      expect(refused, epic).toMatchObject({ ok: false, error: expect.stringMatching(/^epic\.edit: invalid input\n[^]*epic/u) as string })
      expect(await undo(epic, path, version), epic).toMatchObject({ ok: false, error: expect.stringMatching(/^epic\.undo: invalid input\n[^]*epic/u) as string })
    }
    expect(readFileSync(path, 'utf8')).toBe('## Steps\necho ok\n')
    expect(snapshot(workflow)).toStrictEqual(before)
    expect(existsSync(editsFile())).toBe(false)
  })
```

- Что делает: кладёт файл кода с заголовком `## Steps` в Workflow folder вне папки Epic-а и берёт его настоящую
  версию на диске. С Epic `demo-sync` правка отклонена как product code. С `'../..'` и `'..'` `epic.edit` и `epic.undo`
  отклонены схемой по полю `epic`; файл, Workflow folder и data folder не изменены.
- Почему здесь: Ticket называет этот файл. Test стоит в разделе «Silent mode»: там правка — это запись файла на диск,
  поэтому с mutant-ом она действительно переписала бы файл кода. Первая проверка с `demo-sync` показывает, что этот
  файл под защитой и отличается только имя Epic-а.
- Без него: снятый `.regex(EPIC_NAME)` никто не замечает, и правка через обзор Epic-а пишет в код продукта в обход
  Ticket-а и gate.
- Требование: [Готово, когда, п. 1](../issues/05-схема-epic-edit-отклоняет-чужое-имя-epic-а-и-не-sha-blob.md#готово-когда)
- Риски и пробелы test-ов: Full mode с чужим Epic-ом не проверяется; там правка ложится в data folder, а схема у обоих
  режимов одна. Имена с `\` (Windows) test не берёт: их отклоняет тот же `EPIC_NAME`.

## 4. Что сознательно не меняли

Код продукта: `src/shared/ipc/epic-edit.ts`, `src/main/ipc/epic-edit.ts` и `src/main/ipc/epic.ts` уже отклоняют оба
случая, test-ы это только закрепляют. Существующие test-ы файла не тронуты.

## 5. Как проверено

- Без mutant-ов `node scripts/vitest-electron.mjs test/contract/epic-edit.test.ts` — exit 0, 19 из 19.
- С M1 (`.regex(EPIC_NAME)` снят) — exit 1: правка с Epic `'../..'` ответила `ok: true` и переписала файл кода.
- С M2 (`OBJECT_ID = /^.+$/u`) — exit 1: `--batch` дошёл до `git cat-file blob`, ответ «the version --batch is no blob
  of the repository».
- `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.

## Проверить себя

1. Почему test на blob стоит в разделе Full mode, а не Silent mode?
   Ответ: только в Full mode blob, отличный от blob-а main, уходит в `git cat-file blob`; в Silent mode версия
   `kind: 'main'` отклоняется как «changed on disk», и проверка «git не запускался» ничего бы не доказала.
   Строки: `test/contract/epic-edit.test.ts:253-257`
2. Зачем test на имя Epic-а сначала правит файл с Epic `demo-sync`?
   Ответ: так видно, что файл — код под защитой, и что отказ для `'../..'` и `'..'` даёт именно схема, а не правило
   product code.
   Строки: `test/contract/epic-edit.test.ts:376-379`

## 6. Что нашёл review и что осталось

> VERIFIED
>
> Ticket mutation-2026-12-13 05 (the epic.edit schema refuses a foreign Epic name and a non-SHA blob). Test-only: no file under src/ changed, no existing test changed (only new `it` blocks, imports and mocks). The new test asserts behaviour, mocks nothing under test, adds no sleep or timing bound, builds paths with `join`. The «Итог» line numbers match the tests; every evidence SHA is an ancestor of the branch.
>
> Mutants (`node scripts/vitest-electron.mjs <the PR's test file>`, each undone with git checkout): M1 without `.regex(EPIC_NAME)` → exit 1; M2 `/^.+$/u` → exit 1; clean → exit 0 (19/19). `deps.git` is read at call time (`src/main/ipc/epic-edit.ts:279`), so «git did not get the blob» checks something.
>
> Low finding (does not block): `src/shared/ipc/epic-edit.ts:17` — the reviewer's mutant removing the `^` anchor of `OBJECT_ID` survives (`<anything><40 hex>` passes); a third blob such as `'HEAD:' + 'a'.repeat(40)` would kill it.
> pnpm install --frozen-lockfile exit 0.
>
> Review depth: medium — ticket mutation-2026-12-13 05 (one reviewer for six test-only PRs)
> Review tokens: 100449 for the six PRs together
>
> Rebased onto main after the epic docs PR merged: `git range-diff` shows both commits identical (`=`); reviewed head 9eefd4125, now 87a1e7e0b.

Code: `src/main/ipc/epic-edit.ts:279-279` · key lines: 279

```ts
        return hasRef(reading) ? editFull(reading, dataDir, target, deps.git) : editSilent(reading, dataDir, target)
```

Code: `src/shared/ipc/epic-edit.ts:17-17` · key lines: 17

```ts
const OBJECT_ID = /^[0-9a-f]{40,64}$/u
```
