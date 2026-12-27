# Code story — worfy-jira 05: Research — вопросы с вариантами, story с классами, объём и риски

Kind: pr · Epic: worfy-jira · Ticket: 05 · PR: - · Language: ru

## 1. Что было не так

Triage отвечает, стоит ли браться за Jira epic. Чего не хватает, чтобы начать, worfy не говорил: какие решения открыты, какого размера story, сколько всего работы и что
мешает. Теперь под Triage есть кнопка Research, и ответ показан простым списком.

- Требование: [Что получает человек](../issues/05-research-и-объём.md#что-получает-человек)

## 2. Что уходит модели и против чего читается ответ

Code: `src/main/jira/research.ts:106-120` · key lines: 110, 112, 115

```ts
  const past = await pastChanges(project.path, scope.signal)
  check()
  const { goal, facts, quotes, suspicious, questions } = found
  const nothing = new Set(base.stories.filter(saysNothing).map(({ key }) => key))
  const input: ResearchInput = { goal: goal === '' ? 'Not known.' : goal, stories: goes.stories.map(({ key, status }) => ({ key, state: stateOf(status.category), empty: nothing.has(key) })), facts }
  // The titles of changes are texts too. With the keys as this request has them.
  const sent = await masker.masked(store, id, { input, past }, ['kind', 'state', 'commit', 'date'], check)
  const answer = await scope.ask(researchPrompt(project.path, sent.input, sent.past), { outputSchema: RESEARCH_SCHEMA }, RESEARCH_LIMIT_MS)
  const research = researchOf(answer, {
    stories: new Map(goes.stories.map(({ key }, at) => [sent.input.stories[at]?.key ?? '', { key, empty: nothing.has(key) }])),
    changes: sent.past,
    asked: questions,
    plain: (text) => withoutFolder(text, project.path),
    madeAt: now().toISOString(),
  })
```

- Что делает: собирает факты Reader-а, ключи story и таблицу прошлых изменений, проводит всё через Masking и посылает один запрос. Ответ читается по тем ключам, которые видела модель.
- Почему здесь: файл назван в Ticket-е. Исследователь начинает от фактов Reader-а, а не от Triage; названия commit-ов — тоже текст, поэтому идут через Masking.
- Без него: секрет из названия commit-а ушёл бы модели, а story, чей ключ Masking заменил, потерялась бы в ответе.
- Требование: [Запрос](../issues/05-research-и-объём.md#1-запрос)
- Риски и пробелы test-ов: второй замер порог взял, но слова о размере epic-а изменены после первого, на тех же восьми epic-ах. Независимым подтверждением он не служит.

## 3. Запись один раз, в самом конце

Code: `src/main/jira/research.ts:121-128` · key lines: 124, 125, 126

```ts
  // Triage keeps what its own model asked; what the Reader asks is of the text as it was read now.
  const triage = { ...before.triage, questions: [...questions, ...before.triage.questions.filter(({ flagged }) => flagged !== true)] }
  // Masked whole once more, by the settings of now.
  const scoping = await masker.masked<JiraScoping>(store, id, { ...before, read, goal, facts, quotes, suspicious, triage, research }, RESEARCH_FIELDS, check)
  same()
  store.saveScoping(id, base, scoping, scopingText(base.epic, scoping))
  scope.forget()
}
```

- Что делает: ещё раз проводит весь результат через Masking, проверяет, что выбор полей и настройки Masking прежние, и сохраняет его вместе со snapshot-ом, который читал Reader.
- Почему здесь: Ticket велит заменять `base.json` только после принятого ответа.
- Без него: token из ответа модели попал бы на диск, а результат по выключенному полю записался бы как действующий.
- Требование: [Запрос](../issues/05-research-и-объём.md#1-запрос)
- Риски и пробелы test-ов: Masking находит то, что знает: её правила здесь не менялись.

## 4. Три файла или ни одного

Code: `src/main/jira/store.ts:150-175` · key lines: 154, 157, 167

```ts
function writeTogether(writes: (move: Move) => void): void {
  const staged: { from: string; to: string }[] = []
  const undo: (() => void)[] = []
  try {
    writes((from, to) => void staged.push({ from, to }))
    for (const { from, to } of staged) {
      const before = bytesOf(to)
      moveWhenFree(from, to)
      undo.push(() => {
        if (before === undefined) return removeFile(to)
        writeFileSync(from, before)
        moveWhenFree(from, to)
      })
    }
  } catch (error) {
    for (const back of undo.toReversed()) {
      try {
        back()
      } catch (again) {
        console.warn(`[jira] a file of a result that could not be kept stays: ${codeOf(again) || 'unknown error'}`)
      }
    }
    for (const { from } of staged) removeFile(from)
    throw error
  }
}
```

- Что делает: сначала пишет все файлы рядом с их местом, потом ставит на место по одному. Если один не встал, остальные получают прежние байты.
- Почему здесь: сохранение результата живёт в `store.ts`. Файла нет в списке Ticket-а, об этом сказано в «Итог».
- Без него: полный диск или занятый файл оставил бы новую основу со старым разбором.
- Требование: [Запрос](../issues/05-research-и-объём.md#1-запрос)
- Риски и пробелы test-ов: если worfy или компьютер выключится между двумя переносами, файлы могут остаться от разных разборов, и этого ничто не покажет. Сказано в комментарии к функции: Ticket 06 сравнивает с `base.json`.

## 5. Предел времени и «Stop»

Code: `src/main/jira/run.ts:304-328` · key lines: 308, 315, 320, 323

```ts
  private async request({ work, stop: { signal } }: Run, prompt: string, options: Partial<OneShotOptions>, limitMs: number, onActivity: (text: string | null) => void): Promise<unknown> {
    const cwd = this.deps.runDir()
    mkdirSync(cwd, { recursive: true })
    const limit = new AbortController()
    const timer = setTimeout(() => limit.abort(), limitMs)
    try {
      const { structured } = await this.deps.oneShot(prompt, {
        cwd,
        readFolders: [cwd],
        ephemeral: true,
        model: MODEL,
        signal: AbortSignal.any([signal, limit.signal]),
        // Only the reads: the lines of Claude Code's own start and end say nothing about this work.
        onActivity: (text) => onActivity(CODE_TOOLS.some((tool) => text.startsWith(`${tool} `)) ? text : null),
        ...options,
      })
      if (limit.signal.aborted) throw new Error('too late')
      return structured
    } catch (error) {
      if (limit.signal.aborted && !signal.aborted) throw new Error(`The model gave no answer in ${limitMs === REQUEST_LIMIT_MS ? 'five' : limitMs / 60_000} minutes, so worfy stopped it. ${work.left}`, { cause: error })
      throw error
    } finally {
      clearTimeout(timer)
    }
  }
```

- Что делает: посылает запрос в пустой папке, без transcript, и останавливает его вместе с запуском или по пределу. Ответ, который пришёл после предела, не принимается.
- Почему здесь: ход запуска Triage и Research общий, поэтому он вынесен из `triage.ts`. Предел Research, 15 минут, задан в `research.ts`.
- Без него: модель, которая не слушает остановку, записала бы ответ, хотя человеку уже сказано, что его нет.
- Требование: [Запрос](../issues/05-research-и-объём.md#1-запрос)
- Риски и пробелы test-ов: в test-ах модель подставная. Остановку настоящего Claude Code проверяют test-ы `one-shot.ts`.

## 6. Прошлые изменения из git

Code: `src/main/jira/history.ts:84-90` · key lines: 85, 86, 88, 89

```ts
export async function pastChanges(folder: string, signal: AbortSignal, start: SpawnGit = spawn): Promise<PastChange[]> {
  const git = changesGitRunner('git', (command, args, options) => start(command, args, { ...options, signal, env: { ...options.env, GIT_NO_LAZY_FETCH: '1' } }))
  const { code, stdout } = await git(folder, LOG, { timeoutMs: GIT_LIMIT_MS, maxBytes: MAX_BYTES })
  // Stopped at a bound, git has no code, and what it printed holds. Any other end is a failure.
  if (signal.aborted || (code !== 0 && code !== null)) return []
  return rowsOf(stdout, code === 0)
}
```

- Что делает: запускает один `git log` с пределом числа изменений, времени и вывода. Остановленный на пределе вывод разбирается без последнего, неполного изменения; сбой и «Stop» дают пустую таблицу.
- Почему здесь: файл назван в Ticket-е. Запуск идёт через обёртку `src/main/changes/git.ts`, которая только читает; разбор уступает очередь по ADR-0116.
- Без него: модель брала бы диапазон на глаз, а большой репозиторий держал бы запуск без предела.
- Требование: [Объём](../issues/05-research-и-объём.md#3-объём)
- Риски и пробелы test-ов: первое изменение репозитория и край неполного (shallow) clone в таблицу не идут: у них нет предыдущего, и git считает добавленным всё. Test-ы и код различаются по именам файлов и папок. Необычная раскладка даст неточную долю test-ов.

## 7. Ровно один предложенный вариант

Code: `src/shared/jira/scoping.ts:228-244` · key lines: 236, 239, 242, 243

```ts
  const questions = answer.questions.flatMap((question): ScopingQuestion[] => {
    const words = said(question.text)
    if (words === '') return []
    const options = question.options.map(({ proposed, ...option }) => ({
      text: said(option.text),
      consequence: said(option.consequence),
      basis: said(option.basis),
      ...(proposed ? { proposed } : {}),
      actions: option.actions.flatMap(actionOf),
    }))
    const proposed = options.filter((option) => option.proposed === true)
    if (options.length > 0 && (proposed.length !== 1 || proposed[0]?.text === ''))
      throw new Error('The model did not answer in the form worfy asked for: each question has exactly one proposed answer.')
    // One answer is no choice.
    const choice = options.filter((option) => option.text !== '')
    return [{ title: said(question.title), text: words, why: said(question.why), where: said(question.where), about: keys(question.about), options: (choice.length < 2 ? [] : choice) as ScopingQuestion['options'] }]
  })
```

- Что делает: чистит тексты вопроса, оставляет только известные story и действия и отказывает ответу, где у вопроса с вариантами нет `proposed` или их два. Вариант без слов выпадает; если остался один, вопрос показан без вариантов.
- Почему здесь: файл назван в Ticket-е: здесь схема ответа и её разбор.
- Без него: доска Ticket-а 09 не знала бы, от какого состояния считать план.
- Требование: [Ответ по схеме](../issues/05-research-и-объём.md#2-ответ-по-схеме)
- Риски и пробелы test-ов: негодный `proposed` отклоняет весь ответ, и запрос нужно повторить. Так велит Ticket.

## 8. Верхняя граница вдвое, и никогда не одно число

Code: `src/shared/jira/scoping.ts:132-143` · key lines: 133, 136, 140

```ts
/** The upper bound of the lines is this many times what the model said: every miss of the trials was below the truth. A first value; the Tickets are not multiplied. */
export const LINES_UPPER_FACTOR = 2

/** The changed lines of source code the whole epic may take. */
export const linesShown = ({ low, high }: { low: number; high: number }): { low: number; high: number } => ({ low, high: high * LINES_UPPER_FACTOR })

const number = (value: number): string => value.toLocaleString('en-US')
/** Never one number: of two equal bounds the upper one is no bound. */
const span = ({ low, high }: { low: number; high: number }): string => (low === high ? `${number(low)} or more` : `${number(low)} to ${number(high)}`)

/** The two ranges of the epic in words. */
export const rangeText = ({ tickets, lines }: Pick<Research['epic'], 'tickets' | 'lines'>): string => `${span(tickets)} Tickets, ${span(linesShown(lines))} changed lines of source code`
```

- Что делает: умножает на 2 только верх строк и складывает оба диапазона в слова для экрана и `scoping.md`.
- Почему здесь: Ticket требует одного места для множителя. Все промахи trial-а были вниз.
- Без него: экран обещал бы меньше работы, чем выходило на законченных epic-ах.
- Требование: [Объём](../issues/05-research-и-объём.md#3-объём)
- Риски и пробелы test-ов: множитель — начальное значение по восьми epic-ам.

## 9. У story только класс

Code: `src/renderer/jira/ScopingPart.tsx:42-60` · key lines: 42, 46, 54

```tsx
      <Group name="Stories" about={CLASSES_TEXT}>
        {stories.map(({ key, title, size, after, empty, where, note }) => (
          <li key={key} className="w-jira-scoping__item">
            <p className="w-jira-scoping__head">
              <Chip variant="neutral" icon={null} label={`Class ${size}`} />
              <span className="w-mono">{key}</span>
              {title === '' ? null : <span>{title}</span>}
            </p>
            {note === '' ? null : <p>{note}</p>}
            <Details
              all={[
                after.length === 0 ? null : <>After {<Keys of={after} />}</>,
                empty ? 'Empty in Jira: only a title' : null,
                where === '' ? null : <span className="w-mono">{where}</span>,
              ]}
            />
          </li>
        ))}
      </Group>
```

- Что делает: рисует каждую story с классом, местом и тем, что идёт раньше. Что значат классы, сказано один раз над списком.
- Почему здесь: файл назван в Ticket-е. Тексты модели выводятся как текст, без Markdown и ссылок.
- Без него: число у story читалось бы как обещание, а такие диапазоны сошлись только у 17 story из 33.
- Требование: [Простой список](../issues/05-research-и-объём.md#4-простой-список-и-scopingmd)
- Риски и пробелы test-ов: число строк, которое модель напишет в замечании словами, запрещает только prompt; замер считает такие тексты.

## 10. Что сознательно не меняли

- Ответить на вопрос, запустить Research ещё раз и увидеть действия вариантов пока нельзя: это Ticket 09 (экран с ответами).
- Masking не тронута: её меняет другой Ticket. `JiraView.tsx` и список открытых epic-ов тоже прежние.
- Круг в порядке story не разрывается: простой список его выдерживает, доска Ticket-а 09 должна учесть.

## 11. Как проверено

- Четыре новых test-файла с `--repeats 9` — exit 0, вместе с test-timeout-scale 99 test-ов.
- Все test-ы Jira, link-access и test-timeout-scale, 21 файл, — exit 0, 613 test-ов.
- `pnpm typecheck` — exit 0; eslint изменённых файлов — exit 0.
- Все mutants красные: 51 первого раунда и 31 после review.
- Замер с моделью запускал Orchestrator: Ticket-ы внутри диапазона 13 из 16, строки 14 из 16, неожиданности 10 из 10.
- Script замера и команда `join` проверены ответом-заменителем, без модели.
- Снимки в обеих темах, ширина 620 и 1280, пять состояний.
- Не запускались: полный `pnpm test`, gate fast, e2e и Windows.

## Проверить себя

1. Research остановлен на пятнадцатой минуте, а модель всё-таки ответила. Что изменится на диске?
   - Ответ: ничего. Поздний ответ отбрасывается, а запись стоит только в конце, после принятого ответа.
   - Строки: `src/main/jira/run.ts:304-328`, `src/main/jira/research.ts:121-128`
2. Почему ответ модели проходит Masking, хотя запрос её уже прошёл?
   - Ответ: модель читает код Project-а сама и может вернуть из него секрет. Кроме того, человек мог сменить настройки Masking во время запуска.
   - Строки: `src/main/jira/research.ts:121-128`
3. Почему строки умножаются на 2 здесь, а не в prompt-е?
   - Ответ: множитель поправляет известный промах модели, он один и живёт в коде. На диске лежит то, что сказала модель, а удвоение делается при показе.
   - Строки: `src/shared/jira/scoping.ts:132-143`
