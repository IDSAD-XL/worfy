# Code story — worfy-mobile 19: Needs you: всё, что ждёт, подряд

Kind: pr · Epic: worfy-mobile · Ticket: 19 · PR: - · Language: ru

## 1. Что было не так

Телефон показывал, что ждёт человека, только внутри каждого Project-а. На разрешение и вопрос агента можно было ответить, а Ticket с вопросом и остановленный run говорили «Open on the computer». Чтобы ответить на всё, приходилось обходить Project-ы по одному.

- Требование: [Что получает человек](../issues/19-needs-you-всё-что-ждёт-подряд.md#что-получает-человек)

## 2. У каждого вида есть своё место

Code: `mobile/src/data/needs.ts:84-99` · key lines: 84, 93, 96

```ts
export const PAGES: Readonly<Record<AskKind, 'answer' | 'ticket' | 'resume' | 'chat' | 'computer' | 'row'>> = {
  'session-question': 'answer',
  permission: 'answer',
  'run-cut-off': 'resume',
  'run-failed': 'resume',
  'session-error': 'resume',
  'session-cut-off': 'resume',
  'side-effects': 'resume',
  // `schedules.resume` is not open to a Linked machine.
  'schedule-paused': 'computer',
  ticket: 'ticket',
  'product-session': 'chat',
  'pull-requests': 'row',
  'schedule-accept': 'row',
  checks: 'row',
}
```

- Что делает: для каждого вида Ask-а говорит, где на него отвечают: на своей странице, в чате, на компьютере или это только строка с числом.
- Почему здесь: Ticket требует, чтобы был показан каждый вид из `ASK_KINDS`, а новый вид без экрана делал test красным. `Record<AskKind, …>` не компилируется без новой строки.
- Без него: новый вид Ask-а в worfy молча не попал бы на телефон.
- Требование: [Готово, когда](../issues/19-needs-you-всё-что-ждёт-подряд.md#готово-когда)
- Риски и пробелы test-ов: `mobile/test/queue.test.ts` идёт по списку `ASK_KINDS`. Вид из более новой worfy этому приложению неизвестен и ведёт на компьютер.

## 3. Один порядок на все компьютеры

Code: `mobile/src/data/queue.ts:70-79` · key lines: 77, 78

```ts
      const numbers = [[asksMore, 'more to answer'], [counts.review, 'to review'], [counts.accept, 'to accept']] as const
      for (const [count, word] of numbers) {
        if (count === 0) continue
        there.push({ key: `${computer.id} ${id} ${word}`, computer: computer.id, project: id, ask: null, title: whole, tone: 'waits', word: `${count} ${word}${old}`, line: 'Open on the computer', at: null, count, pale, open: false })
      }
    }
  }
  const rank = ({ key, at }: QueueRow): number => (sent.has(key) ? 2 : at === null ? 1 : 0)
  return { rows: rows.sort((a, b) => rank(a) - rank(b) || (a.at ?? 0) - (b.at ?? 0)), there, waits }
}
```

- Что делает: ставит первым то, что ждёт дольше всех, потом то, у чего времени нет, и последними Ticket-ы, ответ на которые уже отправлен. Review, Accept и пункты сверх присланных идут отдельными строками с числом.
- Почему здесь: Ticket просит один порядок для двух компьютеров и Review и Accept строкой с числом.
- Без него: пункты шли бы по компьютерам, и самый старый мог оказаться в середине списка.
- Требование: [Что строить](../issues/19-needs-you-всё-что-ждёт-подряд.md#что-строить)
- Риски и пробелы test-ов: порядок считается по часам компьютеров. Если часы двух компьютеров расходятся, порядок между ними сдвинется на эту разницу; test-а на это нет.

## 4. Порядок держится, пока человек внутри

Code: `mobile/src/data/queue.ts:95-108` · key lines: 98, 105, 107

```ts
export function roundOf(before: readonly string[], rows: readonly QueueRow[], here: string): string[] {
  const now = new Set(rows.map(({ key }) => key))
  const known = new Set(before)
  return [...before.filter((key) => key === here || now.has(key)), ...rows.map(({ key }) => key).filter((key) => !known.has(key))]
}

/** Where the person is in a `round`: «2 of 4» of what still has to be answered, the next one after it, and how many are left beside it. */
export function standing(round: readonly string[], rows: readonly QueueRow[], here: string): { title: string; next: QueueRow | null; left: number } {
  const open = new Map(rows.filter((row) => row.open).map((row) => [row.key, row]))
  const at = round.indexOf(here)
  const others = [...round.slice(at + 1), ...round.slice(0, Math.max(0, at))].filter((key) => open.has(key))
  const place = round.filter((key) => open.has(key)).indexOf(here)
  return { title: place < 0 ? 'Waits for you' : `${place + 1} of ${open.size}`, next: open.get(others[0] ?? '') ?? null, left: others.length }
}
```

- Что делает: помнит порядок, в котором человек встретил пункты. Новое встаёт в конец, исчезнувшее уходит, а пункт на экране остаётся. «2 of 4» считает только то, на что ещё можно ответить; Next идёт по кругу.
- Почему здесь: Ticket просит «1 of 4», Next и «Already answered» на исчезнувшем пункте. Правило держит чистая функция, чтобы его проверял test без экрана.
- Без него: новый старый Ticket сдвигал бы пункт, который человек читает, и Next пропускал бы пункты.
- Требование: [Готово, когда](../issues/19-needs-you-всё-что-ждёт-подряд.md#готово-когда)
- Риски и пробелы test-ов: порядок живёт, пока открыта страница. После возврата в список и нового входа он строится заново.

## 5. Перед ответом телефон смотрит в свежий список

Code: `mobile/src/data/asks.ts:114-119` · key lines: 116, 118

```ts
  const waits = (place: AskPlace) => async (): Promise<boolean> => {
    const { fresh, problem } = home.get().get(place.computer) ?? NO_HOME
    if (!fresh) throw problem === '' ? new NotConnected('No connection') : new NotDone(`Not sent: ${problem}`)
    const { ask } = here(place)
    return ask !== undefined && !isSent(ask)
  }
```

- Что делает: перед отправкой проверяет, что пункт ещё ждёт, что это тот же вопрос и что на него не ответили. По старому списку ничего не отправляет.
- Почему здесь: компьютер сам присылает каждое изменение списка, поэтому отдельного запроса нет. worfy даёт следующему вопросу Ticket-а тот же id, поэтому сравнивается и текст с временем.
- Без него: ответ на прошлый вопрос ушёл бы в новый.
- Требование: [Готово, когда](../issues/19-needs-you-всё-что-ждёт-подряд.md#готово-когда)
- Риски и пробелы test-ов: между изменением на компьютере и приходом списка есть доли секунды. Ответ в этот промежуток уйдёт Orchestrator-у как ещё одно сообщение.

## 6. Ответ на Ticket — два вызова

Code: `mobile/src/data/asks.ts:169-182` · key lines: 174, 176, 180

```ts
        async tell() {
          const { project } = here(place)
          const orchestrator = project?.orchestrator?.sessionId ?? null
          if (project === undefined || orchestrator === null) throw new NotDone(none())
          const running = isRunning(project)
          await send(computer, orchestrator, answer.kind === 'done' ? ticketActionDoneMessage(ticket, running) : ticketAnswerMessage(ticket, answer.text, running, answer.kind), none())
          try {
            await transport.call(computer, asksAnswerSent, { projectId, epic: ticket.epic, num: ticket.num })
            return { counts: true, note: 'The Orchestrator records it in the Ticket.' }
          } catch (error) {
            const why = error instanceof NotConnected || error instanceof Unanswered || error instanceof MaybeDone ? 'the connection was lost' : (error as Error).message
            return { counts: true, note: `The answer went to the Orchestrator, but ${nameOf(computer)} did not keep that it is sent: ${why}. It stays in the list until the Orchestrator has recorded it, and the phone does not send it twice.` }
          }
        },
```

- Что делает: отправляет сообщение Orchestrator-у, потом ставит отметку «отправлено». Отметка не прошла — ответ всё равно засчитан, а страница говорит, что случилось.
- Почему здесь: Ticket называет оба вызова, `ticketAnswerMessage` и `asks.answerSent`, и требует не повторять первый из-за второго.
- Без него: сбой отметки выглядел бы как «не отправлено», человек ответил бы ещё раз, и Orchestrator получил бы два ответа.
- Требование: [Готово, когда](../issues/19-needs-you-всё-что-ждёт-подряд.md#готово-когда)
- Риски и пробелы test-ов: отметка не повторяется и позже, поэтому Ticket остаётся в списке, пока Orchestrator его не запишет. После нового запуска приложения телефон не помнит, что уже ответил.

## 7. «Done» говорит список, а не нажатие

Code: `mobile/src/data/asks.ts:123-134` · key lines: 130, 132

```ts
  const goes = (place: AskPlace): Promise<boolean> =>
    new Promise((done) => {
      const end = (went: boolean): void => {
        stop()
        clearTimeout(timer)
        done(went)
      }
      const look = (): void => void (isFresh(place) && here(place).ask === undefined && end(true))
      const stop = home.subscribe(look)
      const timer = setTimeout(() => end(false), settle)
      look()
    })
```

- Что делает: после Resume, Dismiss, Continue и остальных ждёт, пока пункт уйдёт из свежего списка компьютера. Через 15 секунд говорит, что компьютер принял нажатие, а пункт остался.
- Почему здесь: правило приложения — показывать сделанное, когда его показывает список компьютера (`mobile/README.md`). Почему именно 15 секунд — not recorded.
- Без него: телефон говорил бы «Done» о run-е, который не пошёл.
- Требование: [Что строить](../issues/19-needs-you-всё-что-ждёт-подряд.md#что-строить)
- Риски и пробелы test-ов: пункт может уйти по другой причине, например его закрыли на компьютере. Для человека результат тот же.

## 8. Тот же пункт, который вернулся, ждёт заново

Code: `mobile/src/data/needs.ts:379-390` · key lines: 384, 388

```ts
  function listed(computer: string, places: readonly AskPlace[]): void {
    const there = new Set(places.map(keyOf))
    for (const key of new Set([...replies.keys(), ...drafts.keys()])) {
      if (!key.startsWith(`${computer}  `)) continue
      const reply = replies.get(key)
      if (!there.has(key)) {
        gone.add(key)
        drafts.delete(key)
        if (reply?.state === 'unknown' && reply.problem !== LEFT) set(key, { ...reply, problem: LEFT })
      } else if (gone.delete(key) && reply !== undefined && reply.state !== 'held' && reply.state !== 'sending') set(key, null)
    }
  }
```

- Что делает: по каждому новому списку забывает ответ, чей пункт ушёл и появился снова. Об ответе с неизвестной судьбой говорит, что пункт больше не ждёт.
- Почему здесь: у таких пунктов нет своего id запроса, как у разрешения, и спросить о них компьютер нельзя.
- Без него: run, который прервался второй раз, стоял бы с «Done» от первого раза и без кнопок.
- Требование: [Что строить](../issues/19-needs-you-всё-что-ждёт-подряд.md#что-строить)
- Риски и пробелы test-ов: если пункт ушёл и вернулся между двумя списками, телефон этого не увидит. Тогда его отличает только другое время.

## 9. Страница ведёт к следующему, но сама не уходит

Code: `mobile/src/screens/need.tsx:42-66` · key lines: 48, 53, 63

```tsx
export function NeedScreen({ navigation, route }: Screen) {
  const { computer, project, ask } = route.params
  const { rows } = useQueue()
  const here = `${computer} ${project} ${ask}`
  const [before, setBefore] = useState<readonly string[]>([])
  const round = useMemo(() => roundOf(before, rows, here), [before, rows, here])
  if (round.join('\n') !== before.join('\n')) setBefore(round)
  const { title, next, left } = standing(round, rows, here)
  const to = next?.key
  useLayoutEffect(() => {
    const go = next?.ask == null ? null : { computer: next.computer, project: next.project, ask: next.ask }
    navigation.setOptions({ title, headerRight: go === null ? undefined : () => <BarButton title="Next" onPress={() => navigation.setParams(go)} /> })
    // A row is another object with every change at a computer.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [navigation, title, to])
  const onward =
    next?.ask == null ? (
      <Words look="small" color="muted" testID="need-last">
        Nothing else waits for you here.
      </Words>
    ) : (
      <Button title="Next" note={left === 1 ? '1 more waits' : `${left} more wait`} onPress={() => navigation.setParams({ computer: next.computer, project: next.project, ask: next.ask! })} />
    )
  return <Thing key={here} navigation={navigation} route={route} onward={onward} />
}
```

- Что делает: ставит «1 of 6» в заголовок и Next в угол, а под отправленным ответом — большую кнопку Next. Следующий пункт открывается в той же странице, поэтому Back возвращает сразу в список.
- Почему здесь: Ticket просит «1 of 4» и Next на странице пункта. Сам переход делает только нажатие, чтобы Undo не ушёл с экрана.
- Без него: после каждого ответа нужно было бы возвращаться в список.
- Требование: [Что строить](../issues/19-needs-you-всё-что-ждёт-подряд.md#что-строить)
- Риски и пробелы test-ов: страницу проверяет UI test в Simulator на придуманных компьютерах, на настоящем iPhone она не открывалась.

## 10. Tab-ы и число

Code: `mobile/src/App.tsx:58-72` · key lines: 60, 67

```tsx
function TabsScreen() {
  const theme = useTheme()
  const { waits } = useQueue()
  return (
    // The bar has one height, as every bar of iOS, so its letters do not grow; VoiceOver reads what the number is of.
    <Tab.Navigator screenOptions={{ headerShown: false, tabBarAllowFontScaling: false, tabBarLabelStyle: { fontSize: 12 }, tabBarActiveTintColor: theme.accent, tabBarInactiveTintColor: theme.muted, tabBarBadgeStyle: { backgroundColor: theme.blockedText, color: theme.onBadge } }}>
      <Tab.Screen
        name="OverviewTab"
        component={OverviewTab}
        options={{ title: 'Overview', tabBarIcon: OverviewSign, tabBarBadge: waits === 0 ? undefined : waits, tabBarAccessibilityLabel: waits === 0 ? 'Overview' : `Overview, ${waits} wait for you`, tabBarButtonTestID: 'tab-overview' }}
      />
      <Tab.Screen name="ProjectsTab" component={ProjectsTab} options={{ title: 'Projects', tabBarIcon: ProjectsSign, tabBarAccessibilityLabel: 'Projects', tabBarButtonTestID: 'tab-projects' }} />
    </Tab.Navigator>
  )
}
```

- Что делает: приложение открывается на Overview, и до первого ответа два нажатия. Число на tab-е — `counts.waits` всех Project-ов.
- Почему здесь: Ticket просит tab Overview и число на нём. Число берётся у worfy, а не считается по списку: в списке не больше двадцати пунктов Project-а, а pull request-ы и проверки приходят только числом.
- Без него: до первого ответа было бы три нажатия, через Project.
- Требование: [Готово, когда](../issues/19-needs-you-всё-что-ждёт-подряд.md#готово-когда)
- Риски и пробелы test-ов: число может быть больше «of 6» на странице. Разницу объясняет раздел «On the computer», а pull request-ы и проверки видны там как «to review» и «to accept».

## 11. Что сознательно не меняли

Новых каналов нет, и ни одному каналу не открыт доступ: Schedule на паузе остаётся на компьютере. Tab-а Assistant нет, пока нет его Ticket-а. Poll ведёт в чат. Код окна worfy и `src/shared` не тронуты: сообщения Orchestrator-у собирают те же функции, что и в окне.

## 12. Как проверено

Test-ы в Node отвечают настоящему `LinkService`: Ticket читается целиком, ответ и отметка доходят по одному разу. Порядок, раунд, сбой отметки, обрыв связи, старый список и каждое действие над остановленным проверены на подставном соединении. В Simulator пройдены семь UI test-ов на двух придуманных компьютерах, в светлой и тёмной теме; страницы сняты и с крупным текстом. Не проверено: настоящий iPhone, VoiceOver вслух и окно worfy рядом с телефоном.

- Требование: [Готово, когда](../issues/19-needs-you-всё-что-ждёт-подряд.md#готово-когда)

## Проверить себя

1. Сообщение дошло до Orchestrator-а, а у компьютера кончилось место на диске. Что увидит человек и можно ли ответить ещё раз?
   - Ответ: «You answered» и объяснение, что отметка не сохранилась. Ответить снова нельзя, хотя Ticket ещё стоит в списке: иначе Orchestrator получил бы два ответа.
   - Строки: `mobile/src/data/asks.ts:169-182`
2. Человек читает второй пункт из трёх, и приходит Ticket, который ждёт дольше всех. Куда поведёт Next?
   - Ответ: к третьему, как и раньше. Новый Ticket встал в конец раунда; первым он будет, когда человек войдёт из списка заново.
   - Строки: `mobile/src/data/queue.ts:95-108`
3. Человек нажал Resume, компьютер ответил без ошибки, и тут пропала связь. Скажет ли страница «Done»?
   - Ответ: нет. Старый список ничего не доказывает, поэтому через 15 секунд страница попросит посмотреть на компьютер.
   - Строки: `mobile/src/data/asks.ts:123-134`
