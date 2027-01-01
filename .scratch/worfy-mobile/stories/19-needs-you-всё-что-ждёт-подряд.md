# Code story — worfy-mobile 19: Needs you: всё, что ждёт, подряд

Kind: pr · Epic: worfy-mobile · Ticket: 19 · PR: - · Language: ru

## 1. Что было не так

Телефон показывал, что ждёт человека, только внутри каждого Project-а. На разрешение и вопрос агента можно было ответить, а Ticket с вопросом и остановленный run говорили «Open on the computer». Чтобы ответить на всё, приходилось обходить Project-ы по одному.

- Требование: [Что получает человек](../issues/19-needs-you-всё-что-ждёт-подряд.md#что-получает-человек)

## 2. У каждого вида есть своё место

Code: `mobile/src/data/needs.ts:90-105` · key lines: 90, 99, 102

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

Code: `mobile/src/data/queue.ts:77-87` · key lines: 84, 86

```ts
      const numbers = [[asksMore, 'more to answer'], [counts.review, 'to review'], [counts.accept, 'to accept']] as const
      for (const [count, word] of numbers) {
        if (count === 0) continue
        there.push({ key: `${computer.id} ${id} ${word}`, computer: computer.id, project: id, ask: null, title: whole, tone: 'waits', word: `${count} ${word}${old}`, line: 'Open on the computer', at: null, count, pale, open: false })
      }
    }
  }
  const rank = ({ key, at }: QueueRow): number => (sent.has(key) ? 2 : at === null ? 1 : 0)
  const folded = [...homes.values()].some(({ projects }) => projects?.some(({ counts }) => counts.review > 1 || counts.accept > 1))
  return { rows: rows.sort((a, b) => rank(a) - rank(b) || (a.at ?? 0) - (b.at ?? 0)), there, waits, folded, unsure }
}
```

- Что делает: ставит первым то, что ждёт дольше всех, потом то, у чего времени нет, и последними Ticket-ы, ответ на которые уже отправлен. Review, Accept и пункты сверх присланных идут отдельными строками с числом.
- Почему здесь: Ticket просит один порядок для двух компьютеров и Review и Accept строкой с числом.
- Без него: пункты шли бы по компьютерам, и самый старый мог оказаться в середине списка.
- Требование: [Что строить](../issues/19-needs-you-всё-что-ждёт-подряд.md#что-строить)
- Риски и пробелы test-ов: порядок считается по часам компьютеров. Если часы двух компьютеров расходятся, порядок между ними сдвинется на эту разницу; test-а на это нет.

## 4. Порядок держится, пока человек внутри

Code: `mobile/src/data/queue.ts:117-130` · key lines: 120, 127, 129

```ts
export function roundOf(before: readonly string[], rows: readonly QueueRow[], here: string, unsure: readonly string[] = []): string[] {
  const now = new Set(rows.map(({ key }) => key))
  const known = new Set(before)
  return [...before.filter((key) => key === here || now.has(key) || unsure.some((start) => key.startsWith(start))), ...rows.map(({ key }) => key).filter((key) => !known.has(key))]
}

/** Where the person is in a `round`: «2 of 4» of what still waits, '' when this one does not; the next one after it, and how many are left beside it. */
export function standing(round: readonly string[], rows: readonly QueueRow[], here: string): { title: string; next: QueueRow | null; left: number } {
  const open = new Map(rows.filter((row) => row.open).map((row) => [row.key, row]))
  const at = round.indexOf(here)
  const others = [...round.slice(at + 1), ...round.slice(0, Math.max(0, at))].filter((key) => open.has(key))
  const place = round.filter((key) => open.has(key)).indexOf(here)
  return { title: place < 0 ? '' : `${place + 1} of ${open.size}`, next: open.get(others[0] ?? '') ?? null, left: others.length }
}
```

- Что делает: помнит порядок, в котором человек встретил пункты. Новое встаёт в конец, исчезнувшее уходит, а пункт на экране остаётся. «2 of 4» считает только то, на что ещё можно ответить; Next идёт по кругу.
- Почему здесь: Ticket просит «1 of 4», Next и «Already answered» на исчезнувшем пункте. Правило держит чистая функция, чтобы его проверял test без экрана.
- Без него: новый старый Ticket сдвигал бы пункт, который человек читает, и Next пропускал бы пункты.
- Требование: [Готово, когда](../issues/19-needs-you-всё-что-ждёт-подряд.md#готово-когда)
- Риски и пробелы test-ов: порядок живёт, пока открыта страница. После возврата в список и нового входа он строится заново.

## 5. Перед ответом телефон смотрит в свежий список

Code: `mobile/src/data/asks.ts:121-127` · key lines: 123, 125, 126

```ts
  const waits = (place: AskPlace) => async (): Promise<boolean> => {
    const { fresh, problem } = home.get().get(place.computer) ?? NO_HOME
    if (!fresh) throw problem === '' ? new NotConnected('No connection') : new NotDone(`Not sent: ${problem}`)
    const { project, ask } = here(place)
    if (project === undefined || standsOf(project, ask !== undefined, false) === 'unsure') throw new NotDone(`Not sent: the list of ${nameOf(place.computer)} ${NOT_KNOWN}`)
    return ask !== undefined && !isSent(ask)
  }
```

- Что делает: перед отправкой проверяет, что пункт ещё ждёт, что это тот же вопрос и что на него не ответили. По старому списку ничего не отправляет. Если пункта в списке нет, а список не говорит, что прочитал всё, это «не отправлено», а не «уже отвечено».
- Почему здесь: компьютер сам присылает каждое изменение списка, поэтому отдельного запроса нет. worfy даёт следующему вопросу Ticket-а тот же id, поэтому сравнивается и текст с временем.
- Без него: ответ на прошлый вопрос ушёл бы в новый.
- Требование: [Готово, когда](../issues/19-needs-you-всё-что-ждёт-подряд.md#готово-когда)
- Риски и пробелы test-ов: между изменением на компьютере и приходом списка есть доли секунды. Ответ в этот промежуток уйдёт Orchestrator-у как ещё одно сообщение.

## 6. Ответ на Ticket — два вызова

Code: `mobile/src/data/asks.ts:183-196` · key lines: 188, 190, 194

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

Code: `mobile/src/data/asks.ts:130-144` · key lines: 139, 142

```ts
  const goes = (place: AskPlace): Promise<boolean> =>
    new Promise((done) => {
      const end = (went: boolean): void => {
        stop()
        clearTimeout(timer)
        done(went)
      }
      const look = (): void => {
        const { project, ask } = here(place)
        if (home.get().get(place.computer)?.fresh === true && project !== undefined && standsOf(project, ask !== undefined, false) === 'gone') end(true)
      }
      const stop = home.subscribe(look)
      const timer = setTimeout(() => end(false), settle)
      look()
    })
```

- Что делает: после Resume, Dismiss, Continue и остальных ждёт, пока список, в котором прочитано всё, скажет, что пункта больше нет. Через 15 секунд говорит, что компьютер принял нажатие. Это своё состояние, `taken`: оно само становится «Done», когда пункт уйдёт.
- Почему здесь: правило приложения — показывать сделанное, когда его показывает список компьютера (`mobile/README.md`). Почему именно 15 секунд — not recorded.
- Без него: телефон говорил бы «Done» о run-е, который не пошёл.
- Требование: [Что строить](../issues/19-needs-you-всё-что-ждёт-подряд.md#что-строить)
- Риски и пробелы test-ов: пункт может уйти по другой причине, например его закрыли на компьютере. Для человека результат тот же.

## 8. Чего нет в списке, то ещё не закончено

Code: `mobile/src/data/needs.ts:387-401` · key lines: 394, 397, 399

```ts
  function listed(computer: string, places: readonly AskPlace[], whole: ReadonlySet<string>): void {
    const there = new Set(places.map(keyOf))
    for (const key of new Set([...replies.keys(), ...drafts.keys()])) {
      if (!key.startsWith(`${computer}  `)) continue
      const reply = replies.get(key)
      if (!there.has(key)) {
        // The id of a Project is the name of its folder and a hash, so it may have spaces.
        if (![...whole].some((id) => key.startsWith(`${computer}  ${id} `))) continue
        gone.add(key)
        drafts.delete(key)
        if (reply?.state === 'taken') set(key, { state: 'sent', words: reply.words })
        if (reply?.state === 'unknown' && reply.problem !== LEFT) set(key, { ...reply, problem: LEFT })
      } else if (gone.delete(key) && reply !== undefined && reply.state !== 'held' && reply.state !== 'sending') set(key, null)
    }
  }
```

- Что делает: по каждому новому списку решает, что стало с ответами. `whole` — Project-ы, чей список прочитал всё, что ждёт. Без этого исчезнувший пункт не меняет ничего: ни отметку, ни набранный текст. Пункт, который ушёл и вернулся, ждёт заново.
- Почему здесь: после нового соединения первый список может прийти без Ask-ов. Телефон принимал это за «больше не ждёт», забывал свой ответ и предлагал ответить ещё раз.
- Без него: Orchestrator получал бы второй ответ, а набранный текст пропадал бы от одного запоздавшего списка.
- Требование: [Что строить](../issues/19-needs-you-всё-что-ждёт-подряд.md#что-строить)
- Риски и пробелы test-ов: если пункт ушёл и вернулся между двумя списками, телефон этого не увидит. Тогда его отличает только другое время.

## 9. Компьютер говорит, что прочитал всё

Code: `src/main/home/sources.ts:479-488` · key lines: 484, 487

```ts
        within<Pick<HomeFacts, 'asks' | 'asksRead'>>(
          asking,
          `the Asks of ${id}`,
          async () => {
            const list = heard.asks.get(id) ?? (await parts.asks().list(id, words)).asks
            return { asks: list, asksRead: parts.asks().whole(id) }
          },
          { asks: [], asksRead: false },
          (known) => ({ ...known, asksRead: false }),
        ),
```

- Что делает: рядом со списком Ask-ов отдаёт телефону `asksRead`: они прочитаны для этого ответа, и все. Если источник не успел за 2 секунды, уходит прежний список с `asksRead: false`.
- Почему здесь: только компьютер знает, пуст ли список на самом деле. `whole` хранилища Ask-ов добавляет второй случай: не прочитались Ticket-ы, журнал, состояние Autopilot-а или Schedule-ы.
- Без него: телефон не отличал бы «ничего не ждёт» от «ещё не прочитано».
- Требование: [Готово, когда](../issues/19-needs-you-всё-что-ждёт-подряд.md#готово-когда)
- Риски и пробелы test-ов: worfy без этого поля телефон понимает как «неизвестно». Нажатие там остаётся «компьютер принял» и не становится «Done».

## 10. Страница ведёт к следующему, но сама не уходит

Code: `mobile/src/screens/need.tsx:42-68` · key lines: 48, 55, 65

```tsx
export function NeedScreen({ navigation, route }: Screen) {
  const { computer, project, ask } = route.params
  const { rows, unsure } = useQueue()
  const here = `${computer} ${project} ${ask}`
  const [before, setBefore] = useState<readonly string[]>([])
  const round = useMemo(() => roundOf(before, rows, here, unsure), [before, rows, here, unsure])
  if (round.join('\n') !== before.join('\n')) setBefore(round)
  const { title: place, next, left } = standing(round, rows, here)
  // What does not wait any more has no place among those that do: then the title only says whose it is.
  const title = place === '' ? (projectOf(lists.get(), computer, project)?.name ?? '') : place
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
        {unsure.length === 0 ? 'Nothing else waits for you here.' : 'Nothing else is in the list now.'}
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

## 11. Tab-ы и число

Code: `mobile/src/App.tsx:64-78` · key lines: 66, 73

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
        options={{ title: 'Overview', tabBarIcon: OverviewSign, tabBarBadge: waits === 0 ? undefined : waits, tabBarAccessibilityLabel: waits === 0 ? 'Overview' : `Overview, ${waitWords(waits)}`, tabBarButtonTestID: 'tab-overview' }}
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

## 12. Нажатый push ведёт на Overview

Code: `mobile/src/push/push.ts:127-142` · key lines: 134, 135, 142

```ts
export function toOverview(root: Shown | undefined): Step[] {
  const steps: Step[] = []
  const pop = ({ key, index = 0 }: Shown): void => void (key !== undefined && index > 0 && steps.push({ type: 'POP_TO_TOP', target: key }))
  if (root === undefined) return steps
  pop(root)
  const tabs = root.routes[0]?.state
  if (tabs?.key === undefined) return steps
  const at = tabs.routes.findIndex(({ name }) => name === 'OverviewTab')
  if (at !== (tabs.index ?? 0)) steps.push({ type: 'JUMP_TO', payload: { name: 'OverviewTab' }, target: tabs.key })
  const own = tabs.routes[at]?.state
  if (own !== undefined) pop(own)
  return steps
}

/** Whether a thing may open over the page `name`. Only over the one the push led to: nobody is taken away from where they went since. */
export const mayOpen = (name: string | undefined): boolean => name === 'Overview'
```

- Что делает: закрывает открытые страницы, переходит на tab Overview и разрешает открыть пункт поверх него.
- Почему здесь: push ждал страницу `Home`, а с tab-ами открыта всегда страница внутри неё.
- Без него: нажатый push открывал бы приложение, но не пункт.
- Требование: [Что строить](../issues/19-needs-you-всё-что-ждёт-подряд.md#что-строить)
- Риски и пробелы test-ов: `mobile/test/way.test.ts` ведёт настоящие router-ы React Navigation, UI test нажимает подставной push в Simulator. Настоящий push на iPhone не проверен.

## 13. Что сознательно не меняли

Новых каналов нет, и ни одному каналу не открыт доступ: Schedule на паузе остаётся на компьютере. Tab-а Assistant нет, пока нет его Ticket-а. Poll ведёт в чат. Окно worfy не тронуто: сообщения Orchestrator-у собирают те же функции, что и в окне. В `src/shared` добавлено одно поле, `asksRead`.

## 14. Как проверено

Test-ы в Node отвечают настоящему `LinkService`: Ticket читается целиком, ответ и отметка доходят по одному разу. Опоздавшие Ask-и проверены с настоящим `HomeKeeper`: ответ не предложен и не отправлен второй раз. Порядок, раунд, сбой отметки, обрыв связи, старый список и каждое действие над остановленным проверены на подставном соединении. В Simulator Overview проходят девять UI test-ов на двух придуманных компьютерах, в светлой теме, в тёмной и с крупным текстом. Не проверено: настоящий iPhone, VoiceOver вслух и окно worfy рядом с телефоном.

- Требование: [Готово, когда](../issues/19-needs-you-всё-что-ждёт-подряд.md#готово-когда)

## Проверить себя

1. Сообщение дошло до Orchestrator-а, а у компьютера кончилось место на диске. Что увидит человек и можно ли ответить ещё раз?
   - Ответ: «You answered» и объяснение, что отметка не сохранилась. Ответить снова нельзя, хотя Ticket ещё стоит в списке: иначе Orchestrator получил бы два ответа.
   - Строки: `mobile/src/data/asks.ts:183-196`
2. Человек читает второй пункт из трёх, и приходит Ticket, который ждёт дольше всех. Куда поведёт Next?
   - Ответ: к третьему, как и раньше. Новый Ticket встал в конец раунда; первым он будет, когда человек войдёт из списка заново.
   - Строки: `mobile/src/data/queue.ts:117-130`
3. Человек нажал Resume, компьютер ответил без ошибки, и тут связь пропала и вернулась. Первый список пришёл без Ask-ов: они не прочитались вовремя. Скажет ли страница «Done»?
   - Ответ: нет. В этом списке `asksRead: false`, и пункт считается не законченным, а неизвестным. «Done» появится, когда его не будет в списке, который прочитал всё.
   - Строки: `mobile/src/data/asks.ts:130-144`, `src/main/home/sources.ts:479-488`
