# Code story — worfy-polish 559: Работа агента в чате — одна строка значков вместо столбца строк

Kind: pr · Epic: worfy-polish · Ticket: 559 · PR: - · Language: ru

## 1. Что было не так

Каждый hook, «Added by Claude Code», «Thinking» и «N tools» занимали свою строку около 40 px. На снимке владельца одиннадцать таких строк
подряд, и ни одного слова агента. Header повторял то, что и так показывают селекты под полем ввода.

- Требование: [Что делаем](../issues/559-agent-work-as-one-line-of-icons.md#что-делаем)

## 2. Как шаги становятся одной полосой

Code: `src/renderer/session/work-rows.ts:81-96` · key lines: 82, 83, 88

```ts
  const add = (part: WorkPart, at: number | null, quiet: boolean, aside: boolean): void => {
    if (!quiet) cards = null
    if (!open && aside && line !== null) {
      line.parts.push(part)
      return
    }
    if (!open || line === null) {
      line = { kind: 'work', key: part.key, at, parts: [], from: part.start, to: null }
      rows.push(line)
      open = true
    }
    line.parts.push(part)
    line.from ??= part.start
    line.to = latest(line.to, part.end)
    clock = latest(clock, part.end)
  }
```

- Что делает: добавляет шаг в открытую полосу или начинает новую с ключом этого шага. Тихий шаг после карточки Agent уходит в полосу перед карточками. Шаг, который что-то значит, закрывает стопку карточек.
- Почему здесь: это второй проход над прежним fold, Detailed остаётся как был. Ticket требует, чтобы карточки стояли вместе, а такие шаги уходили в ближайшую полосу.
- Без него: успешный `SubagentStart` между двумя карточками рисует свою полосу и разрывает их.
- Требование: [Что делаем](../issues/559-agent-work-as-one-line-of-icons.md#что-делаем)
- Риски и пробелы test-ов: время шага, ушедшего назад, в общее время полосы не входит. Рост ключей вниз по чату держит test, который складывает turn по одному событию.

## 3. Ошибка видна без клика

Code: `src/renderer/session/work-rows.ts:170-174` · key lines: 172, 173

```ts
    const { call } = part
    const taskFailed = call.subagent !== null && call.subagent.status !== null && call.subagent.status !== 'completed'
    const failed = call.result?.isError === true || taskFailed
    const error = call.result?.isError === true ? startOf(call.result.content) : (call.subagent?.summary ?? call.subagent?.status ?? '')
    return { kind: toolKind(call.name), name: call.name, detail: toolSummary(call.input), failed, error: failed ? error : undefined, approved: call.approved === true }
```

- Что делает: решает, упал ли вызов, и берёт начало текста ошибки одной строкой. Команда в фоне считается упавшей по статусу своей задачи.
- Почему здесь: полоса не знает о событиях Session, поэтому слова готовит сторона чата.
- Без него: значок красный, а причина видна только после клика.
- Требование: [Что делаем](../issues/559-agent-work-as-one-line-of-icons.md#что-делаем)
- Риски и пробелы test-ов: под полосой не больше трёх последних ошибок, остальные за строкой «N more failed».

## 4. Что помещается в строку

Code: `src/renderer/work-strip/steps.ts:101-111` · key lines: 105, 107, 109

```ts
export function firstShown(groups: readonly StepGroup[], room: number | null): number {
  const widths = groups.map((group) => groupWidth(group.steps.length))
  const total = widths.reduce((sum, width) => sum + width, 0)
  const least = Math.max(0, groups.length - MOST_ICONS)
  if (room === null || (least === 0 && total <= room)) return least
  const all = groups.reduce((sum, group) => sum + group.steps.length, 0)
  let left = room - moreWidth(all)
  let first = groups.length
  while (first > least && (first === groups.length || widths[first - 1]! <= left)) left -= widths[(first -= 1)]!
  return first
}
```

- Что делает: идёт от последнего значка к старым, пока хватает места, и оставляет место для «+N». Последний значок виден всегда.
- Почему здесь: ticket требует, чтобы старые шаги сворачивались, а последние были видны и при ширине 320 px. Ширина значка задана числом, поэтому каждый значок не измеряется.
- Без него: строка переносится или обрезает последние шаги.
- Требование: [Что делаем](../issues/559-agent-work-as-one-line-of-icons.md#что-делаем)
- Риски и пробелы test-ов: jsdom не считает раскладку. Что строка помещается, проверено на снимках в headless Chrome.

## 5. Что раньше знал только header

Code: `src/renderer/session/header-facts.ts:29-33` · key lines: 30, 32

```ts
export function effortTitle(effort: string | null, vendor: string | undefined, defaultEffort: string | null): string {
  if (vendor !== 'codex') return 'Claude Code does not report the effort it applies: this is the level worfy asked for'
  if (effort !== null) return 'The level worfy asked Codex for'
  return defaultEffort === null ? "No level is picked: Codex runs the model's default level" : `No level is picked: Codex runs at ${defaultEffort}, its default for this Session`
}
```

- Что делает: даёт tooltip селекта Effort. Codex называет уровень, который взял сам, Claude Code его не сообщает.
- Почему здесь: ticket называет этот файл и требует перенести сюда уровень Codex. Полное имя модели стоит в tooltip-е селекта Model.
- Без него: после ухода трёх надписей из header узнать уровень Codex было бы негде.
- Требование: [Что делаем](../issues/559-agent-work-as-one-line-of-icons.md#что-делаем)
- Риски и пробелы test-ов: e2e для Codex исправлен чтением и не запускался.

## 6. Место в header отдано названию Session

Code: `src/renderer/session/session.css:142-146` · key lines: 143, 144

```css
.w-session__header .w-session__picker {
  flex: 0 10000 auto;
  min-width: 140px;
  max-width: 420px;
}
```

- Что делает: название Session сокращается первым, до 140 px, и только потом заголовок.
- Почему здесь: раньше первой уступала модель, которой в header больше нет. Правила узкого header пересмотреть просит ticket.
- Без него: в узком окне сжимались бы заголовок и название вместе, а Interrupt уходил бы за край.
- Требование: [Что делаем](../issues/559-agent-work-as-one-line-of-icons.md#что-делаем)
- Риски и пробелы test-ов: ширины проверены только на снимках от 560 до 1600 px. В самом узком header от заголовка почти ничего не остаётся.

## 7. Что сознательно не меняли

- Чат Product Session: служебного там нет, как и было.
- `src/renderer/assistant/`: полосу туда поставит Ticket 558.
- Detailed рисует прежние строки.

## 8. Как проверено

- Test-ы затронутых модулей через `node scripts/vitest-electron.mjs`, types, eslint, `check-feature-docs`: exit 0.
- Девять mutant-ов: семь красные сразу, для двух дописаны test-ы.
- Снимки в обеих темах сняты в headless Chrome с настоящими стилями.
- Первый показ чата в Compact дольше на 4–5 ms (5000 событий), новое событие рисуется не медленнее.
- Не запускались e2e, окно приложения, gate fast и Windows.

## Проверить себя

### 1. Почему упавший hook разделяет две карточки Agent, а успешный нет?
Ответ: успешный тихий, он уходит в полосу перед карточками. Упавший что-то говорит, поэтому закрывает стопку карточек и получает свою полосу на своём месте.
Строки: `src/renderer/session/work-rows.ts:81-96`

### 2. Почему последний значок виден даже там, где ему не хватает места?
Ответ: счёт идёт с конца, и первый шаг счёта место не проверяет. Живой шаг важнее старых.
Строки: `src/renderer/work-strip/steps.ts:101-111`

### 3. Почему у Claude Code tooltip не называет уровень по умолчанию?
Ответ: Claude Code не сообщает, какой уровень применил. Известно только то, что попросил worfy.
Строки: `src/renderer/session/header-facts.ts:29-33`
