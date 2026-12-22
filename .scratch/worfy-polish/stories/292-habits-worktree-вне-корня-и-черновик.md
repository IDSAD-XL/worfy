# Code story — worfy-polish 292: Habits: Session в worktree вне корня Project-а их не получает; черновик пропадает и стирает набранное

Kind: pr · Epic: worfy-polish · Ticket: 292 · PR: - · Language: ru

## 1. Что было не так

Session в git worktree рядом с корнем Project-а Habit-ов не получала, а chip их считал. Черновик из «Don't ask this
again» пропадал молча, если chip-а его Project-а уже не было на странице, и стирал текст в «+ New habit». При 12
включённых store не давал даже поправить текст, а имя вида `‹EMAIL_1›` сохранялось в Habit.

- Требование: [Что происходит](../issues/292-habits-worktree-вне-корня-и-черновик.md#что-происходит)

## 2. Project по общей папке git

Code: `src/main/agent/app-registry.ts:91-101` · key lines: 94, 99

```ts
function projectOfFolder(projects: readonly StoredProject[], cwd: string): StoredProject | undefined {
  const holds = projectForCwd(projects, cwd)
  if (holds !== undefined) return holds
  const linked = projectForCwd(projects, claudeConfigKey(realpathOrSelf(cwd)))
  if (linked !== undefined) {
    projectOfWorktree.set(cwd, linked.id)
    return linked
  }
  const known = projectOfWorktree.get(cwd)
  return known === undefined ? undefined : projects.find((project) => project.id === known)
}
```

- Что делает: ищет Project, в корне которого лежит папка; не нашёл — Project, чьему репозиторию принадлежит этот worktree; нет и его файлов — Project, найденный для папки раньше, пока он в списке.
- Почему здесь: Ticket называет `app-registry.ts`; сюда за Habit-ами приходят оба Vendor-а. Читают они синхронно, поэтому связь берётся из файлов worktree, а не из вызова git.
- Без него: Session в worktree вне корня осталась бы без Habit-ов, а удаление worktree посреди Session выключало бы Masking.
- Требование: [Готово, когда](../issues/292-habits-worktree-вне-корня-и-черновик.md#готово-когда)
- Риски и пробелы test-ов: ту же функцию теперь спрашивает Masking, и сообщения такой Session тоже маскируются; Ticket этого не просил, но без этого Habit ушёл бы без маски. Память о папках живёт до рестарта worfy; продолжить Session в удалённой папке Resume не даёт. Остальные места, где Project ищут только по папке, не менялись.

## 3. Одно правило для сообщения и для числа на chip-е

Code: `src/shared/habits.ts:96-105` · key lines: 98, 100

```ts
export function messageHabits(habits: readonly Habit[]): MessageHabits {
  const enabled = habits.filter((habit) => habit.enabled)
  const result: MessageHabits = { sent: [], over: enabled.slice(MAX_ENABLED), refused: [] }
  for (const habit of enabled.slice(0, MAX_ENABLED)) {
    const problem = habitTextProblem(habit.text)
    if (problem === null) result.sent.push(habit)
    else result.refused.push({ habit, problem })
  }
  return result
}
```

- Что делает: делит включённые Habit-ы на те, что уйдут, лишние сверх 10 и те, чей текст негоден.
- Почему здесь: функция в `src/shared`, чтобы её спрашивали и main, и chip; Ticket требует, чтобы число равнялось тому, что получит сообщение.
- Без него: chip и main считали бы каждый по-своему, и Habit с негодным текстом снова вошёл бы в число.
- Требование: [Готово, когда](../issues/292-habits-worktree-вне-корня-и-черновик.md#готово-когда)
- Риски и пробелы test-ов: негодный Habit занимает место в первых десяти, как и раньше: одиннадцатый вместо него не уходит.

## 4. Предел отказывает только в лишнем

Code: `src/main/habits/store.ts:159-171` · key lines: 164

```ts
  private checkLimit(projectId: string, habit: Habit): void {
    if (!habit.enabled) return
    const projects = habit.scope === 'all' ? [...new Set([projectId, ...this.places.projectIds()])] : [projectId]
    for (const project of projects) {
      const enabled = this.list(project).filter((item) => item.enabled)
      if (enabled.length >= MAX_ENABLED && !enabled.some((item) => item.id === habit.id)) {
        const name = this.places.projectName?.(project) ?? project
        throw new Error(
          `A Session takes at most ${MAX_ENABLED} enabled Habits (its Project's and those of every Project), and Project "${name}" already has ${MAX_ENABLED} enabled: turn one off or remove it first.`,
        )
      }
    }
  }
