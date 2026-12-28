# Code story — worfy-polish 559: Работа агента в чате — одна строка значков вместо столбца строк

Kind: pr · Epic: worfy-polish · Ticket: 559 · PR: - · Language: ru

## 1. Что было не так

Каждый hook, «Added by Claude Code», «Thinking» и «N tools» занимали свою строку около 40 px. На снимке владельца одиннадцать таких строк
подряд, и ни одного слова агента. Header повторял то, что и так показывают селекты под полем ввода.

- Требование: [Что делаем](../issues/559-полоса-значков-вместо-строк-hook-и-tool.md#что-делаем)

## 2. Как шаги становятся одной полосой

Code: `src/renderer/session/work-rows.ts:109-124` · key lines: 110, 111, 116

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
- Требование: [Что делаем](../issues/559-полоса-значков-вместо-строк-hook-и-tool.md#что-делаем)
- Риски и пробелы test-ов: время шага, ушедшего назад, в общее время полосы не входит. Рост ключей вниз по чату держит test, который складывает turn по одному событию.

## 3. Ошибка видна без клика

Code: `src/renderer/session/work-rows.ts:198-202` · key lines: 200, 201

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
- Требование: [Что делаем](../issues/559-полоса-значков-вместо-строк-hook-и-tool.md#что-делаем)
- Риски и пробелы test-ов: под полосой не больше трёх последних ошибок, остальные за строкой «N more failed». Hook, который блокирует ответом в JSON с кодом 0, узнаёт соседняя функция `blockedBy`.

## 4. Что ещё идёт, не выглядит законченным

Code: `src/renderer/session/work-rows.ts:218-221` · key lines: 219

```ts
export function partRuns({ call, item }: WorkPart, turn: boolean): boolean {
  if (call !== undefined) return call.subagent?.status === null || (turn && call.result === null)
  return turn && item.kind === 'hook' && item.event.outcome === 'running'
}
```

- Что делает: команда в фоне идёт, пока её задача не кончилась, даже если вызову давно ответили. Вызов без ответа идёт, только пока идёт его turn.
- Почему здесь: Detailed в обоих случаях пишет `running`, и полоса должна говорить то же самое.
- Без него: `pnpm dev` получал спокойный значок и время `2 s`, хотя сервер работает.
- Требование: [Что делаем](../issues/559-полоса-значков-вместо-строк-hook-и-tool.md#что-делаем)
- Риски и пробелы test-ов: если агент не сообщил о конце задачи, значок останется живым, как и строка в Detailed.

## 5. Что помещается в строку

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
- Требование: [Что делаем](../issues/559-полоса-значков-вместо-строк-hook-и-tool.md#что-делаем)
- Риски и пробелы test-ов: jsdom не считает раскладку. Что строка помещается, проверено на снимках в headless Chrome.

## 6. Что раньше знал только header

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
- Требование: [Что делаем](../issues/559-полоса-значков-вместо-строк-hook-и-tool.md#что-делаем)
- Риски и пробелы test-ов: e2e для Codex исправлен чтением и не запускался.

## 7. Селект Permissions показывает режим, в котором Session работает

Code: `src/renderer/session/composer/Pickers.tsx:480-487` · key lines: 483, 487

```tsx
  const pickedMode = settings?.permissionMode ?? presets[0]?.id ?? ''
  // The mode in force: Claude Code may leave the picked one by itself, as at the start and the end of a plan. A pick
  // stands until the Session names its mode again.
  const permissionMode = settings === null || modeGiven ? pickedMode : (reported.permissionMode ?? pickedMode)
  const modeLabel = (mode: string): string => presets.find((each) => each.id === mode)?.label ?? mode
  const presetOptions: SelectOption[] = presets.map((preset) => ({ value: preset.id, label: preset.label, title: preset.description }))
  // A mode worfy does not offer stands under its own name while the Session runs in it.
  if (permissionMode !== pickedMode && !presets.some((each) => each.id === permissionMode)) presetOptions.push({ value: permissionMode, label: permissionMode })
```

- Что делает: показывает режим, о котором Session сообщила последним. Свежий выбор стоит, пока Session не назовёт режим снова (`modeGiven` в store).
- Почему здесь: header этого больше не говорит, а селект с прежним выбором обманывал бы.
- Без него: Claude Code ушёл в план, а селект показывает «Bypass permissions».
- Требование: [Что делаем](../issues/559-полоса-значков-вместо-строк-hook-и-tool.md#что-делаем)
- Риски и пробелы test-ов: чтобы прежний режим можно было вернуть, main теперь отправляет его процессу ещё раз (`src/main/agent/session.ts`, `configure`). Проверено на fake agent, не на настоящем Claude Code.

## 8. Что сознательно не меняли

- Чат Product Session: служебного там нет, как и было.
- `src/renderer/assistant/`: полосу туда поставит Ticket 558.
- Detailed рисует прежние строки.

## 9. Как проверено

- Test-ы затронутых модулей через `node scripts/vitest-electron.mjs`, types, eslint, `check-feature-docs`: exit 0.
- Каждый изменённый файл с test-ами отдельно, по десять повторов.
- Mutant-ы: девять в первом проходе и четыре, которые нашёл review; для выживших дописаны test-ы, теперь все красные.
- Снимки в обеих темах сняты в headless Chrome с настоящими стилями.
- Первый показ чата в Compact дольше на 4–5 ms (5000 событий), новое событие рисуется не медленнее.
- Не запускались e2e, окно приложения, gate fast и Windows.

## Проверить себя

### 1. Почему упавший hook разделяет две карточки Agent, а успешный нет?
Ответ: успешный тихий, он уходит в полосу перед карточками. Упавший что-то говорит, поэтому закрывает стопку карточек и получает свою полосу на своём месте.
Строки: `src/renderer/session/work-rows.ts:109-124`

### 2. Почему последний значок виден даже там, где ему не хватает места?
Ответ: счёт идёт с конца, и первый шаг счёта место не проверяет. Живой шаг важнее старых.
Строки: `src/renderer/work-strip/steps.ts:101-111`

### 3. Почему у Claude Code tooltip не называет уровень по умолчанию?
Ответ: Claude Code не сообщает, какой уровень применил. Известно только то, что попросил worfy.
Строки: `src/renderer/session/header-facts.ts:29-33`
