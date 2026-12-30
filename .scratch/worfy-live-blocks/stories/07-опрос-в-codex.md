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

Code: `src/main/asks/app.ts:61-70` · key lines: 66, 69

```ts
export function pollHistoryOf(sessions: Pick<SessionRegistry, 'find' | 'vendorOf'>, sessionId: string, historyOf = vendorHistory): PollHistory | null {
  const session = sessions.find(sessionId)
  const vendor = session && sessions.vendorOf(session)
  if (session === undefined || vendor === undefined) return null
  const info = session.info()
  if (vendor !== 'claude') {
    const { sdkSessionId: id, cwd } = info
    // Codex has no thread to read before the first turn, and says so with an error.
    return { restMs: CODEX_REST_MS, transcript: async () => (id === null ? null : mainThreadEvents(await (await historyOf(vendor)).read(id, cwd))) }
  }
```

- Что делает: у Claude Code историю даёт файл transcript-а, у Codex — события, которые отдаёт его `thread/read`. До первого turn-а thread-а нет, и процесс не запускается.
- Почему здесь: Ticket велит убрать условие «только Claude» в источниках Ask-ов, а оно стояло здесь.
- Без него: опрос в чате был бы, а строки в Needs you не было бы.
- Требование: [Готово, когда](../issues/07-опрос-в-codex.md#готово-когда)
- Риски и пробелы test-ов: проверено на fake app-server. Сколько времени настоящий Codex отдаёт длинный thread, не измерено.

## 5. Неудачное чтение не повторяется сразу

Code: `src/main/asks/session-polls.ts:343-348` · key lines: 344, 345

```ts
  see(sessionId: string, turnGoesOn: boolean): void {
    if (this.looked.has(sessionId) || this.parts.now() < (this.rests.get(sessionId) ?? 0)) return
    this.rests.delete(sessionId)
    this.looked.add(sessionId)
    const history = this.parts.history(sessionId)
    if (history === null) return
```

- Что делает: Session, историю которой не удалось прочитать, пропускается, пока не пройдёт время отдыха. Для Codex это минута, для файла Claude Code отдыха нет.
- Почему здесь: `see` вызывается при каждой сборке списка Ask-ов.
- Без него: Codex, который не отвечает, запускался бы заново при каждом изменении в Project.
- Требование: [Включить](../issues/07-опрос-в-codex.md#2-включить)
- Риски и пробелы test-ов: минута — выбор этой правки, в Ticket-е числа нет.

## 6. Что сознательно не меняли

- Компонент опроса, текст ответа, хранение и переход из Needs you — те же.
- Сообщения к Codex: contract test сравнивает их целиком. `src/main/vendors/codex/session.ts` не тронут.
- Чтение самого раунда: проверка на настоящем Codex прошла без правок.

## 7. Как проверено

- Типы и eslint изменённых файлов: exit 0. Test-ы изменённых модулей, каждый с девятью повторами: exit 0.
- 14 правил сломаны по одному. Одну поломку test не увидел, он исправлен; теперь красные все.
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
   - Ответ: каждое чтение запускает процесс, поэтому после неудачи Session пропускается минуту.
   - Строки: `src/main/asks/session-polls.ts:344`