```

- Что делает: отказывает, когда в Project-е уже 10 включённых и этот Habit не один из них.
- Почему здесь: Ticket называет `store.ts`; через эту проверку проходит каждая запись.
- Без него: при 12 включённых любая правка текста получала бы отказ.
- Требование: [Готово, когда](../issues/292-habits-worktree-вне-корня-и-черновик.md#готово-когда)
- Риски и пробелы test-ов: смена scope у включённого Habit-а тоже проходит, если нигде не прибавляет лишнего; отдельного test-а на это нет.

## 5. Имя Masking в тексте

Code: `src/shared/habits.ts:70-79` · key lines: 74

```ts
export function habitText(text: string): string {
  const problem = habitTextProblem(text)
  if (problem !== null) throw new Error(problem)
  // match(), not test(): PLACEHOLDER is a global pattern, and test() would keep its place between calls.
  const [placeholder] = text.match(PLACEHOLDER) ?? []
  if (placeholder !== undefined) {
    throw new Error(`${placeholder} is a name Masking gave to a value in one Session, and means nothing in another: write what it stands for instead.`)
  }
  return text.trim()
}
```

- Что делает: не даёт сохранить текст, в котором стоит placeholder Masking, и называет его в причине.
- Почему здесь: через `habitText` идут и новый Habit, и правка; pattern взят у Masking, как просит бриф.
- Без него: `‹EMAIL_1›` из одной Session попал бы в сообщения всех остальных, где он ничего не значит.
- Требование: [Готово, когда](../issues/292-habits-worktree-вне-корня-и-черновик.md#готово-когда)
- Риски и пробелы test-ов: отказ касается и текста, набранного руками; Habit, сохранённый с таким именем раньше, по-прежнему уходит.

## 6. Черновик ждёт и не стирает набранное

Code: `src/renderer/session/HabitsChip.tsx:183-192` · key lines: 185, 189

```tsx
  const openDraft = useEffectEvent((waiting: HabitDraftAsk) => {
    openedDraft.current = waiting.seq
    if (fresh.trim() === '' || fresh === waiting.text) takeDraft(waiting)
    openChange(true)
  })
  useEffect(() => {
    if (draft === null || !inView || draft.seq === openedDraft.current) return
    const frame = requestAnimationFrame(() => openDraft(draft))
    return () => cancelAnimationFrame(frame)
  }, [draft, inView])
```

- Что делает: открывает popover, когда показан Session view; кладёт черновик в поле, только если оно пустое.
- Почему здесь: Ticket называет `HabitsChip.tsx`: поле и его текст знает только chip.
- Без него: черновик снова заменил бы набранный текст или открылся бы поверх Canvas.
- Требование: [Готово, когда](../issues/292-habits-worktree-вне-корня-и-черновик.md#готово-когда)
- Риски и пробелы test-ов: черновики живут, пока открыто окно; вид строки «Use draft / Discard» в собранном приложении не снят.

## 7. Сообщение о черновике, которому некуда открыться

Code: `src/renderer/session/DontAskAgain.tsx:36-46` · key lines: 40, 44

```tsx
function tellWaiting(projectId: string, text: string, seq: number): void {
  const name = projectsNow()?.projects.find((project) => project.id === projectId)?.name
  const shown = text.length > TOAST_DRAFT_MAX ? `${text.slice(0, TOAST_DRAFT_MAX)}…` : text
  showToast({
    kind: 'action',
    key: habitDraftToast(seq),
    testId: 'habit-draft-waits',
    text: `The draft of your Habit is ready but not saved: “${shown}” It opens when you show a running Session of ${name === undefined ? 'its Project' : `the Project “${name}”`}.`,
    actions: [{ label: 'Discard draft', run: () => dropHabitDraft(seq) }],
  })
}
```

- Что делает: показывает toast с текстом черновика; он стоит, пока его не закроют или черновик не возьмёт поле.
- Почему здесь: Ticket называет `DontAskAgain.tsx`; кнопка к этому моменту может уже уйти со страницы, а toast виден в любом виде.
- Без него: владелец не узнал бы, что черновик готов и ждёт.
- Требование: [Готово, когда](../issues/292-habits-worktree-вне-корня-и-черновик.md#готово-когда)
- Риски и пробелы test-ов: длинный черновик в toast-е обрезан до 160 знаков; целиком он откроется в поле.

## 8. Что сознательно не меняли

- Как Habit-ы доходят до модели: hook у Claude, `developerInstructions` и `thread/inject_items` у Codex.
- Запрос черновика по-прежнему идёт мимо Masking: отказ стоит при сохранении.

## 9. Как проверено

- `node scripts/vitest-electron.mjs` с шестью файлами test-ов Habit-ов и `--repeats 9` — exit 0.
- Те же test-ы на коде `main` — exit 1.
- Test с настоящим `git worktree remove` между двумя сообщениями до правки — красный: второе ушло без маски.
- 20 mutant-ов (без поиска по git, без памяти о папке, без toast-а, замена набранного, негодный текст в числе и другие) — каждый красный.
- `pnpm lint` и `pnpm typecheck` — exit 0. gate fast не запускался: полный run — CI.

## Проверить себя

### 1. Почему связь worktree с репозиторием читается из файлов, а не спрашивается у git?
Ответ: Habit-ы читаются синхронно перед каждым сообщением, а вызов git асинхронный.
Строки: `src/main/agent/app-registry.ts:91-101`

### 2. При 10 включённых один испорчен руками, есть и одиннадцатый. Сколько получит сообщение?
Ответ: девять: первые десять берутся до проверки текста, и одиннадцатый место испорченного не занимает.
Строки: `src/shared/habits.ts:96-105`

### 3. Черновик пришёл, когда chip на странице, но показан Canvas. Что будет?
Ответ: popover не откроется, пока не показан Session view; черновик ждёт.
Строки: `src/renderer/session/HabitsChip.tsx:183-192`
