# Code story — worfy-assistant-home 06: Assistant читает Session-ы, workflow, PR и Run-ы второй Machine

Kind: pr · Epic: worfy-assistant-home · Ticket: 06 · PR: - · Language: ru

## 1. Что было не так

Один Assistant на две Machine видел пункты второй Machine, но на вопрос «почему стоит эта Session» ответить не мог: её сообщения, workflow, PR и Run-ы
читались только там, где он работает. Теперь он читает их на Machine Project-а.

- Требование: [Что получает человек](../issues/06-чтение-session-ов-второй-machine.md#что-получает-человек)

## 2. Закрытый список того, что можно спросить

Code: `src/shared/ipc/assistant-home-acts.ts:49-54` · key lines: 50, 52

```ts
const readInputSchema = z.discriminatedUnion('tool', [
  z.strictObject({ tool: z.literal('workflow_read'), args: z.strictObject(appToolShapes.workflow_read) }),
  z.strictObject({ tool: z.literal('pr_threads_read'), args: z.strictObject(appToolShapes.pr_threads_read) }),
  z.strictObject({ tool: z.literal('session_tail_read'), args: z.strictObject(appToolShapes.session_tail_read) }),
  z.strictObject({ tool: z.literal('autopilot_runs_read'), args: z.strictObject(appToolShapes.autopilot_runs_read) }),
])
```

- Что делает: принимает четыре tool-а, каждый со схемой своих аргументов. Другое имя и лишний аргумент отклоняются до handler-а.
- Почему здесь: список и схемы названы в Ticket-е; файл канала — тоже.
- Без него: Assistant со второй Machine мог бы попросить любой tool, в том числе тот, что действует.
- Требование: [1. Канал](../issues/06-чтение-session-ов-второй-machine.md#1-канал)
- Риски и пробелы test-ов: новый tool в список сам не попадёт, его надо добавить и сюда, и в `appReadAnswers`.

## 3. Можно ли читать этот Project сейчас

Code: `src/main/ipc/assistant-home-acts.ts:120-129` · key lines: 122, 123, 127, 128

```ts
  const readable = (event: { readonly sender?: unknown }, { tool, args }: HomeReadInput): { path: string } | string => {
    const record = deps.home.record()
    pairCaller(event, record)
    if (deps.moving()) return READS_ON_ITS_WAY
    if (isHomeHere(record!) || !record!.on) return READS_NOT_NOW
    const projects = deps.projects()
    const session = tool === 'session_tail_read' ? deps.sessions().find(args.sessionId) : undefined
    const id = tool !== 'session_tail_read' ? args.projectId : session === undefined ? null : projectOfPath(projects, session.cwd)
    return (id === null || localAmong(projects)(id) ? undefined : projects.find((each) => each.id === id)) ?? NOT_SHARED
  }
```

- Что делает: сначала проверяет, что звонит Machine пары, иначе бросает ошибку. Затем отвечает либо папкой Project-а, либо причиной отказа. Project у Session — тот, в чьей папке она идёт.
- Почему здесь: отказ для `localOnly` и для чужих Session-ов требует Ticket; `localAmong` — та же функция, по которой Project-ы не уезжают при переезде (Ticket 05). Отказ, пока Assistant переезжает, задан в поручении к Ticket-у.
- Без него: вторая Machine прочитала бы Demo project и Session в любой папке этого компьютера.
- Требование: [1. Канал](../issues/06-чтение-session-ов-второй-machine.md#1-канал)
- Риски и пробелы test-ов: на Project только для этой машины и на отсутствующий ответ один и тот же, чтобы по нему нельзя было узнать, что такой Project есть.

## 4. Прочитать, проверить ещё раз, закрыть, отправить

Code: `src/main/ipc/assistant-home-acts.ts:131-149` · key lines: 137, 146, 148

```ts
  const read = async (event: { readonly sender?: unknown }, input: HomeReadInput): Promise<HomeReadAnswer> => {
    const before = readable(event, input)
    if (typeof before === 'string') return { ok: false, reason: before }
    const { tool, args } = input
    let made: (textsOf: TextsOf) => HomeReadAnswer
    try {
      const view = await readHere(await deps.reads(), tool, args as never)
      made = (textsOf) => ({ ok: true, tool, answer: view(textsOf) }) as HomeReadAnswer
    } catch (error) {
      made = (textsOf) => {
        const { text } = textsOf(tool === 'session_tail_read' ? [args.sessionId] : [])
        if (!(error instanceof ToolError)) return { ok: false, reason: text(error instanceof Error ? error.message : String(error)) }
        return { ok: false, reason: error.reason === undefined ? error.message : `${error.message}: ${text(error.reason.text)}` }
      }
    }
    const project = readable(event, input)
    if (typeof project === 'string') return { ok: false, reason: project }
    return linkedAnswer(deps.sessions(), (textsOf) => made(maskedTexts(textsOf, project.path)))
  }
```

- Что делает: читает тем же кодом, что и свой Assistant (`readHere`), снова спрашивает `readable` и только потом собирает ответ внутри `linkedAnswer`. Отказ — тоже ответ, а не ошибка.
- Почему здесь: `linkedAnswer` не допускает ожидания внутри себя, поэтому чтение разделено на два шага: сначала данные, потом тексты. Ошибку адаптер связи закрывал бы правилами всех Project-ов сразу, и причина могла пропасть.
- Без него: Session, которую закрыли во время чтения, ушла бы без своей таблицы Masking.
- Требование: [3. Тексты](../issues/06-чтение-session-ов-второй-machine.md#3-тексты)
- Риски и пробелы test-ов: workflow, inbox и журнал в test-е подставлены; настоящие здесь только чтение Session и Masking.

## 5. Чем закрывается каждый текст

Code: `src/main/ipc/assistant-home-acts.ts:67-75` · key lines: 72, 73

```ts
const maskedTexts = (textsOf: (owner: { id: string | null; cwd: string }) => LinkedText, cwd: string): TextsOf => (sessions = []) => {
  // One without an id of its own yet has no table to go by; the rules of the Project hide what they find all the same.
  const named = sessions.filter((id) => !id.startsWith('pending-'))
  const by = (named.length === 0 ? [null] : named).map((id) => textsOf({ id, cwd }))
  return {
    text: (text) => redactSecrets(by.reduce((words, each) => each((mask) => maskedQuote(mask, words)), text)),
    json: (value) => redactSecrets(by.reduce((words, each) => (words === NOT_SHOWN ? words : each((mask) => JSON.stringify(maskedData(JSON.parse(words), mask)))), JSON.stringify(value))),
  }
}
```

- Что делает: проводит текст через таблицу каждой названной Session, а без Session — через правила Project-а. Подробности Run-а закрываются как данные, до превращения в текст. В конце вырезаются token-ы.
- Почему здесь: таблицу Session и правила Project-а называет Ticket; `redactSecrets` после них — поручение к Ticket-у.
- Без него: слово, которое человек скрыл в Session вручную, ушло бы на другую Machine из журнала Run-а.
- Требование: [3. Тексты](../issues/06-чтение-session-ов-второй-machine.md#3-тексты)
- Риски и пробелы test-ов: имена Epic-ов, репозиториев, id и время не закрываются: по ним делается следующий вопрос. Masking при Off закрывает только token-ы известного вида.

## 6. Вопрос с home и ответ под своими именами

Code: `src/main/assistant/home/read-there.ts:29-47` · key lines: 36, 38, 46

```ts
export async function readThere<Name extends AppReadName>({ partner, call }: ReadThereDeps, tool: Name, args: AppToolArgs[Name]): Promise<AppReadAnswer<Name>> {
  const { id, name } = partner
  // A Session is asked for by its id alone.
  const { projectId: here } = args as { projectId?: string }
  const there = here?.slice(idOn(id, '').length)
  const result = await call(id, assistantHomeRead.name, { tool, args: there === undefined ? args : { ...args, projectId: there } })
  // What that Machine says of it is its text: data.
  const refused = (reason: string): ToolError => new ToolError(`${name} did not read it`, outsideText(here === undefined || there === undefined ? reason : reason.replaceAll(there, () => here), 'linked machine', name))
  if (!result.ok) {
    if (LINK_LOST_ANSWER.test(result.error)) throw new ToolError(`${shownReason(assistantHomeRead.name, result.error)}: try again in a moment`)
    if (result.error === notOpenRefusal(assistantHomeRead.name) || NOT_KNOWN_THERE.test(result.error)) throw new ToolError(`Update worfy on ${name}: it cannot read this for the Assistant yet`)
    throw refused(shownReason(assistantHomeRead.name, result.error))
  }
  const said = assistantHomeRead.output.safeParse(result.value)
  if (said.success && !said.data.ok) throw refused(said.data.reason)
  const answer = said.success && said.data.ok && said.data.tool === tool ? appReadAnswers[tool].safeParse(said.data.answer) : null
  if (answer?.success !== true) throw new ToolError(`${name} answered outside the contract`)
  return { ...(sourced(answer.data, name) as AppReadAnswer<Name>), ...(here !== undefined && 'projectId' in answer.data ? { projectId: here } : {}) }
}
```

- Что делает: переводит id Project-а туда и обратно, проверяет ответ схемой и добавляет имя Machine к источнику каждого текста. Причина отказа с той стороны приходит блоком чужого текста.
- Почему здесь: Ticket требует тот же блок чужого текста, что и для своего, с именем Machine, и ошибку с причиной вместо пустого ответа.
- Без него: модель не отличала бы, на какой Machine написан текст, а слова другой Machine читала бы как слова worfy.
- Требование: [3. Тексты](../issues/06-чтение-session-ов-второй-machine.md#3-тексты)
- Риски и пробелы test-ов: старый worfy узнаётся по его отказу; с настоящей старой сборкой это не проверялось.

## 7. Session: сначала своя

Code: `src/main/mcp/app-server.ts:678-687` · key lines: 680, 682, 684

```ts
    session_tail_read: async (args) => {
      try {
        return await readOwn('session_tail_read', args)
      } catch (error) {
        if (!(error instanceof NoSessionHere)) throw error
        const there = partner()
        if (there !== null) return readOn(there, 'session_tail_read', args, `${error.message} here, and `)
        throw deps.moving?.() === true ? new ToolError(`${error.message} here. ${ON_ITS_WAY}`) : error
      }
    },
```

- Что делает: ищет Session на этой Machine и только если её нет, спрашивает другую. Когда спросить нельзя, ошибка говорит и что здесь её нет, и почему не спросили там.
- Почему здесь: у tool-а есть только id Session; порядок «своя первой» назван в Ticket-е.
- Без него: вопрос о своей Session уходил бы на другую Machine и без связи получал бы отказ.
- Требование: [2. На стороне home](../issues/06-чтение-session-ов-второй-machine.md#2-на-стороне-home)
- Риски и пробелы test-ов: закрытая Session не читается ни здесь, ни там, как и раньше.

## 8. Что сознательно не меняли

- `schedules_list` для Project-а второй Machine по-прежнему отказывает: Ticket оставил Schedule-ы за границей.
- Готовые каналы окна не использованы: причины названы в Ticket-е.
- Записи нет: канал отмечен `read` и работает при Read only.

## 9. Как проверено

- `test/contract/assistant-home-read.test.ts`: настоящие адаптер связи, handler и Masking; Session на Claude Code читается из transcript-а, Session на Codex — через подставной app-server. exit 0.
- `test/unit/link-access.test.ts`: отметка канала поимённо. exit 0.
- Mutant-ы — таблица в «Итоге» Ticket-а.
- Не проверялись две настоящие машины и Windows. Подключение на home проверено в том же файле; настоящие части handler-а на Machine Project-а (inbox, журнал, workflow) вместе не запускались.

## Проверить себя

1. Почему после чтения `readable` спрашивают второй раз, хотя перед чтением он уже разрешил?
   - Ответ: Чтение ждёт диск или Codex. За это время Session могли закрыть, Project — убрать, а Assistant — перенести; прочитанное тогда не отправляется.
   - Строки: `src/main/ipc/assistant-home-acts.ts:131-149`
2. Assistant спросил о Session из Demo project другой Machine. Что он узнает?
   - Ответ: Только что такого Project-а или такой Session, открытых для Linked machine, нет. Тот же ответ он получил бы и на выдуманный id.
   - Строки: `src/main/ipc/assistant-home-acts.ts:120-129`
3. Связи с PC нет, а Assistant спрашивает о Session, которая идёт на его собственной Machine. Помешает ли это?
   - Ответ: Нет. Сначала читается своя Machine, и к другой вопрос не уходит.
   - Строки: `src/main/mcp/app-server.ts:678-687`
