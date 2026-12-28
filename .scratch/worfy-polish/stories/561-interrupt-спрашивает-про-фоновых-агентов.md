# Code story — worfy-polish 561: Interrupt спрашивает, когда работают фоновые агенты

Kind: pr · Epic: worfy-polish · Ticket: 561 · PR: - · Language: ru

## 1. Что было не так

Interrupt во время turn-а убивает и фоновые задачи Session: агентов и команды. Кнопка об этом не говорила, поэтому один
щелчок мог стоить часов их работы. Владелец решил: спрашивать, но только когда в фоне кто-то работает.

- Требование: [Что делаем](../issues/561-interrupt-спрашивает-про-фоновых-агентов.md#что-делаем)

## 2. Одно правило для всех кнопок

Code: `src/renderer/session/useInterruptQuestion.tsx:36-50` · key lines: 45, 47, 48

```tsx
export function useInterruptQuestion(sessionId: string | null, turn: boolean): { ask: AskToInterrupt; question: ReactNode } {
  const [asked, setAsked] = useState<Asked | null>(null)
  const asking = useRef(false)
  if (asked !== null && (!turn || asked.sessionId !== sessionId)) setAsked(null)

  const ask: AskToInterrupt = (action, act) => {
    if (sessionId === null || asking.current) return
    asking.current = true
    // An ask that failed leaves what the events told; the action itself says what is wrong with the Session.
    void loadControls(sessionId).then(() => {
      asking.current = false
      if (workOf(tasksOf(sessionId), vendorSubagentsAtWork(sessionId)).items.length === 0) act(sessionId, 0)
      else setAsked({ sessionId, action, act })
    })
  }
```

- Что делает: на щелчок спрашивает main, кто работает в фоне. Никто — действие идёт сразу; кто-то есть — открывается окно.
  Второй щелчок до ответа main ничего не добавляет. Turn кончился — окно закрывается.
- Почему здесь: Ticket требует одного правила для поля ввода, шапки, Session Node, тихого turn-а, Product Session и чата
  Orchestrator-а; каждая из этих кнопок зовёт `ask`.
- Без него: у каждой кнопки было бы своё условие, и любая забытая обрывала бы агентов молча.
- Требование: [Что делаем, п. 1–4](../issues/561-interrupt-спрашивает-про-фоновых-агентов.md#что-делаем)
- Риски и пробелы test-ов: Interrupt теперь ждёт ответа main на `agent.controls`. Сколько это длится на Linked machine с
  медленной связью, не измерено.

## 3. Число верно и сразу после перезапуска окна

Code: `src/renderer/session/store.ts:736-753` · key lines: 737, 750

```ts
async function askControls(sessionId: string): Promise<boolean> {
  const tasksBefore = tasksOf(sessionId)
  const result = await invoke('agent.controls', { sessionId })
  if (!result.ok) {
    console.error(`agent.controls ${sessionId} failed:`, result.error)
    return false
  }
  const { queue, settings, quietSince, backgroundTasks } = result.value
  update(sessionId, (log) => ({
    ...log,
    queue: log.queue ?? queue,
    settings: log.settings ?? settings,
    quietSince: log.quietSince !== undefined ? log.quietSince : quietSince,
    // Main's answer replaces a list kept from before the ask: Interrupt decides by it (useInterruptQuestion.tsx).
    ...(backgroundTasks !== undefined && log.backgroundTasks === tasksBefore ? { backgroundTasks } : {}),
  }))
  return true
}
```

- Что делает: ответ main заменяет список, который окно помнило до вопроса. Если за время вопроса пришло событие
  `background_tasks`, остаётся оно: оно новее. Ответ без поля (старый worfy) не меняет ничего.
- Почему здесь: `agent.controls` уже отдаёт то, что окно не застало в событиях: очередь, настройки, время тишины. Список
  задач добавлен туда же необязательным полем.
- Без него: только что загруженное окно не знало бы о задачах до первого нового события, и Interrupt прошёл бы без вопроса.
- Требование: [Готово, когда](../issues/561-interrupt-спрашивает-про-фоновых-агентов.md#готово-когда)
- Риски и пробелы test-ов: старый worfy в test-е — это ответ без поля, а не настоящая старая сборка на другой машине.

## 4. Что считается работой в фоне

Code: `src/renderer/session/background-work.ts:24-29` · key lines: 26, 28

```ts
export function workOf(tasks: readonly BackgroundTask[] | undefined, subagents: readonly SubagentInfo[]): BackgroundWork {
  if (tasks !== undefined && tasks.length > 0) {
    return { sure: true, items: tasks.map((task) => ({ id: task.taskId, kind: KIND_OF_TASK[task.taskType ?? ''] ?? 'other task', name: task.description })) }
  }
  return { sure: false, items: subagents.map((info) => ({ id: info.id, kind: 'agent', name: info.description ?? info.name ?? subagentTypeLabel(info.subagentType) })) }
}
```

- Что делает: берёт задачи, которые назвал main; тогда окно пишет «stops». Если задач нет, берёт работающих Subagent-ов
  Codex, и окно пишет «may stop».
- Почему здесь: Codex не шлёт списка задач, и что его Interrupt делает с Subagent-ами, неизвестно; слова «may stop»
  заданы Ticket-ом.
- Без него: Session Codex с работающими Subagent-ами обрывалась бы без вопроса.
- Требование: [Что делаем, п. 5 и 6](../issues/561-interrupt-спрашивает-про-фоновых-агентов.md#что-делаем)
- Риски и пробелы test-ов: дерево Subagent-ов Codex берётся то, что уже прочитал Canvas или Session view. Пока его никто
  не прочитал, вопроса нет. С настоящим Codex не проверено.

## 5. Restart завершает столько задач, на сколько согласился человек

Code: `src/main/agent/session.ts:1341-1349` · key lines: 1345, 1346

```ts
  async restart(endTasks = 0): Promise<RestartAnswer> {
    this.assertOpen()
    if (this.launch.unattended) throw new Error('An unattended Session is not restarted by hand: its run decides')
    if (this.halted) throw new Error('This Session was stopped: a Restart would start a second process on its conversation')
    if (this.liveTaskList.length > endTasks) return { restarted: false, reason: restartWouldEndTasks(this.liveTaskList.length) }
    if (await this.restartProcess({ endTasks })) return { restarted: true, reason: null }
    // A task started while the turn was ending kept the process: the turn stays interrupted, as after an Interrupt.
    return { restarted: false, reason: restartWouldEndTasks(this.liveTaskList.length) }
  }
```

- Что делает: `endTasks` — число задач, которое человек видел в окне. Живых задач больше — Restart отказывает и называет
  новое число.
- Почему здесь: Ticket относит к правилу и Restart тихого turn-а. Раньше он при живых задачах только отказывал, поэтому
  ответ «да» должен был дойти до main.
- Без него: после «да» в окне Restart всё равно отказал бы.
- Требование: [Что делаем, п. 4](../issues/561-interrupt-спрашивает-про-фоновых-агентов.md#что-делаем)
- Риски и пробелы test-ов: сравнивается число, а не сами задачи: если одна кончилась и началась другая, Restart пройдёт.
  Так же устроен Close. Модель в чате Assistant-а это поле задать не может, `src/main/assistant/calls/yes.ts`.

## 6. Test: окно только что загрузилось

Code: `test/unit/interrupt-question.test.tsx:97-108` · key lines: 98, 101, 104

```tsx
  it('a window that has just loaded, with no event yet, asks with the tasks main lists; the focus is on Keep working', async () => {
    listed = [task('a', 'local_agent', 'Fix the login'), task('b', 'local_agent', 'Review the login'), task('c', 'local_bash', 'pnpm test')]
    const { done, press } = await mount()
    await press()
    expect(said()).toBe('2 agents and 1 command work in the background. Interrupt stops them too:')
    expect(names()).toEqual(['Fix the login', 'Review the login', 'pnpm test'])
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Keep working' }))
    expect(done).not.toHaveBeenCalled()
    await answer('interrupt-question-confirm')
    expect(done).toHaveBeenCalledExactlyOnceWith(SESSION, 3)
  })

```

- Что делает: событий ещё не было, задачи знает только main. Окно называет их, фокус стоит на `Keep working`, до ответа
  ничего не ушло, а после «да» действие ушло один раз с числом 3.
- Почему здесь: это четвёртый пункт «Готово, когда».
- Без него: вопрос по одним событиям прошёл бы остальные test-ы, а после перезапуска окна молчал бы.
- Требование: [Готово, когда](../issues/561-interrupt-спрашивает-про-фоновых-агентов.md#готово-когда)
- Риски и пробелы test-ов: здесь main подменён; что настоящая Session отдаёт свой список, проверяют
  `test/contract/agent-session.test.ts` и `test/contract/agent-controls.test.ts`.

## 7. Что сознательно не меняли

Force stop у Autopilot спрашивает своим окном, как раньше. Interrupt, который предлагает чат Assistant-а, идёт через его
собственную карточку и фоновых агентов не называет. `perTaskStopAffordance` не включён: ADR-0050 в силе.

## 8. Как проверено

Test-ы затронутых модулей — exit 0, 611 test-ов в 13 файлах. `types.sh`, eslint по изменённым файлам и
`check-feature-docs` — exit 0. Одиннадцать намеренных поломок кода test-ы ловят; одну сначала не поймали, для неё
добавлен test про два щелчка подряд. Окно снято в светлой и тёмной теме: это разметка из test-а в headless Chrome.
Настоящее приложение, e2e и полный gate не запускались.

## Проверить себя

1. Окно открыто, в нём три задачи. Человек нажал Restart, а за это время началась четвёртая. Что будет?
   - Ответ: Restart откажет и назовёт новое число: живых задач больше, чем то, на которое человек согласился.
   - Строки: `src/main/agent/session.ts:1341-1349`
2. Почему ответ main не всегда заменяет список задач в окне?
   - Ответ: если за время вопроса пришло событие `background_tasks`, оно новее ответа, и остаётся оно.
   - Строки: `src/renderer/session/store.ts:736-753`
3. Почему для Codex окно пишет «may stop», а не «stops»?
   - Ответ: Codex не называет фоновых задач, список взят из дерева Subagent-ов, а что с ними делает его Interrupt, неизвестно.
   - Строки: `src/renderer/session/background-work.ts:24-29`
