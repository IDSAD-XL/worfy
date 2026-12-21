# Code story — worfy-habits 07: «Больше не спрашивай такое»: Habit из вопроса агента

Kind: pr · Epic: worfy-habits · Ticket: 07 · PR: - · Language: ru

## 1. Что было не так

Владелец видит «тупую» остановку агента — вопрос на карточке AskUserQuestion или текстом в конце хода, — но завести из
неё Habit можно только руками в chip-е у поля ввода (Ticket 06), сформулировав фразу самому. Эксперимент Ticket-а 01
показал, что работает только конкретная фраза (ситуация и действие), а общая — нет.

- Требование: [Что происходит](../issues/07-habit-в-момент-остановки.md#что-происходит)

## 2. Prompt просит одну конкретную фразу

Code: `src/main/habits/propose.ts:78-100` · key lines: 86, 87, 91

```ts
export function proposePrompt(input: ProposeInput): string {
  const answer = input.answer == null ? '' : input.answer.trim()
  const context = input.context == null ? '' : input.context.trim()
  return [
    'The coding agent of the user stopped and asked the question below. The user wants it never to stop on this again.',
    'Write the one instruction the user would add to every message so that the agent goes on without asking next time.',
    '',
    'Rules:',
    `- One line, in the imperative, at most ${HABIT_TEXT_MAX} characters.`,
    '- Name the situation and the action: "If <the situation of the question>, <the action> and go on without asking."',
    answer === ''
      ? '- Take the situation from the question, and the action the question offers as the way to go on.'
      : '- Take the situation from the question and the action from the user\'s answer.',
    '- Be specific to this situation: never a general permission such as "all local actions are safe".',
    '- Write in the language of the question. No quotes, no preamble, nothing but the instruction.',
    '',
    // The end of the message: the part next to the question says what it is about.
    ...(context === '' ? [] : ['What the agent said before the question:', context.length > CONTEXT_MAX ? `…${context.slice(-CONTEXT_MAX)}` : context, '']),
    'Question:',
    cut(input.question.trim(), QUESTION_MAX),
    ...(answer === '' ? [] : ['', "User's answer:", cut(answer, ANSWER_MAX)]),
  ].join('\n')
}
```

- Что делает: собирает prompt one-shot вызова: одна строка в повелительном наклонении, не длиннее 120 знаков, «If <ситуация>, <действие> and go on without asking.», без общих разрешений; ситуация — из вопроса (и текста сообщения над ним), действие — из ответа владельца, если он есть.
- Почему здесь: Ticket называет `src/main/habits/propose.ts` в «Где в коде». Правила — из эксперимента (`evals-history/habits-2026-12/report.md`, ADR-0126): конкретная фраза дала 5 из 5, общая — 2 из 20; бриф требует закрепить ключевые правила prompt-а test-ом.
- Без него: модель предлагала бы общие правила вида «локальные действия безопасны», которые не снимают остановку.
- Требование: [Что делаем, п. 2](../issues/07-habit-в-момент-остановки.md#что-делаем)
- Риски и пробелы test-ов: test закрепляет текст правил, а не качество ответа Haiku: настоящий вызов модели в test-ах не делается, фраза из живого вызова не проверялась.

## 3. Ответ длиннее 120 знаков не режется

Code: `src/main/habits/propose.ts:108-113` · key lines: 112

```ts
function modelDraft(structured: unknown): HabitDraft | null {
  const habit = typeof structured === 'object' && structured !== null ? (structured as { habit?: unknown }).habit : undefined
  if (typeof habit !== 'string') return null
  const text = habit.trim()
  return habitTextProblem(text) === null ? { text, from: 'model' } : null
}
```

- Что делает: принимает ответ модели как черновик, только если `habitTextProblem` хранилища его пропускает: одна строка, от 3 до 120 code point-ов. Иначе — `null`, и черновиком становится текст вопроса.
- Почему здесь: п. 2 «Что делаем»: «ответ длиннее или многострочный — обрезка не делается, предлагается текст вопроса как черновик». Та же проверка, что у хранилища, поэтому граница 120 считается одинаково.
- Без него: в поле попадала бы фраза, которую хранилище всё равно отвергнет, или обрезанная посреди слова.
- Требование: [Готово, когда, п. 1](../issues/07-habit-в-момент-остановки.md#готово-когда)
- Риски и пробелы test-ов: mutant без проверки 120 краснит `habits-propose.test.ts`.

## 4. Вызов: Haiku, без tools, с пределом времени

Code: `src/main/habits/propose.ts:128-138` · key lines: 131, 134, 137

```ts
  try {
    const cwd = deps.runDir()
    mkdirSync(cwd, { recursive: true })
    const request = deps.oneShot(proposePrompt(input), { cwd, model: deps.model, ephemeral: true, readOnlyTools: [], outputSchema: PROPOSE_SCHEMA, signal: stop.signal })
    // The request's own failure after the time limit has nobody to tell.
    request.catch(() => undefined)
    const answer = await Promise.race([request, late])
    return modelDraft(answer.structured) ?? fallback
  } catch (error) {
    deps.log?.(`habits: the draft of a Habit fell back to the question: ${error instanceof Error ? error.message : String(error)}`)
    return fallback
```

- Что делает: один one-shot запрос в папке worfy вне Project-ов, на модели из deps (Haiku по id), без tools и без transcript-а; ошибка вызова или ответ позже `PROPOSE_TIMEOUT_MS` (минута) дают черновик из вопроса и строку в log, без исключения.
- Почему здесь: бриф: самая дешёвая модель через существующий one-shot; Codex или ошибка вызова — черновик из вопроса, без падения. У `OneShotOptions` не было модели: добавлено поле `model`, Claude driver передаёт его как модель запроса (`src/main/vendors/claude/one-shot.ts:219`). Предел времени добавлен на самопроверке: без него кнопка висела бы в «Drafting…», если Claude Code не отвечает.
- Без него: упавший или зависший запрос оставлял бы владельца без черновика.
- Требование: [Готово, когда, п. 1](../issues/07-habit-в-момент-остановки.md#готово-когда)
- Риски и пробелы test-ов: one-shot в test-ах поддельный; что Claude Code действительно запускается на Haiku, проверено только по options запроса (`settings.model`), не живым вызовом.

## 5. Какое сообщение спрашивает

Code: `src/renderer/session/asking.ts:33-46` · key lines: 40, 44, 45

```ts
export function askingKey(items: readonly TranscriptItem[]): string | null {
  let at = items.length - 1
  const skipHooks = (): void => {
    while (at >= 0 && items[at]?.kind === 'hook') at -= 1
  }
  skipHooks()
  const end = items[at]
  if (end?.kind !== 'result' || end.event.interrupted || end.event.isError) return null
  at -= 1
  skipHooks()
  const message = items[at]
  if (message?.kind !== 'text' || message.synthetic || message.streaming) return null
  return trailingQuestion(message.text) === null ? null : message.key
}
```

- Что делает: находит последнее сообщение агента, после которого ход закончился (не прерван, без ошибки) и больше ничего не было, кроме строк hook-ов; его последний абзац кончается «?». Только у этой строки Transcript рисует действие.
- Почему здесь: п. 1 «Что делаем»: действие на последнем сообщении, если ход закончился вопросом и Session ждёт владельца. Отдельный файл рядом с `fold.ts`, чтобы правило читалось test-ом без render-а; `Transcript.tsx` только вызывает его.
- Без него: действие висело бы на каждом сообщении с «?» или на сообщении, на которое владелец уже ответил.
- Требование: [Готово, когда, п. 2](../issues/07-habit-в-момент-остановки.md#готово-когда)
- Риски и пробелы test-ов: вопрос без «?» в конце (например, «Скажи, продолжать.») не распознаётся — так задано Ticket-ом.

## 6. Где действие не показывается

Code: `src/renderer/session/DontAskAgain.tsx:34-38` · key lines: 38

```tsx
export function DontAskAgain({ projectId, question, answer = null, context = null }: DontAskAgainProps) {
  const product = useContext(ProductSessionContext)
  const chip = useHabitChipOf(projectId)
  const [drafting, setDrafting] = useState(false)
  if (product || !chip || projectId == null || windowMachine() !== null || question.trim() === '') return null
```

- Что делает: кнопка «Don't ask this again» есть, только если на странице есть chip того же Project-а; не в чате Product Session и не в окне Linked machine.
- Почему здесь: бриф: никогда в окне Linked machine и в Product Session; черновик открывается в popover-е chip-а Ticket-а 06, второй редактор не строится. Без chip-а открыть черновик негде.
- Без него: в Product Session кнопка появлялась бы, пока Session view держит chip того же Project-а, а без chip-а нажатие ничего бы не открыло.
- Требование: [Что делаем, п. 3](../issues/07-habit-в-момент-остановки.md#что-делаем)
- Риски и пробелы test-ов: окно Linked machine проверено через mock `windowMachine()`.

## 7. Черновик попадает в поле, но не сохраняется

Code: `src/renderer/session/HabitsChip.tsx:156-170` · key lines: 160, 161, 162

```tsx
  // A draft from a question of the agent (ticket 07) for this chip's Project: into the new Habit's field, not saved.
  const draft = useHabitAsks((state) => state.draft)
  const seenDraft = useRef(draft?.seq ?? 0)
  const openDraft = useEffectEvent((text: string) => {
    setFresh(text)
    source.current = 'question'
    openChange(true)
  })
  useEffect(() => {
    if (draft === null || draft.seq === seenDraft.current) return
    seenDraft.current = draft.seq
    if (draft.projectId !== projectId) return
    const frame = requestAnimationFrame(() => openDraft(draft.text))
    return () => cancelAnimationFrame(frame)
  }, [draft, projectId])
```

- Что делает: chip своего Project-а кладёт черновик в поле «+ New habit», помечает источник `question` и открывает popover. Сохраняет только Enter владельца — тем же `add()`, что и набранный текст; область — этот Project.
- Почему здесь: п. 3 «Что делаем»: «сохраняет только владелец», источник — `question`. Счётчик `seq` в `habits-asks.ts` не даёт chip-у, смонтированному позже, открыть старый черновик.
- Без него: черновик пришлось бы открывать во втором редакторе или сохранять без согласия владельца.
- Требование: [Готово, когда, п. 3](../issues/07-habit-в-момент-остановки.md#готово-когда)
- Риски и пробелы test-ов: mutant «сохранить без нажатия» краснит три test-а `habits-dont-ask.test.tsx`. Если владелец закрыл popover с черновиком, а потом выделил всё и набрал другой текст поверх, источник останется `question` — test этого не проверяет.

## 8. Что сознательно не меняли

- Composer bar: ничего нового на панели поля ввода; кнопка стоит в строке сообщения и на карточке вопроса (бриф: e2e
  раскладки поля ввода в CI).
- Vendor Session-а: черновик всегда идёт через one-shot Claude Code, у Codex one-shot-а нет.

## 9. Как проверено

- `node scripts/vitest-electron.mjs test/contract/habits-propose.test.ts test/unit/habits-dont-ask.test.tsx` — exit 0.
- 47 файлов test-ов затронутых модулей — exit 0.
- `gate fast` — exit 0 (`[gate] green (fast)`).
- Mutants: без проверки 120, действие на сообщении без вопроса, сохранение без нажатия, без предела времени — каждый
  краснит test.

## Проверить себя

### 1. Почему ответ модели длиннее 120 знаков не обрезается до 120?
Ответ: обрезанная фраза теряет действие или ситуацию; Ticket велит в таком случае дать черновиком сам вопрос, который владелец сократит.
Строки: `src/main/habits/propose.ts:108-113`

### 2. Почему кнопка не показывается, когда на странице нет chip-а того же Project-а?
Ответ: черновик открывается только в popover-е chip-а; без него нажатию некуда положить черновик, а второй редактор не строится.
Строки: `src/renderer/session/DontAskAgain.tsx:34-38`

### 3. Почему действие пропадает, как только владелец отправил сообщение?
Ответ: после сообщения владельца последним элементом становится prompt, а не конец хода, и `askingKey` возвращает null — Session уже не ждёт ответа на вопрос.
Строки: `src/renderer/session/asking.ts:33-46`
