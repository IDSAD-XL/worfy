# Code story — worfy-polish 579: Текст размышлений в чате, знак hook и связь шагов

Kind: pr · Epic: worfy-polish · Ticket: 579 · PR: - · Language: ru

## 1. Что было не так

Значок Thinking открывался в пустоту: модели начиная с Opus 4.7 присылают блок размышлений без текста, если его не попросить.
Знак hook-а владельцу не нравился, а по строке значков не было видно, какой hook к какому вызову относится.

- Требование: [Что сделать](../issues/579-текст-размышлений-знак-hook-и-связь-шагов.md)

## 2. Просьба прислать краткое содержание размышлений

Code: `src/main/vendors/claude/options.ts:1018-1022` · key lines: 1020

```ts
  const flagSettings: FlagSettings = {}
  if (input.autoCompactWindow != null) flagSettings.autoCompactWindow = input.autoCompactWindow
  if (input.thinkingSummaries === true) flagSettings.showThinkingSummaries = true
  if (input.skillsAllowlist != null) Object.assign(flagSettings, extensionSettings(input.skillsAllowlist, input.userExtensions ?? { plugins: [], skills: [] }))
  if (Object.keys(flagSettings).length > 0) options.settings = flagSettings
```

- Что делает: добавляет `showThinkingSummaries` к тем же flag settings, где лежат окно autocompact и список plugin-ов.
- Почему здесь: файл назван в ticket-е; просьба идёт через settings, потому что `thinking` включил бы размышления и тем, кто их выключил.
- Без него: блок размышлений приходит пустым, и открывать нечего.
- Требование: [Что сделать](../issues/579-текст-размышлений-знак-hook-и-связь-шагов.md)
- Риски и пробелы test-ов: test-ы проверяют параметры запуска. Настоящий Claude Code в этой работе не запускался; замеры Orchestrator-а стоят в ticket-е. Одиночные запросы, например черновик Profile, просьбу не передают.

## 3. Размышление без текста — не шаг

Code: `src/renderer/session/fold.ts:234-239` · key lines: 235, 236

```ts
        // Without a text there is nothing to open: no row and no step (worfy-polish ticket 579).
        if (event.text.trim() === '') {
          if (streamingThinking !== null) dropped.add(streamingThinking)
          streamingThinking = null
          return
        }
```

- Что делает: пропускает блок без текста и убирает строку, которую открыли его куски, пришедшие раньше.
- Почему здесь: fold один на Compact, Detailed, поиск и чат Assistant-а, поэтому правило стоит в одном месте.
- Без него: старые Transcript-ы показывают лампочку, за которой ничего нет, и считают её шагом.
- Требование: [Что сделать](../issues/579-текст-размышлений-знак-hook-и-связь-шагов.md)
- Риски и пробелы test-ов: вторая Machine пары получает шаги Assistant-а без текста, поэтому вместо него теперь приходит «…» (`src/main/assistant/window/steps.ts`). Если дома стоит старая версия, на второй Machine размышления пропадут до её обновления.

## 4. Чей это hook

Code: `src/renderer/session/fold.ts:145-155` · key lines: 148, 153, 154

```ts
  const hookCalls = (event: EventOf<'hook'>): { calls?: readonly string[] } => {
    const side = hookSide(event.hookEvent)
    if (side === null) return {}
    if (event.toolUseId !== undefined) {
      const call = calls.get(event.toolUseId)
      return call === undefined ? {} : { calls: [call.key] }
    }
    const tool = hookTool(event)
    if (tool === null || agents.size > 0) return {}
    const owners = batch.filter((call) => call.name === tool && (side === 'after' || call.result === null))
    return owners.length === 0 ? {} : { calls: owners.map((call) => call.key) }
```

- Что делает: находит вызовы, для которых сработал hook. Файл transcript-а называет вызов сам. Live-hook называет только tool, и подходят открытые вызовы этого tool-а из последнего ответа модели.
- Почему здесь: только fold видит порядок событий. Ticket требует рамку лишь в однозначном случае.
- Без него: рамку пришлось бы ставить по соседству значков, то есть угадывать.
- Требование: [Что сделать](../issues/579-текст-размышлений-знак-hook-и-связь-шагов.md)
- Риски и пробелы test-ов: пока работает Subagent, live-hook ничей: его вызовов в этих событиях нет. Служебная задача (`ambient`) за Subagent не считается. После чтения из файла рамка появится. Hook с `async: true`, который закончился уже во время следующего вызова того же tool-а, попадёт к этому вызову: в событии нет ничего, что их различает.

