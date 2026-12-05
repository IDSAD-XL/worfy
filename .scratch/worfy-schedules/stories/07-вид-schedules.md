# Code story — worfy-schedules 07: Вид Schedules — View button, список, карточка, история

Kind: pr · Epic: worfy-schedules · Ticket: 07 · PR: - · Language: ru

## 1. Что было не так

Schedules уже хранятся, но увидеть их негде: ни View button, ни списка, ни истории, ни кнопок Pause и Delete. И окно не
узнаёт, что список изменился.

- Требование: [Что происходит](../issues/07-вид-schedules.md#что-происходит)

## 2. Store говорит об изменении после записи

Code: `src/main/schedules/store.ts:304-308` · key lines: 306, 307

```ts
  private write(file: z.output<typeof schedulesFileSchema>, entries: readonly Entry[], ...projectIds: string[]): void {
    const schedules = entries.map(({ raw, schedule }) => (schedule === null ? raw : { ...(isObject(raw) ? raw : {}), ...schedule }))
    writeJsonFile(this.file, schedulesFileSchema, { ...file, schedules })
    for (const projectId of new Set(projectIds)) this.emit('changed', projectId)
  }
```

- Что делает: пишет файл и только потом шлёт `changed` с каждым затронутым Project-ом; `putRun` делает то же для истории.
- Почему здесь: файл назначил оркестратор решением в разделе «Итог» Ticket-а; через `write` идёт каждая правка списка.
- Без него: окно прочло бы старый список или услышало бы о записи, которой не было.
- Требование: [Итог](../issues/07-вид-schedules.md#итог)
- Риски и пробелы test-ов: правку файла мимо worfy окно не замечает.

## 3. Событие — каждому окну и Linked machine

Code: `src/main/ipc/schedules.ts:113-119` · key lines: 115, 119

```ts
/** Tells every window of a change in `store`; what to show they read again (`schedules.list`). */
export function announceSchedules(store: ScheduleStore): void {
  store.on('changed', (projectId) => toEveryWindow((client) => emit(client, schedulesChanged, { projectId })))
}

// Creating the store reads nothing; its files are read on each call.
announceSchedules(scheduleStore())
```

- Что делает: рассылает `schedules.changed` с id Project-а; сам список окно читает через `schedules.list`.
- Почему здесь: каналы домена живут в этом файле; доступ события такой же, как у `schedules.list`.
- Без него: Pause в одном окне не был бы виден в другом.
- Требование: [Linked machine](../spec.md#linked-machine-q17)
- Риски и пробелы test-ов: id Project-а, которого уже нет в списке, Linked machine услышать может; списка по нему нет.

## 4. Один вопрос за раз

Code: `src/renderer/schedules/useSchedules.ts:26-44` · key lines: 28, 32, 41

```ts
async function ask(): Promise<void> {
  do {
    askAgain = false
    const result = await invoke('schedules.list')
    if (result.ok) useSchedulesStore.setState({ ...result.value, error: null })
    else useSchedulesStore.setState({ error: reasonOf('schedules.list', result.error) })
  } while (askAgain)
  asking = null
}

/**
 * Reads the list again; done when a question asked after this call is answered. One question at a time: an answer to an
 * earlier one never comes after a later one's.
 */
export function readSchedules(): Promise<void> {
  if (asking !== null) askAgain = true
  else asking = ask()
  return asking
}
```

- Что делает: пока main отвечает, новые просьбы складываются в один следующий вопрос; ошибка не стирает прочитанное.
  Promise готов, когда отвечен вопрос, заданный после вызова: его ждёт кнопка карточки.
- Почему здесь: из этого же списка View button берёт число для бейджа, поэтому список один на окно.
- Без него: ответ на ранний вопрос мог бы прийти последним и вернуть старый список.
- Требование: [Что строить](../issues/07-вид-schedules.md#что-строить)
- Риски и пробелы test-ов: обрыв связи с Linked machine посреди вопроса не проверен.

## 5. Кнопка только там, где ей есть что делать

Code: `src/renderer/schedules/ScheduleCard.tsx:54-62` · key lines: 55, 62

```tsx
  const { id, name, state, paused } = schedule
  const here = windowMachine() === null
  const readOnly = useReadOnly()
  const { pending, refused, ask } = useAsk()
  const [historyOpen, setHistoryOpen] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const historyId = useId()
  // One element that is Pause or Resume: the focus stays on it when the state changes.
  const toggle = state === 'Active' ? (readOnly === null ? 'Pause' : null) : here && paused !== null && state !== 'Finished' ? 'Resume' : null
```

- Что делает: Pause — у Active, Resume — у стоящего на паузе; в окне Linked machine остаются только Pause и History.
- Почему здесь: файл назван в Ticket-е; `schedules.resume`, `delete`, `update` и `accept` — `local`-каналы.
- Без него: в окне Linked machine кнопка меняла бы Schedules этой Machine, а не той, что на экране.
- Требование: [Linked machine](../spec.md#linked-machine-q17)
- Риски и пробелы test-ов: полное поведение на Linked machine — Ticket 10.

## 6. Delete спрашивает и не притворяется

Code: `src/renderer/schedules/ScheduleCard.tsx:131-138` · key lines: 133, 137

```tsx
  const close = (): void => {
    // Under way: closing would look like a Cancel.
    if (!pending) onClose()
  }
  const remove = async (): Promise<void> => {
    onDelete(schedule.id)
    if (await ask('schedules.delete', schedule.id)) onClose()
  }
```

- Что делает: Cancel и Esc закрывают диалог, пока запрос не ушёл; отказ main остаётся в диалоге. `onDelete` запоминает,
  куда уйдёт focus, когда карточки не станет.
- Почему здесь: удаление — только кнопкой и с подтверждением, решение владельца Q9.
- Без него: закрытый посреди удаления диалог выглядел бы как отмена.
- Требование: [Что строить](../issues/07-вид-schedules.md#что-строить)
- Риски и пробелы test-ов: настоящее удаление файла проверяет e2e, который запускает CI.

## 7. Какая Session у run-а

Code: `src/renderer/schedules/ScheduleHistory.tsx:65-72` · key lines: 66, 68, 69, 71

```tsx
function sessionOf(run: ScheduledRun, projectId: string, projectKnown: boolean): OpenedSession | 'missing' | null {
  if (run.startedAt === null) return null
  const running = run.outcome === null
  if (!projectKnown || (run.sessionId === null && !running)) return 'missing'
  if (running && run.nodeId !== null) return { nodeId: run.nodeId, projectId }
  if (run.sessionId === null) return null
  return { nodeId: run.nodeId ?? sessionNodeId(run.sessionId), projectId, external: { sessionId: run.sessionId } }
}
```

- Что делает: у идущего run-а — живой Node, у законченного — transcript; run, который начался и остался без Session, —
  «Session not found»; у Skipped и Missed не говорит ничего.
- Почему здесь: файл назван в Ticket-е; открывает то же `openSessionInProject`, что и остальные места worfy.
- Без него: у пропущенной даты стояла бы жалоба на Session, которой и не должно быть.
- Требование: [Вид Schedules](../spec.md#вид-schedules-q9-q19-q20)
- Риски и пробелы test-ов: удалённый файл transcript-а замечает только вид Session.

## 8. Время правила и время Machine

Code: `src/renderer/schedules/words.ts:23-28` · key lines: 26, 27

```ts
export function dateWords(at: number, { rule, machine }: Zones): string {
  const words = `${dayWords(at, rule)}, ${timeWords(at, rule)}`
  const [day, time] = [dayWords(at, machine), timeWords(at, machine)]
  if (words === `${day}, ${time}`) return words
  return `${words} (${day === dayWords(at, rule) ? '' : `${day}, `}${time} ${machine})`
}
```

- Что делает: пишет дату в часовом поясе правила и, если на Machine в эту минуту другое время, добавляет его: «Mon 30 Nov,
  07:40 (01:40 America/New_York)», а день — когда он другой. Пояс Machine даёт main в ответе `schedules.list`.
- Почему здесь: через эту функцию идут дата на карточке, последний run и строки истории.
- Без него: пользователь в другом поясе не узнал бы, когда run придёт по его часам.
- Требование: [Правило повтора](../spec.md#правило-повтора-q12-q13)
- Риски и пробелы test-ов: смена пояса Machine, пока worfy открыт, не проверена.

## 9. Что сознательно не меняли

Run now, New schedule и редактор — Ticket 08; удаление worktree — Ticket 06; тексты окна Linked machine — Ticket 10;
страница Feature, термины и перевод — Ticket 12. `palette/commands.ts` не изменился: строка `view:schedules` строится из
registry.

- Требование: [Где в коде](../issues/07-вид-schedules.md#где-в-коде)

## 10. Как проверено

`node scripts/vitest-electron.mjs` по test-ам вида, store и shell (29 файлов, 845 test-ов) — exit 0; до правок второго
круга красные были 7 из них. `pnpm typecheck` и `pnpm lint` — exit 0. 27 мутантов первого круга и 19 второго, все красные.
`gate fast` первого круга красный: сначала fake main в `acceptance-view.test.tsx` не отвечал на `schedules.list`
(исправлено), потом 12 test-ов слежения за файлами и сроков под нагрузкой Mac, которых diff не касается; во втором круге не
запускался. E2e и снимки обеих тем — CI.

- Требование: [Test-ы](../issues/07-вид-schedules.md#test-ы)

## Проверить себя

1. Почему событие несёт только id Project-а, а не сам Schedule?
   - Ответ: Linked machine видит не все Project-ы; что показать, решает `schedules.list`, который уже фильтрует
   - Строки: `src/main/ipc/schedules.ts:113-119`
2. Что увидит окно, если три правки пришли, пока main отвечает?
   - Ответ: один следующий вопрос и его ответ последним
   - Строки: `src/renderer/schedules/useSchedules.ts:26-44`
3. Почему у Missed нет «Session not found», а у Error без Session есть?
   - Ответ: у Missed run не начинался, Session и не ждали; Error начался и Session должен был иметь
   - Строки: `src/renderer/schedules/ScheduleHistory.tsx:65-72`

## 11. Что нашёл review и что осталось

> VERIFIED
>
> Head f641ae6f7 = the reviewed head 2a696c879 with main merged into it (no conflict; the patch-id of the diff against main is the same). Main was red on Windows until worfy-polish 200 (#2544), and the red windows 2/3 of the former heads is that defect; no test was rerun. The verdict of the reviewed head:
>
> Head 2a696c879. Round 1 (a24c8d5a4): both lenses REJECTED: no local time on the card when the zones differ (spec), seven View buttons in the Header kept their labels, the list of a Linked machine did not follow its list of Projects, and no test held the Delete dialog to its own Schedule when the list changes. Round 2 (2a696c879, narrow): both VERIFIED; the named mutants and four new ones are red.
>
> Choices where the spec is silent: the second time is not shown when the zones differ and the hour is the same; Resume is there for a Schedule paused in Needs Accept; the badge leaves out Finished; New schedule, Edit, Review and Accept, Run now and Remove worktree are not shown until tickets 06 and 08.
>
> Noted (low, no ticket): a Linked machine of a build between tickets 03 and 07 sends no timeZone and its view stays in «Reading the Schedules…» (no build of that kind was released); acceptance-view.test.tsx answers schedules.list without timeZone.
> Not verified: the snapshots of both themes and the widths in a real window (CI runs the e2e; the owner's acceptance has them); gate fast on this Mac is red on file-watcher tests tonight, fseventsd is overloaded.
>
> Review depth: medium — the ticket's line
> Review tokens: not measured
