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

Code: `src/renderer/schedules/useSchedules.ts:24-37` · key lines: 25, 31, 35

```ts
async function read(): Promise<void> {
  if (asking) {
    askAgain = true
    return
  }
  asking = true
  do {
    askAgain = false
    const result = await invoke('schedules.list')
    if (result.ok) useSchedulesStore.setState({ schedules: result.value.schedules, error: null })
    else useSchedulesStore.setState({ error: reasonOf('schedules.list', result.error) })
  } while (askAgain)
  asking = false
}
```

- Что делает: пока main отвечает, новые события складываются в один следующий вопрос; ошибка не стирает прочитанное.
- Почему здесь: из этого же списка View button берёт число для бейджа, поэтому список один на окно.
- Без него: ответ на ранний вопрос мог бы прийти последним и вернуть старый список.
- Требование: [Что строить](../issues/07-вид-schedules.md#что-строить)
- Риски и пробелы test-ов: обрыв связи с Linked machine посреди вопроса не проверен.

## 5. Кнопка только там, где ей есть что делать

Code: `src/renderer/schedules/ScheduleCard.tsx:46-54` · key lines: 47, 54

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

Code: `src/renderer/schedules/ScheduleCard.tsx:116-122` · key lines: 118, 121

```tsx
  const close = (): void => {
    // Under way: closing would look like a Cancel.
    if (!pending) onClose()
  }
  const remove = async (): Promise<void> => {
    if (await ask('schedules.delete', schedule.id)) onClose()
  }
```

- Что делает: Cancel и Esc закрывают диалог, пока запрос не ушёл; отказ main остаётся в диалоге.
- Почему здесь: удаление — только кнопкой и с подтверждением, решение владельца Q9.
- Без него: закрытый посреди удаления диалог выглядел бы как отмена.
- Требование: [Что строить](../issues/07-вид-schedules.md#что-строить)
- Риски и пробелы test-ов: настоящее удаление файла проверяет e2e, который запускает CI.

## 7. Какая Session у run-а

Code: `src/renderer/schedules/ScheduleHistory.tsx:63-70` · key lines: 64, 66, 67, 69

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

## 8. Что сознательно не меняли

Run now, New schedule и редактор — Ticket 08; удаление worktree — Ticket 06; тексты окна Linked machine — Ticket 10;
страница Feature, термины и перевод — Ticket 12. `palette/commands.ts` не изменился: строка `view:schedules` строится из
registry.

- Требование: [Где в коде](../issues/07-вид-schedules.md#где-в-коде)

## 9. Как проверено

`node scripts/vitest-electron.mjs test/unit/schedules-view.test.tsx test/unit/view-buttons.test.ts` — exit 0, до кода
красные; `test/unit/schedule-store.test.ts` и `test/unit/link-access.test.ts` — exit 0; `pnpm typecheck` и `pnpm lint` —
exit 0. `gate fast` красный: первый запуск — все test-ы прошли, но fake main в `acceptance-view.test.tsx` не отвечал на
`schedules.list` (исправлено), второй — 12 test-ов слежения за файлами и сроков под нагрузкой Mac, которых diff не
касается; они не перезапускались. 27 мутантов, все красные. E2e и снимки обеих тем — CI.

- Требование: [Test-ы](../issues/07-вид-schedules.md#test-ы)

## Проверить себя

1. Почему событие несёт только id Project-а, а не сам Schedule?
   - Ответ: Linked machine видит не все Project-ы; что показать, решает `schedules.list`, который уже фильтрует
   - Строки: `src/main/ipc/schedules.ts:113-119`
2. Что увидит окно, если три правки пришли, пока main отвечает?
   - Ответ: один следующий вопрос и его ответ последним
   - Строки: `src/renderer/schedules/useSchedules.ts:24-37`
3. Почему у Missed нет «Session not found», а у Error без Session есть?
   - Ответ: у Missed run не начинался, Session и не ждали; Error начался и Session должен был иметь
   - Строки: `src/renderer/schedules/ScheduleHistory.tsx:63-70`
