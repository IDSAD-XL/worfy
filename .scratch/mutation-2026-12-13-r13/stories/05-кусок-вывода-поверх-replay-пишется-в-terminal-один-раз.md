# Code story — mutation-2026-12-13-r13 05: кусок вывода, который перекрывает replay, пишется в Terminal один раз

Kind: pr · Epic: mutation-2026-12-13-r13 · Ticket: 05 · PR: - · Language: ru

## 1. Что было не так

Terminal Node, открываясь, сначала рисует сохранённый вывод shell-а (replay), потом пишет живые куски
`terminal.output`. Main нумерует каждый кусок длиной всего вывода до его конца, а view помнит, сколько уже написано.
У куска, который начинается внутри уже показанного replay, пишется только новая часть. Mutation testing показал:
если писать кусок целиком, все test-ы остаются зелёными, а человек видит часть вывода дважды. Test-ы файла идут через
настоящий `TerminalRegistry`, а он перекрывающих кусков не шлёт.

- Требование: [Что происходит](../issues/05-кусок-вывода-поверх-replay-пишется-в-terminal-один-раз.md#что-происходит)

## 2. Срез, который охраняет test

Code: `src/renderer/canvas/nodes/TerminalNode.tsx:318-323` · key lines: 319, 321

```ts
    const write = (chunk: string, end: number) => {
      if (end <= written) return
      const start = end - chunk.length
      terminal.write(start < written ? chunk.slice(written - start) : chunk)
      written = end
    }
```

- Что делает: пропускает кусок, который replay уже содержит целиком, а у куска, начало которого уже написано, пишет
  только часть после `written`. Код не менялся: новый test на нём зелёный.
- Почему здесь: Ticket называет `write` и строку `:321` как место выжившего mutant-а S22-M4.
- Без него: кусок, перекрывающий replay, повторяет на экране уже показанный текст (`abcbcd` вместо `abcd`).
- Требование: [Что происходит](../issues/05-кусок-вывода-поверх-replay-пишется-в-terminal-один-раз.md#что-происходит)
- Риски и пробелы test-ов: случай, когда кусок перекрывает текст, написанный не replay-ем, а прошлым живым куском,
  отдельно не проверен; ветка та же.

## 3. Test: перекрывающий кусок, посланный напрямую

Code: `test/unit/terminal-replies.test.tsx:601-614` · key lines: 606, 609, 612

```ts
// Main numbers every chunk by the length of all output up to its end; the registry here never sends
// a chunk that overlaps the kept output (pty.print numbers its own), so this test sends one itself.
describe('a chunk that overlaps the kept output', () => {
  it('only the part past what the replay already showed is written', async () => {
    const { pty, sink } = await terminal()
    pty.print('abc')
    const { xterm } = await mount()

    act(() => sink.output('bcd', 4))
    await parsed(xterm)

    expect(firstLine(xterm)).toBe('abcd')
  })
})
```

- Что делает: shell печатает `abc` до открытия view — это replay с концом 3. После `mount` test шлёт через `sink`
  кусок `bcd` с концом 4, ждёт разбора xterm.js и читает первую строку экрана: `abcd`.
- Почему здесь: Ticket просит test в этом файле и проверку по тексту на экране Terminal-а (`firstLine`). `sink`
  helper `terminal()` теперь отдаёт новым полем ответа (`:245`); существующие test-ы его не берут и не изменены.
- Без него: mutant S22-M4 выживает — ни один test не шлёт кусок, начало которого уже показано.
- Требование: [Готово, когда, п. 1](../issues/05-кусок-вывода-поверх-replay-пишется-в-terminal-один-раз.md#готово-когда)
- Риски и пробелы test-ов: `sink.output` обходит `TerminalRegistry`, поэтому test не говорит, шлёт ли main такие
  куски на самом деле, — только что view с ними справляется.

## 4. Как проверено

- Mutant S22-M4 («`start < written ? chunk.slice(written - start) : chunk` → `chunk`»):
  `node scripts/vitest-electron.mjs test/unit/terminal-replies.test.tsx` — exit 1, на экране `abcbcd`.
- Mutant «`chunk.slice(written - start)` → `chunk.slice(start)`»: та же команда — exit 1, на экране `abccd`.
- Без mutant-а: та же команда — exit 0, 22 test-а; `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.

## Проверить себя

1. Почему test шлёт кусок через `sink.output`, а не печатает его через `pty.print`, как соседние test-ы?
   Ответ: `pty.print` нумерует кусок сам, концом всего вывода, и перекрывающий кусок так не получить; `sink.output`
   задаёт конец 4 при длине 3, то есть начало 1 внутри replay.
   Строки: `test/unit/terminal-replies.test.tsx:601-602`, `test/unit/terminal-replies.test.tsx:609`
2. Что увидит человек, если `write` пишет кусок целиком, и почему?
   Ответ: `abcbcd` — `bc` уже показан replay-ем и пишется второй раз, потому что срез по `written - start` не делается.
   Строки: `src/renderer/canvas/nodes/TerminalNode.tsx:321`