## 5. Кто стоит в рамке и сколько места она берёт

Code: `src/renderer/work-strip/steps.ts:172-186` · key lines: 175, 185, 186

```ts
    const apart = mixed.flatMap(frameOf)
    const owners = mixed.filter(hooked)
    const came = steps.slice(mixed[0]!.from, to + 1)
    if (iconsWidth(apart) <= iconsWidth(plain(groupSteps(came, new Set(owners.flatMap(({ calls }) => calls)))))) {
      frames.push(...apart)
      continue
    }
    const first = mixed.indexOf(owners[0]!)
    const hooks = new Set(owners.flatMap(({ before, after }) => [...before, ...after]))
    const inOrder = came.filter((step) => hooks.has(step))
    const calls = owners.flatMap((unit) => unit.calls)
    frames.push(
      ...mixed.slice(0, first).flatMap(frameOf),
      { id: calls[0]!.id, framed: true, groups: [...groupSteps(calls), ...[false, true].flatMap((failed) => groupSteps(inOrder.filter((step) => (step.state === 'error') === failed)))] },
      ...mixed.slice(first).filter((unit) => !hooked(unit)).flatMap(frameOf),
```

- Что делает: вызов без своего hook-а ставит рядом с рамкой. Если hook-и до и после вызовов вместе шире, чем те же значки без рамок, вызовы с hook-ами встают в одну рамку, а hook-и — в один значок с числом. Упавший hook и там отдельный значок.
- Почему здесь: рамка говорит, чей это hook, и вызов без hook-а в ней вводил бы в заблуждение. Ширину здесь же знает `+N`.
- Без него: Bash, Bash и Read, сделанные сразу, стояли бы в одной рамке, хотя у Read hook-ов не было.
- Требование: [Что сделать](../issues/579-текст-размышлений-знак-hook-и-связь-шагов.md)
- Риски и пробелы test-ов: вызов с hook-ом не делит значок с таким же вызовом без hook-а, поэтому на каждом таком месте строка длиннее на значок, обычно это 4–22 px. Hook без вызова сразу после рамки тоже занимает свой значок. Test перебирает все строки из пяти шагов, где у каждого hook-а есть вызов.

## 6. Что сознательно не меняли

- Hook-и Session Codex рамки не получают: имя такого hook-а не называет tool.
- Пробуждения Assistant-а и одиночные запросы краткого содержания не просят.
- Открытый список всех шагов идёт в порядке событий, как раньше.
- Строка по-прежнему одна Tab-остановка. Если значок с фокусом исчез, потому что строка собралась заново, фокус переходит на значок с тем же шагом, на `+N` или на стрелку строки.

## 7. Как проверено

- Test-ы затронутых модулей, всех stylesheet-ов и файлов, которые называют изменённое, types, eslint, `check-feature-docs`.
- Mutant-ы правил fold, рамок, ширины и фокуса, все красные.
- Снимки в обеих темах в headless Chrome с настоящими стилями, 320 и 700 px.
- Не запускались e2e, окно приложения, настоящий Claude Code, gate fast и Windows.

## Проверить себя

### 1. Почему `showThinkingSummaries`, а не `thinking` из SDK?
Ответ: `thinking` включает сами размышления. Кто их выключил, получил бы их снова. Настройка меняет только то, приходит ли текст.
Строки: `src/main/vendors/claude/options.ts:1018-1022`

### 2. Почему live-hook не получает рамку, пока работает Subagent?
Ответ: у Subagent-а свои вызовы с такими же именами tool-ов, а события hook-а не говорят, чей он. В событиях главного потока этих вызовов нет, поэтому один открытый Bash ещё ничего не доказывает.
Строки: `src/renderer/session/fold.ts:145-155`

### 3. Когда hook-и стоят не по сторонам вызова, а одним значком после него?
Ответ: когда значки по сторонам заняли бы больше места, чем те же значки без рамок: у вызова много hook-ов или несколько разных вызовов сделаны сразу.
Строки: `src/renderer/work-strip/steps.ts:172-186`
