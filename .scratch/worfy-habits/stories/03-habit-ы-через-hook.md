# Code story — worfy-habits 03: Включённые Habit-ы доходят до модели вне текста владельца: hook `UserPromptSubmit` у Claude, developer-контекст у Codex

Kind: pr · Epic: worfy-habits · Ticket: 03 · PR: - · Language: ru

## 1. Что было не так

Хранилище Ticket-а 02 отдаёт включённые Habit-ы Project-а, но ни одна Session их не получала. Владелец решил
(ADR-0126, Amendment 2026-12-21): Habit-ы идут как `additionalContext` hook-а `UserPromptSubmit` у Claude, а текст
владельца не меняется нигде. У Codex поля для контекста на каждый turn нет, а его hook требует одобрения владельца.
Кроме того, `habits.json` читается без проверки текста: ручная правка или агент могли записать туда что угодно.

- Требование: [Что происходит](../issues/03-habit-ы-через-hook.md#что-происходит)

## 2. Общий шов: какие Habit-ы получает Session

Code: `src/main/agent/app-registry.ts:106-121` · key lines: 108, 109, 113, 115, 116

```ts
export function sessionHabitsOf(projects: () => readonly StoredProject[], store: Pick<HabitStore, 'list'>): SessionHabits {
  return (cwd) => {
    const project = projectForCwd(projects(), cwd)
    if (project === undefined) return []
    return store
      .list(project.id)
      .filter((habit) => habit.enabled)
      .slice(0, MAX_ENABLED)
      .filter((habit) => {
        const problem = habitTextProblem(habit.text)
        if (problem !== null) console.warn(`[habits] Habit ${habit.id} of Project ${project.id} is left out of the prompt: ${problem}`)
        return problem === null
      })
      .map((habit) => habit.text.trim())
  }
}
```

- Что делает: при каждом вызове ищет Project по `cwd` среди Project-ов, которые Machine знает сейчас; берёт первые 10
  включённых в порядке store и выбрасывает те, чей текст не прошёл бы проверку UI, со строкой log без текста.
- Почему здесь: Ticket называет `sessionHabitsOf` в `app-registry.ts` (п. 2 «Что делаем»): один шов, чтобы Claude и
  Codex получали одни и те же строки. Срез до фильтра — чтобы совпадать с `enabledFor` и chip-ом, который помечает
  Habit-ы после десятого «not sent: over 10»; это решение этого PR.
- Без него: Habit-ы убранного Project-а продолжали бы идти, а строка в 5000 знаков или многострочный текст из
  `habits.json` дошли бы до модели.
- Требование: [Что делаем, п. 2](../issues/03-habit-ы-через-hook.md#что-делаем)
- Риски и пробелы test-ов: если среди первых 10 есть отброшенный, 11-й валидный не подставляется — модель получит
  меньше 10. Test-а на этот случай нет.

## 3. Claude: callback hook `UserPromptSubmit`

Code: `src/main/vendors/claude/options.ts:604-618` · key lines: 606, 609, 614, 615

```ts
export function habitHooks(habits: () => readonly string[]): NonNullable<Options['hooks']> {
  const give = (input: HookInput): Promise<Record<string, unknown>> => {
    if (input.hook_event_name !== 'UserPromptSubmit' || input.agent_id !== undefined) return Promise.resolve({})
    let lines: readonly string[]
    try {
      lines = habits()
    } catch (error) {
      console.warn('[claude] the Habits could not be read for this prompt', error)
      return Promise.resolve({})
    }
    if (lines.length === 0) return Promise.resolve({})
    return Promise.resolve({ hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: lines.join('\n') } })
  }
  return { UserPromptSubmit: [{ hooks: [give] }] }
}
```

- Что делает: на каждый prompt главного потока читает Habit-ы и отдаёт их по одному на строку; prompt Subagent-а,
  пустой список и ошибка чтения — ответ `{}`, prompt идёт как без hook-а.
- Почему здесь: Ticket называет `options.ts` (п. 1 «Что делаем»), рядом с PreToolUse и cache hook-ами; перенесено из
  spike-а `origin/spike/habits-03-hook`.
- Без него: модель не получает Habit-ов ни в одной Claude Session.
- Требование: [Что делаем, п. 1](../issues/03-habit-ы-через-hook.md#что-делаем)
- Риски и пробелы test-ов: test-ы гоняют hook на fake agent; что настоящий Claude Code запускает его вместе с
  `stage-lines.mjs` и не запускает на `side_question` — ручная проверка Orchestrator-а.

## 4. Session читает Habit-ы на каждом prompt-е и маскирует их

Code: `src/main/agent/session.ts:1232-1234` · key lines: 1234

```ts
      // Read at each prompt, so a Habit turned on or off reaches the next message (worfy-habits ticket 03), and masked
      // as a message of the Session is: every text worfy gives the agent goes through agentText (worfy-prompt-privacy).
      ...(this.habitsOf === null ? {} : { habits: () => (this.habitsOf?.(this.cwd) ?? []).map((line) => this.agentText(line)) }),
```

- Что делает: каждый процесс Session-а получает не список, а функцию, которая читает Habit-ы заново и пропускает каждую
  строку через `agentText` — тот же Masking, что у сообщений Session-а.
- Почему здесь: Ticket называет `session.ts` и требует функцию, а не список (п. 1 «Что делаем»). Masking добавлен по
  вердикту REJECTED PR #3200, round 1: `docs/features/masking.md` обещает одну точку для всего текста, который worfy даёт
  агенту; здесь проходят оба Vendor-а.
- Без него: Habit, выключенный в живой Session, продолжал бы идти до перезапуска процесса; слово из собственного списка
  Project-а в Habit-е доходило бы до модели на каждом prompt-е.
- Требование: [Готово, когда, п. 2](../issues/03-habit-ы-через-hook.md#готово-когда)
- Риски и пробелы test-ов: строку о placeholder-ах (`MODEL_LINE`) Habit не добавляет — если замаскирован только Habit,
  модель видит placeholder без пояснения до первого замаскированного сообщения.

## 5. Codex: что сказано на старте

Code: `src/main/vendors/codex/session.ts:658-665` · key lines: 661, 662, 663

```ts
  habitsAtStart(resumed: boolean): string | null {
    const habits = this.habitsNow()
    const text = habits === null ? null : codexHabitsText(habits)
    this.habitsAtThread = text ?? (resumed ? null : codexHabitsText([]))
    this.habitsTold = resumed ? null : this.habitsAtThread
    if (habits === null || (habits.length === 0 && !resumed)) return null
    return text
  }
```

- Что делает: даёт текст Habit-ов для `developerInstructions` старта и запоминает, что тред знает. Новый тред без
  Habit-ов не получает ничего; resume получает список даже пустым и считается не знающим ничего, так что первый turn
  после resume сообщает список ещё раз. Ошибка чтения — без текста.
- Почему здесь: Ticket называет `codex/session.ts` (п. 3 «Что делаем»: `developerInstructions` при старте и resume).
  Пустой список на resume и повтор на первом turn-е — решения этого PR и вердикта round 1: в истории треда может лежать
  вставленный список позже инструкций.
- Без него: Codex Session не получала бы Habit-ов, а возобновлённый тред помнил бы выключенный Habit.
- Требование: [Что делаем, п. 3](../issues/03-habit-ы-через-hook.md#что-делаем)
- Риски и пробелы test-ов: каждая возобновлённая Codex Session получает строку «none apply now» и один inject на первом
  turn-е даже без Habit-ов.

## 6. Codex: `thread/inject_items` только при изменении

Code: `src/main/vendors/codex/session.ts:672-687` · key lines: 676, 678, 679, 681, 687

```ts
  private async tellHabits(): Promise<void> {
    const habits = this.habitsNow()
    if (habits === null) return
    const text = codexHabitsText(habits)
    if (text === this.habitsTold) return
    try {
      await this.request('thread/inject_items', { threadId: this.threadId, items: [developerItem(text)] })
      this.habitsTold = text
    } catch (error) {
      if (this.done || exitOf(error) !== null) throw error
      console.warn(`[codex] thread ${this.threadId} was not told its changed Habits: ${messageOf(error)}`)
    }
  }

  private async startTurn(input: UserInput[]): Promise<void> {
    await this.tellHabits()
```

- Что делает: перед каждым `turn/start` сравнивает текст списка с последним сказанным; отличается — одно
  developer-сообщение, совпадает — ничего. Отказ — строка log, turn всё равно начинается, следующий пробует снова.
- Почему здесь: п. 3 «Что делаем» (`thread/inject_items` перед `turn/start`, `session.ts:620`).
- Без него: Habit, включённый или выключенный в живой Codex Session, не доходил бы до модели до перезапуска.
- Требование: [Готово, когда, п. 8](../issues/03-habit-ы-через-hook.md#готово-когда)
- Риски и пробелы test-ов: принимает ли настоящий Codex 0.166.0 developer-элемент в этой форме — не проверено; отказ
  проверен на fake app-server (ошибка JSON-RPC: строка log, turn идёт с текстом владельца, следующий turn повторяет).
  Сообщение, направленное в идущий turn (`turn/steer`), и `/compact`, `/review` список не сообщают.

## 7. Codex: после компакции список сообщается снова

Code: `src/main/vendors/codex/session.ts:767-769` · key lines: 769

```ts
    // A compaction keeps the thread's developerInstructions and drops what inject_items added: the next turn tells
    // the Habits again when they differ from those of the start (worfy-habits ticket 03).
    if (notification.method === 'item/completed' && notification.params.item.type === 'contextCompaction') this.habitsTold = this.habitsAtThread
```

- Что делает: после компакции считает, что тред знает только список старта.
- Почему здесь: not recorded в Ticket-е; найдено при разборе сценариев этого PR: компакция Codex собирает историю
  заново из начального контекста и сообщений пользователя, вставленные developer-сообщения в неё не входят.
- Без него: после `/compact` или автокомпакции модель снова видела бы список старта, например выключенный Habit.
- Требование: [Что делаем, п. 3](../issues/03-habit-ы-через-hook.md#что-делаем)
- Риски и пробелы test-ов: поведение компакции Codex взято из устройства codex-rs, на настоящем Codex не проверено;
  если компакция сохранила бы вставку, повтор — одно лишнее сообщение.

## 8. Что сознательно не меняли

`src/main/vendors/codex/history.ts` — `thread/read` codex-rs rust-v0.166.0 пропускает сообщения с ролью не `user`,
так что developer-сообщение inject в историю не попадает. `src/shared/transcript/parse.ts` — только комментарий:
решение п. 4 «показать», причина — в [Итоге](../issues/03-habit-ы-через-hook.md#итог). Guard на `habits.json` вне
Autopilot — открытый вопрос Ticket-а, не в этом PR.

## 9. Как проверено

`node scripts/vitest-electron.mjs` по `habits-hook`, `habits-codex`, `agent-query-factory`, `app-registry-habits`,
`habits-store`, `codex-compat`, `codex-fake`, `transcript-hooks`, `masking-send`, `codex-session`, `codex-session-mcp`,
`integrations-codex`, `habits-chip`, `agent-options` — exit 0 (400 test-ов); `pnpm typecheck` — exit 0. Mutant-ы:
десять первого round-а и одиннадцать второго (без Masking, без `habits` в `sdkQueryFactory` и в fake-проводке,
`sharedRegistry` без Habit-ов, отказ inject бросает, resume считается сказанным, без `\p{Cf}`, фильтр до среза, без
trim, компакция всегда сбрасывает) — каждый роняет test.

## Проверить себя

### 1. Почему в Codex список Habit-ов несёт строку-заголовок, а у Claude — нет?

Ответ: у Codex прежний список остаётся в истории треда, и новый должен сказать, что заменяет его (а пустой — что не
действует ни один); у Claude контекст даётся заново на каждый prompt.

Строки: `src/main/vendors/codex/session.ts:179-182`

### 2. Владелец выключил Habit, потом в Codex Session прошла компакция. Что получит модель на следующем turn-е и почему?

Ответ: новый список через `thread/inject_items`: после компакции тред считается знающим только список старта, а он
отличается от текущего.

Строки: `src/main/vendors/codex/session.ts:767-769`

### 3. Почему Habit-ы убранного Project-а не идут, даже если Session уже запущена?

Ответ: Project ищется по `cwd` среди Project-ов, которые Machine знает в момент каждого prompt-а, а не один раз при
старте.

Строки: `src/main/agent/app-registry.ts:107-109`
