# Code story — audit-2026-12-21 28: ручные проверки читают блоки кода по общему правилу; имя файла отметок — как у `bin/ticket`

Kind: pr · Epic: audit-2026-12-21 · Ticket: 28 · PR: - · Language: ru

## 1. Что было не так

`manual-checks.ts` считал концом блока кода любую строку с ```` ``` ```` или `~~~`, поэтому пункт внутри блока мог стать ручной проверкой.
Файл отметок искался с номером из двух цифр, а `bin/ticket` называет его номером из имени файла Ticket-а: для `007-x.md` приложение
смотрело в другой файл и отметок не видело.

- Требование: [Что происходит](../issues/28-ручные-проверки-по-правилу-code-fence-имя-файла-отметок-как-у-bin-ticket.md#что-происходит)

## 2. Блоки кода — через `codeLines`

Code: `src/shared/workflow/manual-checks.ts:33-38` · key lines: 35

```ts
  for (const raw of markdown.split('\n')) {
    const line = raw.replace(/\r$/, '')
    if (isCode(line)) {
      close()
      continue
    }
```

- Что делает: спрашивает у `codeLines`, относится ли строка к блоку кода, закрывает текущий пункт и пропускает строку.
- Почему здесь: то же правило уже держит чтение раздела «Готово, когда» в `evidence.ts`; второй копии больше нет.
- Без него: строка `~~~` внутри блока открыла бы текст, и пункт из примера стал бы ручной проверкой.
- Требование: [Что делаем, п. 1](../issues/28-ручные-проверки-по-правилу-code-fence-имя-файла-отметок-как-у-bin-ticket.md#что-делаем)
- Риски и пробелы test-ов: незакрытый блок скрывает всё до конца файла, как и в `evidence.ts`; такого случая test не держит.

## 3. Написание номера берётся из папки отметок

Code: `src/main/workflow/marks.ts:51-60` · key lines: 52, 57

```ts
async function spellings(folder: string, epic: string, num: number): Promise<string[]> {
  const usual = String(num).padStart(2, '0')
  const names = await readdir(folder).catch(() => [] as string[])
  const others = names.flatMap((name) => {
    if (!name.startsWith(`${epic}-`) || !name.endsWith('.json')) return []
    const digits = name.slice(epic.length + 1, -'.json'.length)
    return /^\d+$/u.test(digits) && Number(digits) === num && digits !== usual ? [digits] : []
  })
  return [usual, ...others]
}
```

- Что делает: возвращает обычное написание `05` и все другие написания того же числа, для которых в папке есть файл Epic-а.
- Почему здесь: модель workflow хранит номер числом; протянуть имя файла через неё — правка многих модулей ради одного чтения.
- Без него: отметки Ticket-а `007-x.md` не попали бы на его Stages.
- Требование: [Что делаем, п. 2](../issues/28-ручные-проверки-по-правилу-code-fence-имя-файла-отметок-как-у-bin-ticket.md#что-делаем)
- Риски и пробелы test-ов: каждое чтение перечисляет папку отметок; сколько это занимает на большой папке, не измерено.

## 4. Два файла одного Ticket-а

Code: `src/main/workflow/marks.ts:77-87` · key lines: 84, 86

```ts
  async read(epic: string, num: number): Promise<MarkFact[]> {
    const { harnessHome, project } = this.options
    const found: MarkFact[][] = []
    for (const spelled of await spellings(join(harnessHome, 'runs', project, 'marks'), epic, num)) {
      const marks = await this.readFile(markFilePath(harnessHome, project, epic, spelled))
      if (marks.length > 0) found.push(marks)
    }
    if (found.length < 2) return found[0] ?? []
    const time = (mark: MarkFact): number => Date.parse(mark.at ?? '') || 0
    return found.flat().sort((a, b) => time(a) - time(b))
  }
```

- Что делает: читает каждый найденный файл и соединяет отметки по времени, старые первыми.
- Почему здесь: порядок важен читателям: последняя отметка вида побеждает.
- Без него: после переименования файла Ticket-а часть отметок пропала бы или старая перекрыла бы новую.
- Требование: [Что делаем, п. 2](../issues/28-ручные-проверки-по-правилу-code-fence-имя-файла-отметок-как-у-bin-ticket.md#что-делаем)
- Риски и пробелы test-ов: отметка без времени встаёт в начало; отдельного test-а на неё нет.

## 5. Test-ы

Code: `test/unit/workflow-marks.test.ts:28-43` · key lines: 30, 34, 42

```ts
    expect(markFilePath(home, 'demo', 'pay', '05')).toBe(join(dir, 'pay-05.json')) // 05-x.md
    expect(markFilePath(home, 'demo', 'pay', '5')).toBe(join(dir, 'pay-5.json')) // 5-x.md
  })

  it.each(['pay-5', 'pay-05', 'pay-005'])('reads %s for Ticket 5', async (name) => {
    write(name, 'review', '2026-10-17T11:00:00.000Z')
    expect(await kinds(5)).toEqual(['review'])
  })

  it('reads no file of another Ticket or Epic', async () => {
    for (const name of ['pay-50', 'pay-15', 'pay-x-5', 'other-5', 'pay-5-1', 'pay-0x5']) write(name, 'review', '2026-10-17T11:00:00.000Z')
    expect(await kinds(5)).toEqual([])
  })

  it('keeps the marks of both spellings when the Ticket file was renamed, oldest first', async () => {
    write('pay-05', 'check/new', '2026-10-18T11:00:00.000Z')
```

- Что делает: держит три написания номера, чужие Ticket-ы и Epic-и с похожими именами и порядок двух файлов.
- Почему здесь: новый файл назван Ticket-ом.
- Без него: возврат к двум цифрам прошёл бы незамеченным.
- Требование: [Готово, когда](../issues/28-ручные-проверки-по-правилу-code-fence-имя-файла-отметок-как-у-bin-ticket.md#готово-когда)
- Риски и пробелы test-ов: файлы пишет сам test, а не `bin/ticket mark`; общего test-а на оба конца нет.

## 6. Что сознательно не меняли

`bin/ticket` не тронут: имя файла задаёт он. Остальные test-ы только передают номер строкой.

## 7. Как проверено

Шесть test-файлов — exit 0 (126 passed, 2 skipped); два из них с `--repeats 9` — exit 0. Четыре mutant-а красные: свой переключатель блоков,
только обычное написание, без сортировки, сравнение номера по началу строки. `pnpm typecheck` и `pnpm lint` — exit 0.

## Проверить себя

1. Почему `05` читается всегда, даже если его нет в списке файлов?
   - Ответ: файловая система может не различать регистр в имени Epic-а, а сравнение имён в коде его различает.
   - Строки: `src/main/workflow/marks.ts:52`, `src/main/workflow/marks.ts:59`
2. Почему отметки двух файлов сортируются?
   - Ответ: первым читается обычное написание, а оно может быть новее второго файла.
   - Строки: `src/main/workflow/marks.ts:80`, `src/main/workflow/marks.ts:86`
