# Code story — mutation-2026-12-13-r5 01: Run после перезапуска не склеивает свою строку с оборванной

Kind: pr · Epic: mutation-2026-12-13-r5 · Ticket: 01 · PR: - · Language: ru

## 1. Что было не так

Run Autopilot-а, который перезапуск app оборвал, продолжается в своём же файле journal-а через `reopenRun`. Если app
убили посреди записи, последняя строка файла оборвана и не кончается переводом строки. `reopenRun` дописывает `\n`,
чтобы первая новая строка Run-а стояла отдельно. Ни один test не вызывал `reopenRun` над таким файлом, и mutant,
который убирал это условие (`if (false)`), выживал: с ним новая строка приклеивается к оборванной, обе нечитаемы, и
состояние Run-а после перезапуска молча неверное.

- Требование: [Что происходит](../issues/01-run-после-перезапуска-не-склеивает-строку-с-оборванной.md#что-происходит)

## 2. Правило, которое держит новый test

Code: `src/main/autopilot/journal.ts:200-204` · key lines: 203

```ts
  const text = await readFile(file, 'utf8')
  const first = parseJournal(text).events[0]
  if (first === undefined) throw new Error(`the journal of ${run} has no readable line`)
  if (text !== '' && !text.endsWith('\n')) await appendFile(file, '\n')
  return new RunJournal(run, file, first.project, first.epic, options.now ?? (() => new Date()))
```

- Что делает: читает файл journal-а прежнего Run-а и, если файл не кончается переводом строки, дописывает его до того,
  как Run допишет свою первую строку.
- Почему здесь: Ticket называет `reopenRun` (`:197`) и условие (`:203`) в разделе файлов; код не менялся, его держит
  новый test.
- Без него: первая строка продолжения (например, `run-continued`) склеивается с оборванной, `parseJournal` пропускает
  обе, и состояние Run-а после перезапуска неверное.
- Требование: [Что происходит](../issues/01-run-после-перезапуска-не-склеивает-строку-с-оборванной.md#что-происходит)
- Риски и пробелы test-ов: вызов `reopenRun` из handler-а Autopilot-а (`src/main/ipc/autopilot.ts:252`) этот test не
  проходит; он проверяет только модуль journal-а.

## 3. Test: оборванная строка, `reopenRun`, `run-continued`

Code: `test/contract/autopilot-journal.test.ts:242-254` · key lines: 246, 248, 252, 253

```ts
  it('a reopened run ends a torn last line first, so its own next line stays readable (mutation-2026-12-13-r5 ticket 01)', async () => {
    const journal = await openRun({ project: PROJECT, epic: EPIC }, { now: ticking(T0), suffix: suffixes('a1b2c3') })
    await journal.append({ kind: 'resumed' })
    // The app was killed in the middle of writing a line: the file ends without a newline.
    appendFileSync(journal.file, '{"at":"2026-12-13T10:00:00.000Z","kind":')

    const reopened = await reopenRun(journal.run, { now: ticking(T0 + 60_000) })
    await reopened.append({ kind: 'run-continued', after: 'crash' })

    const read = await readRun(journal.run)
    expect(read?.events.map((event) => event.kind)).toEqual(['run-started', 'resumed', 'run-continued'])
    expect(read?.skipped).toBe(1)
  })
```

- Что делает: открывает Run, пишет одну строку, дописывает оборванную строку без `\n`, открывает Run заново и пишет
  `run-continued`; требует, чтобы `readRun` нашёл все три события и пропустил ровно одну строку.
- Почему здесь: Ticket просит test в блоке `openRun and append` этого файла.
- Без него: mutant «условие на `:203` → `if (false)`» снова выживает.
- Требование: [Готово, когда, п. 1](../issues/01-run-после-перезапуска-не-склеивает-строку-с-оборванной.md#готово-когда)
- Риски и пробелы test-ов: файл, который кончается `\r` или пуст, не взят; пустой файл `reopenRun` отвергает раньше,
  потому что в нём нет читаемой строки.

## 4. Как проверено

- Без mutant-а `node scripts/vitest-electron.mjs test/contract/autopilot-journal.test.ts` — exit 0, 27 test-ов.
- Mutant «условие на `src/main/autopilot/journal.ts:203` → `if (false)`» — exit 1.
- Mutant «`appendFile(file, '')` вместо `appendFile(file, '\n')`» на той же строке — exit 1.
- `pnpm typecheck` — exit 0; `pnpm lint` — exit 0. Gate не запускался.

## Проверить себя

1. Почему test требует `skipped` ровно 1, а не просто наличие `run-continued`?
   Ответ: так он проверяет, что оборванная строка осталась единственной нечитаемой, а новая строка стоит отдельно и
   читается.
   Строки: `test/contract/autopilot-journal.test.ts:252-253`
2. Почему перевод строки дописывает `reopenRun`, а не первый `append` продолжения?
   Ответ: `reopenRun` уже прочитал весь файл и знает, кончается ли он `\n`; он дописывает перевод строки один раз,
   до первой новой строки Run-а.
   Строки: `src/main/autopilot/journal.ts:200-203`
