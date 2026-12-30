# Code story — worfy-live-blocks 07: Опрос в Session Codex

Kind: pr · Epic: worfy-live-blocks · Ticket: 07 · PR: - · Language: ru

## 1. Что было не так

`/grill-me` в Session Codex присылал раунд вопросов текстом: опросом его рисовал только чат Claude Code, и в Needs you такая Session не стояла. У Codex нет события о вызове skill-а, а без него worfy не отличает вопросы агента от чужих.

- Требование: [Что получает человек](../issues/07-опрос-в-codex.md#что-получает-человек)

## 2. По чему видно, что модель взяла skill

Code: `src/main/vendors/codex/items.ts:191-194` · key lines: 192

```ts
function skillsRead({ commandActions }: Extract<ThreadItem, { type: 'commandExecution' }>): { skills?: string[] } {
  const skills = (commandActions ?? []).flatMap((action) => (action.type === 'read' ? (/[\\/]skills[\\/]([^\\/]+)[\\/]SKILL\.md$/.exec(action.path)?.[1] ?? []) : []))
  return skills.length === 0 ? {} : { skills }
}
```

- Что делает: у команды Codex есть `commandActions`. Если среди них чтение файла `SKILL.md` из папки `skills/<имя>`, событие `tool_use` получает поле `skills` с этим именем. Разделитель пути — `/` или `\`.
- Почему здесь: признак найден проверкой на настоящем Codex: в 9 раундах из 9 модель прочитала этот файл командой, отдельного уведомления не было.
- Без него: skill, который модель взяла сама, не был бы виден, и раунд остался бы текстом.
- Требование: [Проверка на настоящем Codex](../issues/07-опрос-в-codex.md#проверка-на-настоящем-codex-30-декабря-2026-orchestrator)
- Риски и пробелы test-ов: чтение того же файла по другой причине тоже считается вызовом. Что Codex пишет в `commandActions` на Windows с PowerShell, не проверено.

## 3. Одно правило для двух Vendor-ов

Code: `src/shared/polls/read-polls.ts:63-70` · key lines: 64, 66, 70

```ts
export function callsSkill(event: AgentEvent): boolean {
  if (event.type === 'tool_use') return event.parentToolUseId === null && ((event.name === 'Skill' && isSkill((event.input as { skill?: unknown } | null)?.skill)) || event.skills?.some(isSkill) === true)
  if (event.type === 'command') return isTypedSkill(event.name)
  return event.type === 'notice' && event.kind === 'user' && (isTypedSkill(COMMAND.exec(event.text)?.[1]) || event.skills?.some(isTypedSkill) === true)
}

/** Whether a message of the person is a command. The history of Codex has a skill called by `/name` as `$name`. */
const isCommand = ({ text, skills = [] }: Extract<AgentEvent, { type: 'notice' }>): boolean => COMMAND.test(text) || skills.some((name) => text.startsWith(`$${name}`))
```

- Что делает: skill вызван, если агент вызвал его tool-ом Skill, прочитал его `SKILL.md` или человек набрал один из четырёх skill-ов, которые спрашивают раундами. Сообщение из истории Codex, которое начинается с `$имени` вызванного skill-а, — команда, а не ответ на опрос.
- Почему здесь: Ticket велит то же правило, что у Claude; чат и Needs you спрашивают этот файл.
- Без него: история и живой чат Codex говорили бы разное: в истории `/имя` записано как `$имя`.
- Требование: [Включить](../issues/07-опрос-в-codex.md#2-включить)
- Риски и пробелы test-ов: набранные `/grill-me`, `/grill-with-docs` и `/wayfinder` теперь считаются вызовом и у Claude Code; раньше решал вызов tool-а.

## 4. История Codex для Needs you

Code: `src/main/asks/app.ts:66-77` · key lines: 71, 74, 76

```ts
export function pollHistoryOf(sessions: Pick<SessionRegistry, 'find' | 'vendorOf'>, sessionId: string, historyOf = vendorHistory): PollHistory | null {
  const session = sessions.find(sessionId)
  const vendor = session && sessions.vendorOf(session)
  if (session === undefined || vendor === undefined) return null
  const info = session.info()
  if (vendor !== 'claude') {
    const { sdkSessionId: id, cwd } = info
    // The Session may have ended while its read waited.
    const read = async (thread: string): Promise<AgentEvent[] | null> => (session.state === 'closed' ? null : mainThreadEvents(await (await historyOf(vendor)).read(thread, cwd)))
    // Codex has no thread to read before the first turn, and says so with an error.
    return { restMs: CODEX_REST_MS, transcript: () => (id === null ? Promise.resolve(null) : codexReads.read(id, () => read(id))) }
  }
```

- Что делает: у Claude Code историю даёт файл transcript-а, у Codex — события, которые отдаёт его `thread/read`. До первого turn-а thread-а нет, и процесс не запускается. Не запускается он и для Session, которая кончилась, пока её чтение ждало.
- Почему здесь: Ticket велит убрать условие «только Claude» в источниках Ask-ов, а оно стояло здесь.
- Без него: опрос в чате был бы, а строки в Needs you не было бы.
- Требование: [Готово, когда](../issues/07-опрос-в-codex.md#готово-когда)
- Риски и пробелы test-ов: проверено на fake app-server. Сколько времени настоящий Codex отдаёт длинный thread, не измерено. Есть ли в его истории item `skill`, не доказано ни одной записью.

## 5. Процессов Codex мало

Code: `src/main/asks/history-reads.ts:26-51` · key lines: 28, 33, 34

```ts
  read(key: string, start: () => Promise<T>): Promise<T> {
    const last = this.last.get(key)
    if (last !== undefined && !last.begun) {
      last.start = start
      return last.result
    }
    const run = async (): Promise<T> => {
      await last?.result.catch(() => undefined)
      if (this.free > 0) this.free -= 1
      else await new Promise<void>((resolve) => this.waiting.push(resolve))
      read.begun = true
      try {
        return await read.start()
      } finally {
        // The place goes to the next in line, if any.
        const next = this.waiting.shift()
        if (next === undefined) this.free += 1
        else next()
        if (this.last.get(key) === read) this.last.delete(key)
      }
    }
    const read: Read<T> = { begun: false, start, result: Promise.resolve().then(run) }
    this.last.set(key, read)
    return read.result
  }
}
```

- Что делает: одну историю читает один процесс. Кто спросил во время чтения, делит следующее: оно начнётся позже вопроса и увидит его раунд. Всех чтений сразу — не больше двух.
- Почему здесь: число попросил Orchestrator после review; там пять раундов подряд сразу после Resume запустили шесть процессов.
- Без него: когда снова открыли последнее закрытое окно, процессов стартовало бы столько, сколько живых Session Codex.
- Требование: [Включить](../issues/07-опрос-в-codex.md#2-включить)
- Риски и пробелы test-ов: чтения в test-е отдаёт сам test. С настоящим Codex очередь не запускалась.

## 6. Неудачное чтение повторяется один раз само

Code: `src/main/asks/session-polls.ts:396-413` · key lines: 399, 402, 408

```ts
  private lookAgain(sessionId: string, { restMs = 0 }: PollHistory, anew = false): void {
    this.looked.delete(sessionId)
    if (restMs === 0) return
    if (anew) this.endRest(sessionId)
    const until = this.parts.now() + restMs
    const known = this.rests.get(sessionId)
    if (known !== undefined) {
      known.until = until
      return
    }
    const timer = setTimeout(() => {
      rest.until = 0
      this.parts.changed(rest.sessionId)
    }, restMs)
    timer.unref?.()
    const rest: Rest = { sessionId, until, timer }
    this.rests.set(sessionId, rest)
  }
```

- Что делает: историю, которую не удалось прочитать, минуту не трогают, потом worfy один раз смотрит сам. Не вышло и тогда — ждёт следующего события. Новый раунд, на котором Codex отказал, даёт новый взгляд.
- Почему здесь: `see` вызывается при каждой сборке списка Ask-ов, а в тихом Project сборок нет.
- Без него: Codex либо запускался бы при каждом изменении в Project, либо после одного отказа строка не появилась бы, пока в Project тихо.
- Требование: [Включить](../issues/07-опрос-в-codex.md#2-включить)
- Риски и пробелы test-ов: минута — выбор этой правки, в Ticket-е числа нет.

## 7. Что сознательно не меняли

- Компонент опроса, текст ответа, хранение и переход из Needs you — те же.
- Сообщения к Codex: contract test сравнивает их целиком. `src/main/vendors/codex/session.ts` не тронут.
- Чтение самого раунда: проверка на настоящем Codex прошла без правок.

## 8. Как проверено

- Типы и eslint изменённых файлов: exit 0. Test-ы изменённых модулей, каждый с девятью повторами: exit 0.
- 28 правил сломаны по одному. Две поломки test не увидел, оба test-а исправлены; теперь красные все.
- Contract test играет один сценарий живьём и из истории и требует одинаковых опросов.
- E2E написан и не запускался: его гоняет CI.

## Проверить себя

1. Агент выполнил `ls skills/grilling/SKILL.md` и прислал раунд. Skill никто не набирал. Что в чате?
   - Ответ: текст. Путь в команде — не чтение, а вызовом считается только `read` этого файла.
   - Строки: `src/main/vendors/codex/items.ts:192`
2. Почему сообщение `$worfy:grill-me …` из истории не складывает прежний опрос?
   - Ответ: так Codex хранит набранное `/worfy:grill-me`, это команда, а не ответ.
   - Строки: `src/shared/polls/read-polls.ts:70`
3. Codex не отдал историю Session. Почему worfy не спрашивает её при следующем изменении в Project?
   - Ответ: каждое чтение запускает процесс, поэтому после неудачи Session пропускается минуту, а потом worfy один раз смотрит сам.
   - Строки: `src/main/asks/session-polls.ts:356`, `src/main/asks/session-polls.ts:406`
