# Code story — mutation-2026-12-13 06: Silent mode: репозиторий внутри Workflow folder остаётся только для чтения

Kind: pr · Epic: mutation-2026-12-13 · Ticket: 06 · PR: - · Language: ru

## 1. Что было не так

Код верен, но его правило ничем не охранялось. Прогон mutation testing снял проверку репозиториев в
`readOnlyReason`, и все test-ы остались зелёными: в test-ах Silent mode репозиторий лежит вне Workflow folder, и его
файлы отсекает граница чтения раньше. Когда репозиторий лежит внутри Workflow folder, его `README.md` попадает в
границу чтения и подходит под правило документов: с таким mutant-ом worfy дал бы править README репозитория
Project-а вопреки ADR-0005.

- Требование: [Что происходит](../issues/06-silent-mode-репозиторий-внутри-workflow-folder-только-для-чтения.md#что-происходит)

## 2. Правило, которое охраняет test

Code: `src/main/ipc/epic.ts:403-411` · key lines: 406, 407, 409

```ts
export function readOnlyReason(reading: Reading, epic: string, path: string): string | null {
  const { layout } = reading
  if (layout.mode === 'silent') {
    const repositories = [...layout.repos.map((repo) => repo.path), ...(liesIn(layout.root, layout.workflowFolder, paths) ? [] : [layout.root])]
    if (repositories.some((repo) => liesIn(repo, path, paths))) return 'a file of a repository of the Project: worfy writes nothing there'
  } else if (reading.ref === null) return 'the main branch does not resolve: an unsaved edit is kept with the commit of main it is made on'
  if (liesIn(paths.join(layout.ticketsRoot, epic), path, paths) || DOCUMENT.test(path)) return null
  return 'a file of product code: code changes through a Ticket, with its tests and the gate'
}
```

- Что делает: в Silent mode собирает список репозиториев — пути `layout.repos` и корень Project-а, если Workflow
  folder не лежит в нём, — и отказывает в правке любого файла внутри них. Только после этого файл Epic-а или
  документ (`.md`, `.txt`) разрешается.
- Почему здесь: Ticket называет `src/main/ipc/epic.ts` (`readOnlyReason`, строки 406 и 407); причина правила —
  ADR-0005, worfy ничего не пишет в репозитории Project-а. В этом PR код не менялся.
- Без него: README репозитория внутри Workflow folder проходит строку 409 как документ, и обзор Epic-а пишет в
  репозиторий.
- Требование: [Что делаем](../issues/06-silent-mode-репозиторий-внутри-workflow-folder-только-для-чтения.md#что-делаем)
- Риски и пробелы test-ов: Full mode эта ветка не касается; там правка ложится в data folder.

## 3. Test: README репозиториев внутри Workflow folder только для чтения

Code: `test/contract/epic-edit.test.ts:396-425` · key lines: 403, 410, 414, 417, 419, 423

```ts
  it('a repository of the Project inside the Workflow folder stays read-only: its README is shown read-only and its edit is refused, the files untouched', async () => {
    // The read boundary takes in the repositories here, and their README passes as a document: only the check of the
    // repositories keeps worfy from writing into them (ADR-0005). The Project root and a repository of `repos` each
    // hold a README the other does not cover.
    const { diskVersion } = await import('../../src/main/ipc/epic')
    const app = join(workflow, 'app')
    const lib = join(workflow, 'lib')
    layout = { ...layout, root: app, repos: [{ name: 'lib', path: lib }] as unknown as ProjectLayout['repos'] }
    write(join(app, 'README.md'), '# App\n\nThe app.\n')
    write(join(lib, 'README.md'), '# Lib\n\nThe library.\n')
    const notes = join(workflow, 'product', 'sync', 'notes.md')
    write(notes, '# Notes\n\nKept.\n')
    model = modelOf('silent', app, 'demo-sync: sync between the app and the library')
    // A document of the Workflow folder outside the repositories can be edited: the refusals below are the repositories'.
    expect((await material('demo-sync', notes)).readOnly).toBeNull()
    const before = snapshot(workflow)
    for (const readme of [join(app, 'README.md'), join(lib, 'README.md')]) {
      const file = await material('demo-sync', readme)
      expect(file.readOnly, readme).toMatch(/repository of the Project/u)
      expect(file.version, readme).toBeNull()
      // The version of the file as it is on disk: the refusal is not the one of a file changed after the read.
      const version = diskVersion(readFileSync(readme), lstatSync(readme).mtimeMs)
      const refused = await edit('demo-sync', readme, version, file.text.split('\n')[0]!, '# Mine\n')
      expect(refused, readme).toMatchObject({ ok: false, error: expect.stringMatching(/repository of the Project/u) as string })
    }
    expect(readFileSync(join(app, 'README.md'), 'utf8')).toBe('# App\n\nThe app.\n')
    expect(readFileSync(join(lib, 'README.md'), 'utf8')).toBe('# Lib\n\nThe library.\n')
    expect(snapshot(workflow)).toStrictEqual(before)
    expect(existsSync(editsFile())).toBe(false)
  })
```

- Что делает: кладёт корень Project-а (`app`) и репозиторий из `layout.repos` (`lib`) внутрь Workflow folder, в
  каждом `README.md`. Сначала показывает, что документ Workflow folder вне репозиториев открыт для правки. Затем для
  каждого README требует `readOnly` с причиной про репозиторий и без версии в `epic.material`, и отказ `epic.edit` с
  той же причиной при настоящей версии файла на диске. В конце README, Workflow folder и data folder не изменены.
- Почему здесь: Ticket называет раздел «Silent mode» файла `test/contract/epic-edit.test.ts`. Корень и `lib` —
  разные папки, чтобы каждый README закрывала только одна часть списка строки 406: так красным становится и mutant
  без `layout.repos`, и mutant без корня. Настоящая версия файла на диске нужна, чтобы отказ не был отказом
  «changed on disk».
- Без него: снятая проверка строки 407 (или половина списка строки 406) остаётся незамеченной, и Silent mode пишет
  в репозиторий Project-а.
- Требование: [Готово, когда, п. 1 и 2](../issues/06-silent-mode-репозиторий-внутри-workflow-folder-только-для-чтения.md#готово-когда)
- Риски и пробелы test-ов: `epic.undo` для README не вызывается: Undo идёт через ту же функцию `editable` в
  `src/main/ipc/epic-edit.ts`, но отдельно это не проверено. Случай, когда Workflow folder лежит внутри корня
  Project-а и корень исключается из списка, этим test-ом не проверяется.

## 4. Что сознательно не меняли

Код продукта: `readOnlyReason` уже отказывает, test это только закрепляет. Существующие test-ы файла не тронуты.

## 5. Как проверено

- Без mutant-ов `node scripts/vitest-electron.mjs test/contract/epic-edit.test.ts` — exit 0, 20 из 20.
- Проверка строки 407 снята (`if (false && …)`) — exit 1.
- Из списка строки 406 убраны пути `layout.repos` — exit 1; существующие test-ы этот mutant не ловили.
- Из списка строки 406 убран корень Project-а — exit 1.
- `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.

## Проверить себя

1. Зачем в test-е корень Project-а и репозиторий из `layout.repos` — разные папки?
   Ответ: тогда каждый README закрывает только одна половина списка репозиториев, и test краснеет и без путей
   `layout.repos`, и без корня; будь они одной папкой, как в старых test-ах, одна половина прикрывала бы другую.
   Строки: `test/contract/epic-edit.test.ts:401-405`
2. Почему `epic.edit` получает настоящую версию README на диске, а не нулевую?
   Ответ: с чужой версией правку отклонила бы проверка «changed on disk» и с mutant-ом; с настоящей версией
   отказать может только правило репозиториев, и без него правка дошла бы до записи файла.
   Строки: `test/contract/epic-edit.test.ts:416-419`
