# Code story — worfy-polish 589: Summary: имя Project-а один раз, между Project-ами черта

Kind: pr · Epic: worfy-polish · Ticket: 589 · PR: - · Language: ru

## 1. Что было не так

Инструкция просила ставить имя Project-а перед каждой фичей, и в Summary шесть заголовков подряд начинались с одного слова.
Метку `Waits for you` получила задача, которую отклонили и чей PR закрыли: от человека там ничего не требуется.

- Требование: [Что случилось](../issues/589-summary-project-один-раз.md#что-случилось)

## 2. Запись говорит, что от человека ничего не нужно

Code: `src/shared/assistant/attention.ts:203-206` · key lines: 204, 205

```ts
export function asksNothing(item: Pick<AttentionItem, 'source' | 'kind' | 'stopReason'>): boolean {
  if (item.source === 'workflow') return item.kind === 'blocked'
  return item.source === 'autopilot' && (item.kind === 'run-finished' || USER_STOP_REASONS.has(item.stopReason ?? ''))
}
```

- Что делает: отличает пункт, который ничего не просит: заблокированный Ticket, который не ждёт человека, и Run, который закончен или остановлен самим человеком. В запросе у него своё название вместо «waits for the person» и только то место, что оставили остальные.
- Почему здесь: ticket требует исправить запись, если она сама называет законченное дело ждущим; `itemEntry` называл ждущим каждый пункт. Правило общее с плитками Summary, чтобы число и текст совпадали.
- Без него: модель читает «ждёт человека» об отклонённом Ticket-е и по инструкции ставит ему метку.
- Требование: [Что делаем, пункт 5](../issues/589-summary-project-один-раз.md#что-делаем)
- Риски и пробелы test-ов: пункты о Limits по-прежнему названы ждущими. Ticket без строки `Waits:`, который на деле ждёт владельца, в тексте Summary ждущим больше не назван; во вкладке Waits он остаётся.

## 3. Инструкция: Project, под ним всё о нём

Code: `src/main/assistant/summary/instructions.ts:16-18` · key lines: 17, 18

```ts
    '1. When nothing waits in any project, one short sentence that says only this, without a mark: not what an agent does or what goes on by itself.',
    '2. Then each project once: a line `## ` with its name as in `project`. Those where something waits come first. Records without a `project` come last of all, under a short `## ` line of their own. Under each `## ` line, in this order:',
    '- Each thing that waits: `- [waits] ` and what to answer, decide or do. A record that \u00abasks nothing of the person\u00bb, or a task declined, dropped, put off or closed undone, never gets this mark: leave it out.',
```

- Что делает: задаёт строку `## ` на Project, порядок Project-ов и то, кому метка `[waits]` не положена.
- Почему здесь: форму ответа модель знает только из этой инструкции; ticket называет этот файл.
- Без него: разбор и вид готовы, а модель пишет прежнюю форму.
- Требование: [Что делаем, пункты 1 и 2](../issues/589-summary-project-один-раз.md#что-делаем)
- Риски и пробелы test-ов: test проверяет слова инструкции, а не ответы.

## 4. Две части одного Project-а становятся одной

Code: `src/shared/assistant/summary-marks.ts:76-89` · key lines: 81, 82, 87

```ts
    if (project !== null) {
      const name = wordsOf(project[1]!)
        .map((each) => each.text)
        .join('')
        .trim()
      const known = parts.find((each) => each.name?.toLowerCase() === name.toLowerCase())
      part = known ?? { name, above: [], features: [] }
      if (known === undefined) parts.push(part)
      into = part.above
    }
    if (heading !== null) {
      into = part.features
      into.push({ kind: 'heading', words: withoutName(wordsOf(heading[1]!), part.name) })
    }
```

- Что делает: по строке `## ` находит уже начатую часть с этим именем или заводит новую; до первой фичи строки идут в `above`, после неё — в `features`.
- Почему здесь: ticket просит складывать блоки с одним именем в разборе, а не в окне.
- Без него: имя стояло бы дважды, а строка, которая ждёт, из второй части оказалась бы под чужой фичей.
- Требование: [Что делаем, пункт 3](../issues/589-summary-project-один-раз.md#что-делаем)
- Риски и пробелы test-ов: имена сравниваются без регистра; Project-ы `Shop` и `shop` сложились бы в один.

## 5. Имя скрыто, только когда Project в worfy один

Code: `src/renderer/assistant/SummaryText.tsx:49-62` · key lines: 52, 58, 59

```tsx
function Parts({ text, only }: { text: string; only: boolean }): ReactElement[] {
  const parts = summaryParts(text)
  // What is of no Project has a name of its own beside the only one.
  const named = !only || parts.filter((part) => part.name !== null).length > 1
  return parts.map(({ name, blocks }, index) => {
    const under = named && name !== null
    return (
      <Fragment key={index}>
        {/* Only seen: the headings tell a screen reader where a Project begins. */}
        {under && index > 0 && parts[index - 1]!.name !== null ? <hr aria-hidden="true" /> : null}
        {under ? <h5 className="w-asst-now__project">{name}</h5> : null}
        {blocks.map((block, at) => (
          <Block key={at} block={block} under={under} />
        ))}
```

- Что делает: рисует имена, если Project-ов в worfy несколько, и черту между двумя Project-ами; заголовок фичи под именем на уровень ниже.
- Почему здесь: модель всегда пишет имя, а сколько Project-ов у человека, знает окно (`view.projects`).
- Без него: текст об одном Project-е из нескольких не говорил бы, о каком он, а черта появилась бы и после фразы «ничего не ждёт».
- Требование: [Что делаем, пункт 4](../issues/589-summary-project-один-раз.md#что-делаем)
- Риски и пробелы test-ов: размер имени и цвет черты проверены снимками, а не test-ом.

## 6. Что сознательно не меняли

- Порядок Project-ов код не исправляет: его держит инструкция.
- Пункты о Limits по-прежнему названы ждущими: ticket о них не говорит.
- Вкладка Waits и число на ней держат все пункты, как прежде.
- Предел слов и размер сводки прежние; инструкция длиннее на 77 знаков.

## 7. Как проверено

- Пять изменённых файлов test-ов с `--repeats 9`: exit code 0. До правки новые test-ы красные.
- 125 файлов test-ов рядом: под нагрузкой семь падали по timeout 15 с, поодиночке все дали exit code 0.
- 15 поломок по одной: каждая даёт красный test.
- Снимки в обеих темах при 224 и 330 px.
- Настоящую Haiku спросил Orchestrator: с нынешней инструкцией форма верна в 10 ответах из 10.
- Не запускались: gate fast, e2e, Windows.

## Проверить себя

1. Почему одной инструкции было мало, чтобы убрать лишнюю метку `Waits for you`?

Ответ: сама запись называла отклонённый Ticket ждущим человека, и модель верила ей. Поэтому изменено название записи.
Строки: `src/shared/assistant/attention.ts:203-206`

2. Что стало бы со строкой `[waits]` из второй части `## Shop`, если бы части просто дописывались друг за другом?

Ответ: она встала бы под последней фичей первой части и читалась бы как её строка. Поэтому строки до первой фичи копятся отдельно.
Строки: `src/shared/assistant/summary-marks.ts:76-89`
