# Code story — worfy-polish 589: Summary: имя Project-а один раз, между Project-ами черта

Kind: pr · Epic: worfy-polish · Ticket: 589 · PR: - · Language: ru

## 1. Что было не так

Инструкция просила ставить имя Project-а перед каждой фичей, и в Summary шесть заголовков подряд начинались с одного слова.
Метку `Waits for you` получила задача, которую отклонили и чей PR закрыли: от человека там ничего не требуется.

- Требование: [Что случилось](../issues/589-summary-project-один-раз.md#что-случилось)

## 2. Запись говорит, что от человека ничего не нужно

Code: `src/main/assistant/summary/digest.ts:101-104` · key lines: 102, 103

```ts
const ASKS_NOTHING: Readonly<Record<string, string>> = {
  'workflow:blocked': 'blocked ticket that asks nothing of the person',
  'autopilot:run-finished': 'finished autopilot run that asks nothing of the person',
}
```

- Что делает: пункты этих двух видов уходят в запрос со своим названием вместо «waits for the person» и стоят после того, что ждёт и что в работе.
- Почему здесь: ticket требует исправить запись, если она сама называет законченное дело ждущим; `itemEntry` называл ждущим каждый пункт.
- Без него: модель читает «ждёт человека» об отклонённом Ticket-е и по инструкции ставит ему метку.
- Требование: [Что делаем, пункт 5](../issues/589-summary-project-один-раз.md#что-делаем)
- Риски и пробелы test-ов: Ticket без строки `Waits:`, который на деле ждёт владельца, в тексте Summary ждущим больше не назван; во вкладке Waits он остаётся.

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
- Риски и пробелы test-ов: test проверяет слова инструкции, а не ответы. Ответы настоящей Haiku сравнивает Orchestrator.

## 4. Две части одного Project-а становятся одной

Code: `src/shared/assistant/summary-marks.ts:71-84` · key lines: 76, 77, 82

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

## 5. Имена и черта только когда Project-ов несколько

Code: `src/renderer/assistant/SummaryText.tsx:44-56` · key lines: 46, 52, 53

```tsx
function Parts({ text }: { text: string }): ReactElement[] {
  const parts = summaryParts(text)
  const named = parts.filter((part) => part.name !== null).length > 1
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

- Что делает: рисует имена, если их больше одного, и черту между двумя Project-ами; заголовок фичи под именем на уровень ниже.
- Почему здесь: модель всегда пишет имя, а решает, нужно ли оно, окно.
- Без него: у единственного Project-а стояло бы лишнее имя, а черта появилась бы и после фразы «ничего не ждёт».
- Требование: [Что делаем, пункт 4](../issues/589-summary-project-один-раз.md#что-делаем)
- Риски и пробелы test-ов: размер имени и цвет черты проверены снимками, а не test-ом.

## 6. Что сознательно не меняли

- Порядок Project-ов код не исправляет: его держит инструкция.
- Пункты о Limits по-прежнему названы ждущими: ticket о них не говорит.
- Предел слов, размер сводки и длина инструкции прежние.

## 7. Как проверено

- Четыре файла test-ов Summary с `--repeats 9`: exit code 0. На прежнем коде 25 из 93 красные.
- 82 файла test-ов рядом (стили, раздел Assistant, сканеры репозитория): exit code 0.
- Семь поломок по одной: каждая даёт красный test.
- Снимки в обеих темах при 224 и 330 px.
- Не запускались: gate fast, e2e, настоящая Haiku.

## Проверить себя

1. Почему одной инструкции было мало, чтобы убрать лишнюю метку `Waits for you`?

Ответ: сама запись называла отклонённый Ticket ждущим человека, и модель верила ей. Поэтому изменено название записи.
Строки: `src/main/assistant/summary/digest.ts:101-104`

2. Что стало бы со строкой `[waits]` из второй части `## Shop`, если бы части просто дописывались друг за другом?

Ответ: она встала бы под последней фичей первой части и читалась бы как её строка. Поэтому строки до первой фичи копятся отдельно.
Строки: `src/shared/assistant/summary-marks.ts:71-84`
