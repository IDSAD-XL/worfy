# Code story — worfy-polish 516: Summary Assistant-а рассказывает о фичах, а не о ходе работы

Kind: pr · Epic: worfy-polish · Ticket: 516 · PR: - · Language: ru

## 1. Что было не так

Summary писала: «Локальные проверки прошли (8509 тестов), merge запустится сам. В работе шесть тикетов, готово 504 из 512». Модель
пересказывала то, что получила: у Ticket-а было только название, у Epic-а только счётчики, а в словах агента речь о проверках. Инструкция
о фичах не говорила.

- Требование: [Почему так](../issues/516-summary-tells-of-features.md#почему-так)

## 2. Что человек получит от Ticket-а

Code: `src/main/assistant/summary/ticket-text.ts:19-33` · key lines: 21, 26

```ts
export function ticketPurpose(markdown: string): string | null {
  const lines = linesWithFences(markdown)
  const start = lines.findIndex(({ text, code }) => !code && (SECTION.test(text) || WHAT_TO_BUILD.test(text)))
  if (start === -1) return null
  const label = WHAT_TO_BUILD.test(lines[start]!.text)
  const words: string[] = label ? [lines[start]!.text.replace(WHAT_TO_BUILD, '')] : []
  for (const { text, code } of lines.slice(start + 1)) {
    if (!code && HEADING.test(text)) break
    // An empty line ends the paragraph, not one between the label and its first words.
    if (label && (code || (text.trim() === '' && words.some((each) => each.trim() !== '')))) break
    if (!code && !TABLE_OR_RULE.test(text)) words.push(text.replace(LINE_MARK, ''))
  }
  const purpose = words.join('\n').trim()
  return purpose === '' ? null : purpose.slice(0, NOTE_TEXT_MAX)
}
```

- Что делает: берёт абзацы и пункты первого раздела до следующего заголовка, без таблиц и кода. Если раньше всех разделов стоит `**What to build:**`, берёт этот абзац.
- Почему здесь: правило задаёт ticket. Он говорит о Ticket-е «без разделов»; у шаблона Harness-а после этого абзаца стоит `## Done when`, поэтому решает то, что стоит раньше.
- Без него: в запрос идёт только название, и модель не знает, что изменится для человека.
- Требование: [Что делаем](../issues/516-summary-tells-of-features.md#что-делаем)
- Риски и пробелы test-ов: первый раздел чужого Project-а может говорить не о пользе. Правило по форме файла этого не видит.

## 3. Текст из ветки Ticket-а

Code: `src/main/ipc/tickets.ts:59-62` · key lines: 60

```ts
  if (options.branch != null) {
    const branch = await branchSource(layout.root, layout, options.branch, options.git === undefined ? {} : { git: options.git })
    if (branch !== null) return readCommittedTicket(layout, branch, ref, paths, options)
  }
```

- Что делает: читает файл из локальной ветки, из которой пришёл статус Ticket-а. Без ветки всё идёт прежним путём: main, папка Project-а или Workflow folder.
- Почему здесь: ticket требует то же место, что у статуса. Это прежний reader просмотра Ticket-а, ему добавлена одна option.
- Без него: Ticket, который есть только в своей ветке, остаётся без описания.
- Требование: [Что делаем](../issues/516-summary-tells-of-features.md#что-делаем)
- Риски и пробелы test-ов: чтение ветки проверено на настоящем git для `pr-green-ci` и `local-green`; на Windows не запускалось.

## 4. Записи для модели

Code: `src/main/assistant/summary/digest.ts:206-215` · key lines: 211

```ts
      record: (say, purpose) => ({
        kind: 'ticket',
        project,
        number: `${say(ticket.epic, DIGEST_LINE_MAX) ?? ''} ${two(ticket.num)}`,
        about: say(ticket.title, DIGEST_LINE_MAX),
        what_it_is_for: say(purpose, DIGEST_PURPOSE_MAX),
        epic: say(titles.get(ticket.epic), DIGEST_LINE_MAX),
        state: works ? 'in work' : 'done',
        ...(Number.isNaN(at) ? {} : { since: clockText(at) }),
      }),
```

- Что делает: кладёт текст в поле `what_it_is_for`. `say` сначала прячет значения целиком, потом режет до 700 знаков. В записи Epic-а рядом остались `about` и `state`, счётчиков нет.
- Почему здесь: ticket называет этот файл, поле и предел.
- Без него: модель не знает фич. Без `say` token из Ticket-а ушёл бы в запрос.
- Требование: [Что делаем](../issues/516-summary-tells-of-features.md#что-делаем)
- Риски и пробелы test-ов: Masking прячет то, что узнаёт. Значение, которого он не знает, уйдёт, как и из любого другого текста сводки.

## 5. Читаются только те, что вошли

Code: `src/main/assistant/summary/install.ts:112-122` · key lines: 113, 117, 119

```ts
  while (!late) {
    const next = digest.told.filter((each) => each.ticket !== undefined && !purposes.has(each.id)).slice(0, TICKETS_AT_ONCE)
    if (next.length === 0) break
    await Promise.race([wait, Promise.all(next.map(async (each) => void purposes.set(each.id, await read(each).catch(() => null))))])
    digest = make(purposes)
    const out = next.filter((each) => purposes.get(each.id) != null && !digest.told.includes(each))
    if (out.length === 0) continue
    for (const each of out) purposes.set(each.id, null)
    digest = make(purposes)
    break
  }
```

- Что делает: читает по четыре файла, важные раньше, и каждый раз собирает сводку заново. Первый, который не поместился, идёт по названию, и чтение кончается. Через 5 секунд кончается в любом случае. Место у текстов только то, которое Ticket-ы заняли бы без них (`fitting` в `digest.ts`): то, что ждёт человека, они не вытесняют.
- Почему здесь: ticket требует читать только то, что идёт в сводку. Сколько войдёт, заранее неизвестно: каждый текст занимает место следующих.
- Без него: читались бы все Ticket-ы, а зависший диск держал бы запрос.
- Требование: [Что делаем](../issues/516-summary-tells-of-features.md#что-делаем)
- Риски и пробелы test-ов: из 80 Ticket-ов с полными текстами вошли 17, прочитаны 20 файлов. Рядом с 30 Sessions и 30 сообщениями вошли три с текстом и три по названию.

## 6. Tab закрыли, пока файлы читались

Code: `src/main/assistant/summary/teller.ts:273-280` · key lines: 276, 277

```ts
    const sent = digest instanceof Promise
      ? digest.then((read) => {
          // Off, or the tab closed, while the Tickets were read: nothing went out, and nothing goes.
          if (!this.deps.on() || (!byHand && this.watchers.size === 0)) abort.abort()
          abort.signal.throwIfAborted()
          return send(read)
        })
      : send(digest)
```

- Что делает: раньше сводка собиралась сразу, теперь между решением и запросом есть чтение. За это время tab могли закрыть или Assistant выключить: тогда запроса нет.
- Почему здесь: запрос уходит из этого файла, и правило «только пока человек смотрит» записано в его начале.
- Без него: запрос за деньги уходит, когда текст никто не ждёт.
- Требование: [Что делаем](../issues/516-summary-tells-of-features.md#что-делаем)
- Риски и пробелы test-ов: запрос по кнопке человека уходит и при закрытом tab-е, как раньше, но не при выключенном Assistant-е. Ушедший запрос выключение останавливает.

## 7. О чём просит инструкция

Code: `src/main/assistant/summary/instructions.ts:27-30` · key lines: 28, 30

```ts
    'What to leave out, also when an agent talks of nothing else:',
    '- how the work is done: tests, checks, CI, builds, merges, branches, pull requests, commits, batches, waves, reviews, scripts, internal documents, and what an agent will do next by itself;',
    '- counts of tickets, percentages and other progress numbers, and the numbers of tickets.',
    'Say one of these only when the person has to do something about it, and then say what to do.',
```

- Что делает: запрещает рассказ о ходе работы. Строки выше задают порядок (что ждёт, большие фичи, мелкие исправления) и метки, строки ниже оставляют прежние правила об отвеченных вопросах и чужих текстах.
- Почему здесь: ticket называет файл и список слов.
- Без него: модель повторяет слова агентов о проверках.
- Требование: [Что делаем](../issues/516-summary-tells-of-features.md#что-делаем)
- Риски и пробелы test-ов: test видит, что правила есть, но не то, что модель их слушает. На настоящей Haiku Orchestrator получил шесть верных ответов из шести; два из них длиннее 150 слов.

## 8. Разметка ответа

Code: `src/shared/assistant/summary-marks.ts:38-53` · key lines: 41, 42

```ts
  for (const line of text.split(/\r?\n/u)) {
    const heading = HEADING.exec(line)
    const labelled = LINE.exec(line)
    if (heading === null && labelled === null && line.trim() !== '') {
      open.push(line)
      continue
    }
    close()
    if (heading !== null) blocks.push({ kind: 'heading', words: wordsOf(heading[1]!) })
    if (labelled !== null) {
      const last = blocks.at(-1)
      const item = { label: labelled[1] as SummaryLabel, words: wordsOf(labelled[2]!) }
      if (last?.kind === 'list') last.lines.push(item)
      else blocks.push({ kind: 'list', lines: [item] })
    }
  }
```

- Что делает: узнаёт `### ` и три метки в начале строки, остальное складывает в абзац как есть, вместе со знаками. Результат — данные, не HTML.
- Почему здесь: ticket разрешает только эти знаки; общий Markdown открыл бы ссылки и картинки из чужих текстов.
- Без него: `### ` и `[ready]` видны буквами.
- Требование: [Что делаем](../issues/516-summary-tells-of-features.md#что-делаем)
- Риски и пробелы test-ов: незнакомая метка видна словами вместе со скобками: некрасиво, зато ничего не пропало.

## 9. Что видно в окне

Code: `src/renderer/assistant/SummaryText.tsx:27-39` · key lines: 28, 34

```tsx
function Block({ block }: { block: SummaryBlock }): ReactElement {
  if (block.kind === 'heading') return <h5>{words(block.words)}</h5>
  if (block.kind === 'paragraph') return <p>{words(block.words)}</p>
  return (
    <ul>
      {block.lines.map((line, index) => (
        <li key={index}>
          <Chip variant={LABELS[line.label].variant} label={LABELS[line.label].word} icon={null} /> {words(line.words)}
        </li>
      ))}
    </ul>
  )
}
```

- Что делает: рисует заголовок ниже `h4` карточки, список и метку общим Chip со словом `Ready`, `In work` или `Waits for you`.
- Почему здесь: ticket называет этот файл и слова меток. Chip уже есть в theme, его цвета из tokens.
- Без него: текст идёт сплошными абзацами.
- Требование: [Что делаем](../issues/516-summary-tells-of-features.md#что-делаем)
- Риски и пробелы test-ов: вид проверен снимками в Chromium, не в окне приложения.

## 10. Что сознательно не меняли

- Когда уходит запрос: перемена текста Ticket-а сама по себе новостью не считается.
- Модель workflow и Linked machine: текст Ticket-а туда не попадает.

## 11. Как проверено

- 106 test-файлов затронутых модулей; изменённые с `--repeats 9`; `pnpm typecheck`; eslint; `check-feature-docs`, `check-cyrillic`, `check-personal`; gate fast: exit 0.
- 41 mutant: 38 красные сразу, для двух дописаны test-ы. Один выжил и ничего не меняет в поведении: он убирает память Masking, она нужна для скорости.
- Не запускались e2e, окно приложения и Windows.

## Проверить себя

### 1. Почему файлы не читаются все сразу, до сборки сводки?
Ответ: сколько поместится, видно только после чтения: каждый текст занимает место следующих. Поэтому читаются по четыре, пока очередной не перестал помещаться.
Строки: `src/main/assistant/summary/install.ts:112-122`

### 2. Почему ссылка из Ticket-а не сработает в Summary, даже если модель её повторит?
Ответ: разбор знает только заголовок, три метки и выделение; остальное становится обычными словами, и HTML из текста не строится.
Строки: `src/shared/assistant/summary-marks.ts:38-53`

### 3. Зачем смотреть на tab ещё раз перед самым запросом?
Ответ: решение принято до чтения файлов. Пока они читались, tab могли закрыть, а запрос стоит денег.
Строки: `src/main/assistant/summary/teller.ts:273-280`
