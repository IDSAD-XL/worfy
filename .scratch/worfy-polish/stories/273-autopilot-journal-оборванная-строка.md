# Code story — worfy-polish 273: Autopilot journal: оборванная строка не съедает следующую запись

Kind: pr · Epic: worfy-polish · Ticket: 273 · PR: - · Language: ru

## 1. Что было не так

Запись строки journal-а, прерванная на половине, оставляла в файле кусок без перевода строки. Следующая запись приклеивалась
к нему, и при чтении пропадали обе. Когда второй была `run-stopped`, остановленный Run после перезапуска worfy шёл дальше сам.

- Требование: [Что происходит](../issues/273-autopilot-journal-оборванная-строка.md#что-происходит)

## 2. Следующая запись сама заканчивает оборванную строку

Code: `src/main/autopilot/journal.ts:108-112` · key lines: 109, 111

```ts
    const write = this.tail.then(async () => {
      const newline = this.failed && (await endsTorn(this.file)) ? '\n' : ''
      this.failed = true
      await appendFile(this.file, `${newline}${line}`)
      this.failed = false
```

- Что делает: после неудачной записи смотрит на конец файла и, если строка оборвана, начинает с перевода строки.
- Почему здесь: Ticket называет `RunJournal.append`; все записи Run-а идут через него по порядку.
- Без него: строка, записанная после сбоя, теряется вместе с оборванной, а вызов отвечает успехом.
- Требование: [Что делаем](../issues/273-autopilot-journal-оборванная-строка.md#что-делаем)
- Риски и пробелы test-ов: сбой диска подменён в `appendFile`; настоящий полный диск не проверялся.

## 3. Конец файла читается только после сбоя

Code: `src/main/autopilot/journal.ts:66-71` · key lines: 69, 71

```ts
async function endsTorn(file: string): Promise<boolean> {
  try {
    const text = await readFile(file, 'utf8')
    return text !== '' && !text.endsWith('\n')
  } catch {
    return true
```

- Что делает: отвечает, осталась ли в файле строка без перевода; файл, который не читается, считается оборванным.
- Почему здесь: Ticket требует, чтобы записи без сбоев не добавляли пустых строк; сбой до первого байта тоже её не добавляет.
- Без него: каждая неудачная запись оставляла бы пустую строку, даже когда в файл ничего не попало.
- Требование: [Готово, когда](../issues/273-autopilot-journal-оборванная-строка.md#готово-когда)
- Риски и пробелы test-ов: у файла, который не читается, возможна одна пустая строка; читатель journal-а её пропускает.

## 4. Обход из audit 09 убран

Code: `src/main/autopilot/run.ts:4631-4636` · key lines: 4633

```ts
      if (fields.kind !== 'run-stopped' && fields.kind !== 'run-suspended' && fields.kind !== 'continue-refused') return
      try {
        await run.journal.append(fields, epic)
      } catch (again) {
        console.error(`[autopilot] ${run.projectId}: could not write ${fields.kind} to the journal the second time`, again)
        run.stopUnwritten = true
```

- Что делает: вторая попытка записать конец Run-а идёт в тот же journal, без нового открытия файла.
- Почему здесь: Ticket просит убрать обход, если он больше ни для чего не служит.
- Без него: два места отвечали бы за одну и ту же оборванную строку.
- Требование: [Что делаем](../issues/273-autopilot-journal-оборванная-строка.md#что-делаем)
- Риски и пробелы test-ов: вторая неудача подряд по-прежнему видна только в сообщении состояния Run-а.

## 5. Что сознательно не меняли

- Формат Journal этот Ticket не менял; новую строку `continue-refused` добавляет Ticket 287 в том же PR.
- Run history показывает нейтральную фразу, а саму причину — нет: она в `message` journal-а и в тексте Ask-а.

## 6. Как проверено

- `node scripts/vitest-electron.mjs test/contract/autopilot-journal.test.ts test/contract/autopilot-faults-restart.test.ts` — exit 0, с `--repeats 9` тоже.
- Mutant-ы: перевод строки убран; перевод строки всегда; `start()` не ждёт своей `run-stopped` (5 запусков из 5); обратный порядок — все красные.
- Test порядка держит запись и смотрит, что ничего из взятого Run-ом не отпущено; паузы в нём больше нет.
- gate fast не запускался: полный run — CI.

## Проверить себя

### 1. Почему нельзя просто всегда начинать запись с перевода строки?
Ответ: записи без сбоев добавляли бы пустые строки, а файл читают и другие; перевод нужен только после оборванной строки.
Строки: `src/main/autopilot/journal.ts:108-112`

### 2. Что будет, если файл после сбоя не читается?
Ответ: строка считается оборванной: лишняя пустая строка безвредна, а склеенная запись теряется.
Строки: `src/main/autopilot/journal.ts:66-71`
