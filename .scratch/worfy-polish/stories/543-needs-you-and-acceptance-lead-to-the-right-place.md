# Code story — worfy-polish 543: Needs you и Acceptance: очередь не пропадает и ведёт куда надо

Kind: pr · Epic: worfy-polish · Ticket: 543 · PR: - · Language: ru

## 1. Что было не так

Одно неудачное чтение Ticket-ов убирало проверки Project-а, и Acceptance писал «No check waits for you». Product Session просила ответа, пока
сама разбирала отчёт Subagent-а. Ticket с номером 00 делал негодным весь список просьб. Щелчок по «N checks are ready» открывал проверку
другого Project-а.

- Требование: [Что получает человек](../issues/543-needs-you-and-acceptance-lead-to-the-right-place.md#что-получает-человек)

## 2. Что делать с чтением, которое не удалось

Code: `src/main/acceptance/service.ts:279-285` · key lines: 280, 283

```ts
    const take = (model: WorkflowModel): void => {
      if (model.error === null) {
        entry.model = model
        this.unread.delete(project.id)
      } else if (entry.model === null) this.unread.set(project.id, model.error.message)
      this.compute()
    }
```

- Что делает: удачное чтение заменяет прежнее. Неудачное ничего не меняет, а если удачного ещё не было, служба запоминает причину и называет Project в поле `unread`.
- Почему здесь: пункт 1 ticket-а называет `AcceptanceService.follow`. Через эту функцию идут и первое чтение, и каждое следующее.
- Без него: пустой ответ после ошибки читается как «проверок нет», и список пропадает до следующего изменения файлов.
- Требование: [Что делаем](../issues/543-needs-you-and-acceptance-lead-to-the-right-place.md#что-делаем)
- Риски и пробелы test-ов: пока чтения не удаются, показаны прежние проверки, и вид не говорит, что они могли устареть. Needs you с Ticket-ами ведёт себя так же.

## 3. Работает ли Product Session

Code: `src/main/asks/sources.ts:254-267` · key lines: 261

```ts
  const turnOf = (projectId: string, node: AskNodeView, state: SessionState): AskSourceSession['product'] => {
    const fold = turns.get(node.sessionId) ?? NO_FOLD
    const tasks = parts.sessions.find(node.sessionId)?.backgroundTasks() ?? []
    const subagents = tasks.filter((task) => task.taskType === 'local_agent').length
    return {
      topic: fold.topic ?? NO_TOPIC,
      lastMessage: fold.lastMessage,
      turnEndedAt: state === 'idle' ? fold.turnEndedAt : null,
      subagents,
      background: tasks.length - subagents,
      ownerMessageAt: fold.ownerMessageAt,
      archived: parts.nodes?.archived(projectId, node.nodeId) ?? false,
    }
  }
```

- Что делает: конец turn-а считается, только пока Session в состоянии `idle`.
- Почему здесь: пункт 2 ticket-а называет `turnOf`. Turn с отчётом Subagent-а начинается без `prompt`, поэтому по событиям его начала не видно.
- Без него: всё время такого turn-а стоит «Answer» со старым последним сообщением.
- Требование: [Что делаем](../issues/543-needs-you-and-acceptance-lead-to-the-right-place.md#что-делаем)
- Риски и пробелы test-ов: test идёт над заменой registry; настоящий Claude Code с фоновым Subagent-ом не запускался.

## 4. Одна схема номера Ticket-а

Code: `src/shared/workflow/types.ts:56-62` · key lines: 56, 61

```ts
export const ticketNumberSchema = z.number().int().nonnegative()

/** One Ticket in `epic-status --json`. */
export const epicStatusTicketSchema = z.object({
  epic: z.string().min(1),
  num: ticketNumberSchema,
  slug: z.string(),
```

- Что делает: номер, который принимает модель, принимают и списки: Ask, ответ на Ticket, состояние Autopilot-а и «Checked, include». Пятое место нашлось в файле отметок «Sent» (`src/main/asks/store.ts`).
- Почему здесь: ticket просит одну схему. Схема из `binding/resolve.ts` не подошла: у неё предел 99999, а у модели предела нет.
- Без него: один Ticket 00 с `Waits: owner` прячет и вопросы Session-ов, и запросы разрешения этого Project-а.
- Требование: [Что делаем](../issues/543-needs-you-and-acceptance-lead-to-the-right-place.md#что-делаем)
- Риски и пробелы test-ов: остальные места, где номер Ticket-а идёт строкой, не менялись.

## 5. Кого ждёт Ticket

Code: `src/main/workflow/waits-notify.ts:56-57` · key lines: 57

```ts
export const waitsForPerson = <T extends Pick<WaitingTicket, 'state' | 'waits'>>(ticket: T): ticket is T & { waits: string } =>
  isPerson(whoWaits({ kind: ticket.state === 'open' ? 'queued' : ticket.state, waits: ticket.waits }))
```

- Что делает: строка `Waits:` у `open` и `done` не называет никого. Слово `Owner` с большой буквы узнаёт `ticketRecipients` в `src/main/notify.ts` тем же правилом `whoWaits`.
- Почему здесь: пункт 5 ticket-а называет этот файл. Этой же функцией пользуется Assistant, поэтому забытая строка не даёт карточки и там.
- Без него: Ticket, закрытый руками, говорит «is waiting for you», а в Needs you ничего нет.
- Требование: [Что делаем](../issues/543-needs-you-and-acceptance-lead-to-the-right-place.md#что-делаем)
- Риски и пробелы test-ов: для `Waits:` без `Status:` всё как раньше: уведомление приходит.

## 6. Проверка своего Project-а

Code: `src/renderer/acceptance/open.ts:29-33` · key lines: 31, 32

```ts
export function openAcceptanceOf(projectId: string): void {
  const { state, sentHere } = useAcceptanceStore.getState()
  const first = state?.groups.find(({ group }) => group === 'ready')?.rows.find((row) => row.ticket.projectId === projectId && waitsForOwner(row, sentHere))
  if (first === undefined || !openAcceptance({ projectId, epic: first.ticket.epic, num: first.ticket.num, ...(first.kind === 'item' ? { item: first.item.index } : {}) })) openAcceptance()
}
```

- Что делает: находит в Ready to check первую строку этого Project-а, которая не Sent, и открывает вид на ней. Если такой нет, вид открывается как стоит.
- Почему здесь: пункт 4 ticket-а. Считается так же, как число в самой строке Needs you, через `waitsForOwner`.
- Без него: Pass и Fail стоят под чужой проверкой.
- Требование: [Что делаем](../issues/543-needs-you-and-acceptance-lead-to-the-right-place.md#что-делаем)
- Риски и пробелы test-ов: очередь окна может отстать от списка просьб на одно событие; тогда вид открывается как стоит.

## 7. Карточка своего Schedule

Code: `src/renderer/schedules/SchedulesView.tsx:59-67` · key lines: 62, 66

```tsx
  const asked = useAskedSchedule()
  const shown = useNavigation((navigation) => navigation.view === 'schedules')
  useEffect(() => {
    if (!asked.waits || !shown || !read) return
    const card = [...(view.current?.querySelectorAll<HTMLElement>('.w-sch-card') ?? [])].find((each) => each.dataset.schedule === asked.id)
    card?.scrollIntoView?.({ block: 'nearest' })
    card?.focus({ preventScroll: true })
    useAskedSchedule.setState({ waits: false })
  }, [asked, shown, read])
```

- Что делает: когда вид на экране и список прочитан, прокручивает к карточке, ставит на неё фокус и забывает просьбу.
- Почему здесь: пункт 4 ticket-а: Schedule открывается на своём. Вид держит Schedule-ы всех Project-ов, а Ask уже нёс `scheduleId`.
- Без него: открывается начало списка, и нужную карточку ищут глазами.
- Требование: [Что делаем](../issues/543-needs-you-and-acceptance-lead-to-the-right-place.md#что-делаем)
- Риски и пробелы test-ов: jsdom не прокручивает: test видит вызов и фокус, но не место на экране. Обводка видна на снимках в обеих темах, прокрутка в окне приложения не проверена.

## 8. Что сознательно не меняли

- Ticket, у которого есть и вопрос, и ручной пункт: ждёт решения владельца.
- Повтора чтения после ошибки `epic-status` по-прежнему нет: следующее чтение приходит с изменением файлов или с «Check again».
- Имя Machine в `Waits:` сравнивается целиком, с регистром.

## 9. Как проверено

- Новые test-ы красные без исправления и зелёные с ним; mutant-ы красные.
- `node scripts/vitest-electron.mjs` по 125 файлам test-ов затронутых модулей, изменённые test-ы с `--repeats 9`, проверка типов и eslint по изменённым файлам — exit 0.
- Gate fast, e2e и Windows не запускались.

## Проверить себя

### 1. Почему причина ошибки запоминается, только пока нет ни одного удачного чтения?
Ответ: пока есть удачное чтение, показаны его проверки, и слова «не прочитано» про них были бы неправдой.
Строки: `src/main/acceptance/service.ts:283`

### 2. Почему нельзя узнать о работе Product Session по её событиям, а нужно смотреть состояние?
Ответ: turn с отчётом Subagent-а начинается без `prompt`, а события, которые собирает список просьб, помнят конец прошлого turn-а.
Строки: `src/main/asks/sources.ts:261`

### 3. Что будет, если щёлкнуть по строке Schedule раньше, чем список прочитан?
Ответ: просьба ждёт: карточка получит фокус, когда вид будет на экране, а список прочитан.
Строки: `src/renderer/schedules/SchedulesView.tsx:62`
