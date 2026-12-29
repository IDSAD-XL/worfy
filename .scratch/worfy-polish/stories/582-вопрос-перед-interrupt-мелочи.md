# Code story — worfy-polish 582: Вопрос перед Interrupt: везде, быстро и верными словами

Kind: pr · Epic: worfy-polish · Ticket: 582 · PR: - · Language: ru

## 1. Что было не так

После ticket-а 561 Interrupt спрашивает, когда в фоне работают агенты, но не везде: карточка чата Assistant-а числа не называла,
зависшая Linked machine держала кнопку без знака до 30 секунд, строка тихого turn-а предлагала Restart там, где его отклонят, заголовок всегда
говорил о turn-е, а предупреждение о памяти после Interrupt и «go on» не возвращалось.

- Требование: [Что случилось](../issues/582-вопрос-перед-interrupt-мелочи.md#что-случилось)

## 2. Чат Assistant-а: спрашивает сам обработчик

Code: `src/main/ipc/agent.ts:480-487` · key lines: 483, 485

```ts
    defineHandler(agentInterrupt, async ({ sessionId, endTasks }) => {
      const session = registry().get(sessionId)
      const tasks = session.backgroundTasks().length
      if (session.interruptible && endTasks !== undefined && tasks > endTasks) throw new Error(tasksWouldEnd(tasks, INTERRUPT_ENDS))
      // Told before the turn ends, as each input is; a press that finds no turn interrupts nothing (worfy-polish ticket 443).
      if (session.interruptible) registry().noteInput(sessionId, 'interrupted the turn')
      return { interrupted: await session.interrupt() }
    }),
```

- Что делает: вызов с `endTasks` отклоняется, пока живых фоновых задач больше этого числа. Без поля turn останавливается, как раньше.
- Почему здесь: Ticket: карточка называет число, «как `agent.close`»; тот тоже отказывает словами `tasksWouldEnd`, а карточка превращает их в вопрос.
- Без него: второй Accept не понадобился бы: turn и агенты в фоне остановились бы без слова о них.
- Требование: [Что делаем, п. 1](../issues/582-вопрос-перед-interrupt-мелочи.md#что-делаем)
- Риски и пробелы test-ов: сравнивается число, а не сами задачи, как и у Close. Старый worfy на Linked machine поля не знает и остановит без вопроса.

## 3. Чат всегда говорит, что согласия ещё нет

Code: `src/main/assistant/calls/yes.ts:15-16` · key lines: 16

```ts
  // Without the field the handler takes the call for one of a window, which has asked already.
  'agent.interrupt': { endTasks: 0 },
```

- Что делает: к каждому Interrupt из чата worfy сам подставляет `endTasks: 0`, а число, которое написала модель, выбрасывает.
- Почему здесь: в этой таблице стоят все поля, которыми человек соглашается; рядом так же устроены Close и Restart.
- Без него: вызов из чата выглядел бы как вызов окна, которое уже спросило, и вопроса не было бы.
- Требование: [Что делаем, п. 1](../issues/582-вопрос-перед-interrupt-мелочи.md#что-делаем)
- Риски и пробелы test-ов: проверено на картах с подставным обработчиком и отдельно на настоящей Session с подставным списком задач.

## 4. Две секунды, потом вопрос с тем, что известно

Code: `src/renderer/session/useInterruptQuestion.tsx:52-66` · key lines: 57, 60, 65

```tsx
    let waits = true
    const decide = (silent: boolean): void => {
      waits = false
      clearTimeout(timer)
      asking.current = false
      if (!silent && workOf(tasksOf(sessionId), vendorSubagentsAtWork(sessionId)).items.length === 0) act(sessionId, 0)
      else setAsked({ sessionId, action, act, silent })
    }
    const timer = setTimeout(() => decide(true), ANSWER_WAIT_MS)
    void loadControls(sessionId).then((answered) => {
      // An ask that failed leaves what the events told; the action itself says what is wrong with the Session.
      if (waits) decide(false)
      // An older worfy answers without the tasks: what works is as unknown as before.
      else if (answered && saysTasks(sessionId)) setAsked((now) => (now?.sessionId === sessionId ? { ...now, silent: false } : now))
    })
```

- Что делает: первым решает либо ответ main, либо таймер. По таймеру окно открывается всегда, даже если ни о каких задачах не известно. Поздний ответ снимает слова «does not answer», только если в нём названы задачи: старый worfy их не называет, и «Nothing works» было бы неправдой.
- Почему здесь: через этот hook идут все кнопки, которые прерывают turn.
- Без него: зависшая Linked machine держала бы кнопку без единого знака до 30 секунд.
- Требование: [Что делаем, п. 2](../issues/582-вопрос-перед-interrupt-мелочи.md#что-делаем)
- Риски и пробелы test-ов: зависшая машина в test-е — задержанный ответ. Сам Interrupt после «да» на такой машине ждёт столько же, сколько раньше.

## 5. Заголовок по делу

Code: `src/renderer/session/InterruptQuestion.tsx:45-49` · key lines: 47, 48

```tsx
function titleOf(action: InterruptAction, turn: boolean, { items, sure }: BackgroundWork): string {
  if (action === 'Restart') return 'Restart the agent?'
  if (!turn && items.length > 0) return 'Interrupt the background tasks?'
  return items.length > 0 && sure ? 'Interrupt the turn and the background tasks?' : 'Interrupt the turn?'
}
```

- Что делает: называет turn, фоновые задачи или то и другое. Для Codex, где судьба Subagent-ов неизвестна, обещает только turn.
- Почему здесь: Ticket: «ход, задачи или то и другое».
- Без него: предупреждение о памяти спрашивало бы «Interrupt the turn?» о Session, у которой turn не идёт.
- Требование: [Что делаем, п. 4](../issues/582-вопрос-перед-interrupt-мелочи.md#что-делаем)
- Риски и пробелы test-ов: идёт ли turn, окно знает из события `state` и из `agent.controls`; пока не сказано, считается, что идёт.

## 6. Restart только там, где его примут

Code: `src/renderer/session/store.ts:786-788` · key lines: 787

```ts
export function useRestarts(sessionId: string | null): boolean {
  return useSession(sessionId, (log) => (log?.restarts === 'without-tasks' ? (log.backgroundTasks ?? []).length === 0 : log?.restarts !== false))
}
```

- Что делает: `restarts` из ответа main решает, есть ли кнопка. `without-tasks` — старый worfy: он не знает согласия и отказывает, пока жива хоть одна задача.
- Почему здесь: ответ `agent.controls` уже приносит в store то, что окно не застало в событиях.
- Без него: строка тихого turn-а предлагала бы Restart, который main отклонит.
- Требование: [Что делаем, п. 3](../issues/582-вопрос-перед-interrupt-мелочи.md#что-делаем)
- Риски и пробелы test-ов: Session без человека на старом worfy без фоновых задач кнопку сохраняет: старая сторона об этом не говорит.

## 7. Interrupt снимает предупреждение о памяти

Code: `src/main/diagnostics/memory-watch.ts:284-286` · key lines: 285

```ts
  interrupted(sessionId: string): void {
    if (this.warningValue?.sessionId === sessionId) this.tell(null)
  }
```

- Что делает: предупреждение об этой Session уходит сразу. `tell` запоминает время, и пять минут та же Session не называется снова.
- Почему здесь: пауза в пять минут (`AGAIN_MS`) уже была в этом файле; Ticket просит именно её.
- Без него: человек нажал Interrupt и написал «go on»: память занята, предупреждение то же самое, и закрытый toast не вернулся бы.
- Требование: [Что делаем, п. 5](../issues/582-вопрос-перед-interrupt-мелочи.md#что-делаем)
- Риски и пробелы test-ов: если доступно меньше 7,5 % памяти, новое предупреждение придёт раньше: так было и до этого.

## 8. Что сознательно не меняли

Interrupt из окна по-прежнему идёт без числа: окно уже спросило. Restart из чата Assistant-а при живых задачах отказывает, как раньше.
Предел ожидания самого вызова на Linked machine остался прежним.

## 9. Как проверено

Сначала test-ы на все пять пунктов были красными на старом коде: 15 штук. Ещё один, про поздний ответ старого worfy, добавлен после review. Теперь 59 затронутых файлов test-ов, `types.sh`, eslint по изменённым
файлам и `check-feature-docs` — exit 0; изменённые test-ы прошли по девять повторов. Двадцать намеренных поломок test-ы ловят; пять из них сначала не поймали (одну нашёл сам, четыре — review), для них
добавлены test-ы. Окно снято в обеих темах из test-а в headless Chrome. Настоящее приложение, e2e и полный gate не запускались.

## Проверить себя

1. Почему main не отказывает, когда `agent.interrupt` пришёл без `endTasks`, а задачи живы?
   - Ответ: так зовёт окно, которое уже спросило человека, или старый worfy; отказ сломал бы им Interrupt. Число шлёт только чат.
   - Строки: `src/main/ipc/agent.ts:480-487`
2. Поздний ответ говорит, что в фоне никого нет. Почему Interrupt не срабатывает сам, как без задержки?
   - Ответ: окно уже открыто и ждёт человека; поздний ответ только меняет в нём слова, решает щелчок.
   - Строки: `src/renderer/session/useInterruptQuestion.tsx:52-66`
3. Человек нажал Interrupt в toast-е и сразу написал «go on», память занята. Когда он увидит новое предупреждение?
   - Ответ: через пять минут; раньше, только если доступной памяти совсем мало. Interrupt убрал старое предупреждение и запомнил время.
   - Строки: `src/main/diagnostics/memory-watch.ts:284-286`
