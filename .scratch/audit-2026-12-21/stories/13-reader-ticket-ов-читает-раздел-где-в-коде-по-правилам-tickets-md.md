# Code story — audit-2026-12-21 13: Reader Ticket-ов читает раздел «Где в коде» по правилам `TICKETS.md`; glob пересекается с файлами

Kind: pr · Epic: audit-2026-12-21 · Ticket: 13 · PR: - · Language: ru

## 1. Что было не так

Приложение решает, какие Ticket-ы пойдут в одной Wave, по файлам раздела «Где в коде». Reader брал файлом любой текст в
обратных кавычках: `ready()`, путь из пункта `Read only: …`, `src/x.ts:12` вместе с номером строки. Первые два давали
ложное пересечение, и Ticket ждал зря; третий прятал настоящее. Glob сравнивался как обычная строка, поэтому
`test/quarantine/**` не пересекался с `test/quarantine/a.ts`. А Ticket, файл которого в этот момент не прочитался, оставался
без файлов и не пересекался ни с кем.

- Требование: [Что происходит](../issues/13-reader-ticket-ов-читает-раздел-где-в-коде-по-правилам-tickets-md.md#что-происходит)

## 2. Какой span — файл

Code: `src/main/workflow/reader.ts:321-328` · key lines: 322, 323, 326, 327

```ts
    if (!inSection) continue
    if (readOnly !== null && (line.trim() === '' || indentOf(line) > readOnly)) continue
    readOnly = READ_ONLY_ITEM.test(line) ? indentOf(line) : null
    if (readOnly !== null || !LIST_ITEM.test(line)) continue
    for (const match of line.matchAll(/`([^`]+)`/g)) {
      const file = match[1]!.trim().replace(LINE_SUFFIX, '')
      if (/[/.]/.test(file) && !/\s/.test(file) && !files.includes(file)) files.push(file)
    }
```

- Что делает: пропускает read-only пункт и всё, что вложено в него глубже его отступа, в том числе после пустой строки; у остальных пунктов отрезает суффикс строки и берёт span, в котором есть `/` или `.` и нет пробела.
- Почему здесь: `codeSection` назван в «Где в коде»; правила — раздел «Trail» в `harness/bin/TICKETS.md`, на него указывает п. 1 «Что делаем».
- Без него: Ticket ждёт другой из-за общего слова `ready()` или общего read-only пути, а `src/x.ts:12` и `src/x.ts` идут параллельно.
- Требование: [Что делаем, п. 1](../issues/13-reader-ticket-ов-читает-раздел-где-в-коде-по-правилам-tickets-md.md#что-делаем)
- Риски и пробелы test-ов: имя файла без `/` и `.` (`land`, `VERSION`) по правилу — не файл. Русские слова read-only пункта — копия `input-words.json`; test сверяет, что reader знает каждое слово оттуда.

## 3. Glob расписывается на простые образцы

Code: `src/shared/workflow/waves.ts:189-200` · key lines: 191, 195, 196, 197

```ts
function writtenOut(entry: string): string[][] {
  const done: string[][] = []
  const left = [entry.replace(/\[[^\]]*\]|[@!+?*]?\([^)]*\)/g, '*')]
  while (left.length) {
    const glob = left.pop()!
    const list = /^(.*?)\{([^{}]*)\}(.*)$/.exec(glob)
    if (list === null) done.push(glob.replace(/\/\*{0,2}$/, '/**').split('/'))
    else for (const choice of list[2]!.includes(',') ? list[2]!.split(',') : ['*']) left.push(list[1]! + choice + list[3]!)
    if (left.length + done.length > MAX_WRITTEN_OUT) return [['**']]
  }
  return done
}
```

- Что делает: из одного glob-а получает образцы, в которых остались только `*`, `?` и `**`: списки в фигурных скобках расписаны по одному, `[ab]` и `(x)` стали `*`, хвост `/`, `/*` или `/**` — вся папка.
- Почему здесь: `waves.ts` назван в «Где в коде»; п. 3 «Что делаем» просит читать хвост `/*` и `/**` как папку, а при сомнении отвечать «пересечение есть».
- Без него: `docs/{link,canvas}.md` и `src/main/*` не держали бы своих файлов.
- Требование: [Что делаем, п. 3](../issues/13-reader-ticket-ов-читает-раздел-где-в-коде-по-правилам-tickets-md.md#что-делаем)
- Риски и пробелы test-ов: glob, у которого больше 64 вариантов, считается любым файлом: Ticket с ним ждёт любой другой, с которым у них общее начало.

## 4. Пересекаются ли две записи

Code: `src/shared/workflow/waves.ts:232-241` · key lines: 235, 238, 240

```ts
export function filesOverlap(a: string, b: string): boolean {
  if (a === b) return true
  const [atA, atB] = [a.search(GLOB), b.search(GLOB)]
  if (atA === -1 && atB === -1) return (a.endsWith('/') && b.startsWith(a)) || (b.endsWith('/') && a.startsWith(b))
  // Most pairs part ways before the first special character: they are not written out.
  const [plainA, plainB] = [atA === -1 ? a : a.slice(0, atA), atB === -1 ? b : b.slice(0, atB)]
  if (!plainA.startsWith(plainB) && !plainB.startsWith(plainA)) return false
  const others = writtenOut(b)
  return writtenOut(a).some((one) => others.some((other) => meet(one, other, '**', sameName)))
}
```

- Что делает: записи без glob-а сравнивает как раньше; пары, которые расходятся до первого специального символа, отбрасывает сразу; остальные сравнивает по папкам и по буквам (`meet`), и две записи с glob-ом тоже.
- Почему здесь: п. 3 «Что делаем» называет `filesOverlap`. Там же назван `picomatch`; его нет в `package.json`, и он сравнивает glob с путём, а не два glob-а, поэтому сравнение своё.
- Без него: Autopilot пустил бы параллельно два Ticket-а на одних файлах.
- Требование: [Готово, когда, п. 3](../issues/13-reader-ticket-ов-читает-раздел-где-в-коде-по-правилам-tickets-md.md#готово-когда)
- Риски и пробелы test-ов: сверка с `picomatch` на 300 000 случайных пар сделана один раз и в набор test-ов не входит.

## 5. Файл не прочитался

Code: `src/main/workflow/reader.ts:603-614` · key lines: 606, 608, 609, 614

```ts
    const last = kept.get(path)
    const unchanged = last !== undefined && now !== null && last.mtimeMs === now.mtimeMs && last.size === now.size
    const markdown = unchanged ? null : await fs.readText(path)
    if (markdown === null) {
      // Unchanged, or not readable now: the facts of the last good read stay, under the stamp of that read.
      if (last !== undefined) seen.set(path, last)
      return last?.facts ?? null
    }
    const facts = ticketFacts(markdown, headings)
    // Stamped before the read: a write between the two leaves an older stamp, and the next read parses the file again.
    // Without a stamp the facts are kept too, for a read that fails; NaN equals no mtime, so the file is read again.
    seen.set(path, { ...(now ?? { mtimeMs: NaN, size: 0 }), facts })
```

- Что делает: если файл не изменился или сейчас не читается, отдаёт факты прошлого удачного чтения и оставляет их в cache-е под прежней отметкой времени; если прочитался без отметки, хранит факты с `NaN`, и следующее чтение откроет файл снова.
- Почему здесь: п. 4 «Что делаем» просит последние известные факты из cache-а; `reader.ts` назван в «Где в коде».
- Без него: на время сбоя у Ticket-а нет файлов, и его берут в Wave рядом с Ticket-ом на тех же файлах.
- Требование: [Готово, когда, п. 4](../issues/13-reader-ticket-ов-читает-раздел-где-в-коде-по-правилам-tickets-md.md#готово-когда)
- Риски и пробелы test-ов: сбои подставлены в test-е через `TicketFs`, настоящая занятость файла на Windows не воспроизводится. При первом чтении после запуска прежних фактов нет, и Ticket остаётся без файлов.

## 6. Что сознательно не меняли

- Файл Ticket-а за ссылкой на чужой host не читается и фактов не даёт, даже если они есть в cache-е: так требует прежний contract test.
- Чтение из commit-а главной ветки cache-а не имеет: там сбой git — ошибка всего чтения.
- `harness/bin/TICKETS.md` не тронут: правила уже были там.

## 7. Как проверено

- `node scripts/vitest-electron.mjs test/unit/waves.test.ts test/contract/workflow-reader.test.ts` — exit 1 до правки (26 новых случаев красные), exit 0 после; прежние ожидания не менялись.
- 21 mutant (правила span-а, read-only пункта, кода, glob-а, cache-а) — каждый exit 1.
- Старый и новый reader на 1762 Ticket-ах `.scratch`: список изменился у 893, путь вне read-only пункта не потерял ни один.
- Ответ `gate fast` — в описании PR: к моменту commit-а gate ещё ждал очереди.

## Проверить себя

### 1. Почему `[ab]` в glob-е читается как любой текст, хотя это лишние пересечения?
Ответ: лишнее пересечение стоит ожидания, а пропущенное — двух Ticket-ов, которые правят один файл. Ticket просит при сомнении отвечать «пересечение есть».
Строки: `src/shared/workflow/waves.ts:189-200`

### 2. Файл Ticket-а не читается два чтения подряд. Откуда второе берёт факты?
Ответ: первое неудачное чтение снова положило прежнюю запись в `seen`, а он заменяет cache; без этого второе чтение осталось бы без фактов.
Строки: `src/main/workflow/reader.ts:603-614`

### 3. Файл прочитался, но `stat` не ответил. Почему отметка — `NaN`?
Ответ: факты нужны на случай следующего сбоя, но сказать, что файл не изменился, по ним нельзя. `NaN` не равен ничему, и файл читается заново.
Строки: `src/main/workflow/reader.ts:603-614`
