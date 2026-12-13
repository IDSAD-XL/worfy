# Code story — mutation-2026-12-13-r4 04: Из двух копий transcript-а читается новая

Kind: pr · Epic: mutation-2026-12-13-r4 · Ticket: 04 · PR: - · Language: ru

## 1. Что было не так

Transcript одной Session может лежать в двух папках Claude Code: одну папку скопировали в другую. `olderCopies`
отдаёт копии, которые читать не надо, и у каждой Session остаётся одна, самая новая по mtime. Ни один test не клал
две копии с разным mtime, поэтому mutant «`>` → `<`» в выборе самой новой копии выживал: Work track и Limits ledger
читали бы старую копию и молча показывали устаревшие числа. Код верен и сейчас: PR добавляет только test.

- Требование: [Что происходит](../issues/04-из-двух-копий-transcript-а-читается-новая.md#что-происходит)

## 2. Stub `stat` с двумя копиями одного transcript-а

Code: `test/contract/work-track-transcripts.test.ts:189-201` · key lines: 192, 193

```ts
  const first = join('/claude', 'projects', '-work-acme-shop')
  const second = join('/claude', 'projects', '-work-acme-shop-copy')
  const mtimes = new Map<string, number>([
    [join(first, `${A}.jsonl`), 1],
    [join(second, `${A}.jsonl`), 2],
    [join(first, `${B}.jsonl`), 5],
  ])
  const files = {
    stat: async (file: string): Promise<Stamp | null> => {
      const mtimeMs = mtimes.get(file)
      return mtimeMs === undefined ? null : { mtimeMs, size: 10, isFile: true }
    },
  }
```

- Что делает: две папки, transcript Session-а A лежит в обеих; копия в первой папке старше (mtime 1), во второй —
  новее (mtime 2). Session B лежит только в первой папке. Файлов на диске нет: `stat` — stub по таблице.
- Почему здесь: Ticket называет этот файл и требует stub `stat` с mtime 1 и 2; `olderCopies` принимает объект только
  с `stat`.
- Без него: test не может задать копиям разный mtime без записи файлов и `utimes`.
- Требование: [Что делаем](../issues/04-из-двух-копий-transcript-а-читается-новая.md#что-делаем)
- Риски и пробелы test-ов: копии с одинаковым mtime и копия, у которой `stat` падает, test не берёт.

## 3. Ответ — старая копия, в любом порядке папок

Code: `test/contract/work-track-transcripts.test.ts:203-208` · key lines: 206, 207

```ts
  it('passes over the copy with the older modification time, whichever folder comes first', async () => {
    const one = { dir: first, names: [`${A}.jsonl`, `${B}.jsonl`, 'notes.txt'] }
    const two = { dir: second, names: [`${A}.jsonl`] }
    expect([...(await olderCopies([one, two], files))]).toEqual([join(first, `${A}.jsonl`)])
    expect([...(await olderCopies([two, one], files))]).toEqual([join(first, `${A}.jsonl`)])
  })
```

- Что делает: зовёт `olderCopies` дважды, с папками в прямом и обратном порядке, и ждёт в ответе ровно копию с
  mtime 1. Session B (одна копия) и `notes.txt` (не transcript) в ответ не попадают.
- Почему здесь: Ticket требует оба порядка папок; без обратного порядка mutant, который всегда берёт первую найденную
  копию, мог бы пройти.
- Без него: mutant «`>` → `<`» (`src/main/work-track/transcripts.ts:696`) проходит все test-ы.
- Требование: [Готово, когда, п. 1](../issues/04-из-двух-копий-transcript-а-читается-новая.md#готово-когда)
- Риски и пробелы test-ов: вызовы `olderCopies` в `readClaude`, `sessionFiles` и Limits ledger
  (`src/main/usage/other-projects.ts`) с двумя копиями test не проходит: он проверяет только саму функцию.

## 4. Новая копия — по времени, а не по папке (review r1)

Code: `test/contract/work-track-transcripts.test.ts:210-219` · key lines: 217, 218

```ts
  it('picks the newest copy by modification time, not by its folder', async () => {
    // The same two folders with the times swapped: now the copy in the second folder is the older one.
    const swapped = {
      stat: async (file: string): Promise<Stamp | null> => (file === join(first, `${A}.jsonl`) ? { mtimeMs: 2, size: 10, isFile: true } : file === join(second, `${A}.jsonl`) ? { mtimeMs: 1, size: 10, isFile: true } : null),
    }
    const one = { dir: first, names: [`${A}.jsonl`] }
    const two = { dir: second, names: [`${A}.jsonl`] }
    expect([...(await olderCopies([one, two], swapped))]).toEqual([join(second, `${A}.jsonl`)])
    expect([...(await olderCopies([two, one], swapped))]).toEqual([join(second, `${A}.jsonl`)])
  })
```

- Что делает: те же две папки, но mtime переставлены: старшая копия теперь во второй папке. В ответе — она, в обоих
  порядках папок.
- Почему здесь: review r1 (PR #2958) нашёл, что в test-е шага 3 старшая копия всегда в первой папке.
- Без него: выбор копии по пути (`each[index]! < each[newest]!`, `src/main/work-track/transcripts.ts:696`) вместо mtime
  проходит все test-ы.
- Требование: [Готово, когда, п. 1](../issues/04-из-двух-копий-transcript-а-читается-новая.md#готово-когда)
- Риски и пробелы test-ов: копии с одинаковым mtime test не берёт.

## 5. Как проверено

- Без mutant-а `node scripts/vitest-electron.mjs test/contract/work-track-transcripts.test.ts` — exit 0, 12 test-ов.
- Mutant «выбор по пути» (`each[index]! < each[newest]!`, `:696`) — exit 1.
- Mutant «`>` → `<`» (`src/main/work-track/transcripts.ts:696`) — exit 1.
- Mutant «`index !== newest` → `index === newest`» (`:697`) — exit 1.
- Mutant «`each.length < 2` → `each.length < 3`» (`:693`) — exit 1.
- 12 contract test-файлов, которые импортируют `src/main/work-track/transcripts.ts`, — exit 0 (229 passed, 1
  skipped); `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.

## Проверить себя

1. Зачем test зовёт `olderCopies` второй раз, с папками в обратном порядке?
   Ответ: mutant, который берёт первую по порядку копию вместо самой новой, в прямом порядке даёт тот же ответ;
   обратный порядок его ловит.
   Строки: `test/contract/work-track-transcripts.test.ts:207`
2. Почему копия Session-а B не попадает в ответ, хотя у неё самый большой mtime?
   Ответ: она лежит в одной папке; `olderCopies` сравнивает только копии одной Session, а у B копия одна.
   Строки: `test/contract/work-track-transcripts.test.ts:204-206`
