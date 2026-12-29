# Code story — worfy-polish 584: Assistant: пробуждения и карточки второй машины, мелочи

Kind: pr · Epic: worfy-polish · Ticket: 584 · PR: - · Language: ru

## 1. Что было не так

После ticket-ов 566 (пробуждения Assistant-а) и 573 (одно предложение, одна Session) остались мелочи. Assistant берёг последнее пробуждение дня на
утро, до которого счёт всё равно начнётся заново, и называл следующей проверкой время, когда предел ещё не пустит. Пункт держался за Session,
которой уже нет. Строка Journal о Schedule-е Demo Project-а уходила на другую машину. Причина в пустом поле чата обрезалась в узкой панели.

- Требование: [Что делаем](../issues/584-assistant-пробуждения-и-две-машины-мелочи.md#что-делаем)

## 2. Что бережётся на утро

Code: `src/main/assistant/wake/planner.ts:293-298` · key lines: 294, 298

```ts
    // The wakes of the day are the morning's only when work hours start before the count of the day starts anew.
    const kept = !inWorkHours(now, hours) && nextWorkHoursStart(now, hours) < nextLocalMidnight(now) ? groups.filter((group) => tries(group[0]!) === 0).length : null
    for (const [n, carried] of [all.filter((item) => most(item) === Number.POSITIVE_INFINITY), ...groups].entries()) {
      if (carried.length === 0) continue
      // An urgent one that broke alone tries at night too, but leaves each group that waits for the morning a wake.
      if (tries(carried[0]!) > 0 && kept !== null && this.wakesLeft() <= kept) continue
```

- Что делает: бережёт пробуждения для групп, которые ждут утра, только если рабочие часы начнутся до местной полуночи.
- Почему здесь: ticket называет этот файл и это правило.
- Без него: вечером срочный пункт, который уже оборвал Session в одиночку, ждёт до полуночи ради пробуждений, которые утру не достанутся.
- Требование: [Что делаем](../issues/584-assistant-пробуждения-и-две-машины-мелочи.md#что-делаем)
- Риски и пробелы test-ов: порядок групп не менялся, его теперь держит test: первой идёт более длинная группа, даже если срочный пункт в короткой.

## 3. Когда смотреть в следующий раз

Code: `src/main/assistant/wake/planner.ts:435-440` · key lines: 436, 437, 439

```ts
    // With the wakes of the day used nothing but a try goes before midnight.
    const first = this.wakesLeft() > 0 || this.state.trouble?.outside === true ? now : nextLocalMidnight(now)
    if (!inWorkHours(now, hours)) return Math.min(Math.max(nextWorkHoursStart(now, hours), first), retry)
    const together = this.ready(items, now).ready.filter((item) => this.mostWith(item.id) === Number.POSITIVE_INFINITY)
    const next = Math.min(together.length > 0 ? Math.max(this.batchDueAt(together, now), first) : Number.POSITIVE_INFINITY, retry)
    return next === Number.POSITIVE_INFINITY ? null : next
```

- Что делает: при исчерпанном дневном пределе называет момент не раньше полуночи. После причины не в пунктах (нет сети, отказ Limits) попытка идёт сверх предела, и для неё время прежнее.
- Почему здесь: ticket называет `nextCheckAt`.
- Без него: worfy просыпается к началу рабочих часов, где предел его не пустит.
- Требование: [Что делаем](../issues/584-assistant-пробуждения-и-две-машины-мелочи.md#что-делаем)
- Риски и пробелы test-ов: предел, поднятый в настройках посреди дня, этим местом не занимается.

## 4. Session, до которой уже не дойти

Code: `src/main/assistant/window/view.ts:1128-1138` · key lines: 1131, 1137

```ts
  private madeOf({ kind, id, version }: Suggestion): StartedOf['node'] {
    const node = this.load().starts?.find((made) => made.kind === kind && made.id === id && made.version === version)?.node
    if (node === undefined) return undefined
    const gone = isForeign(node.projectId) ? this.leftPair(node.projectId) : this.deps.hasNode?.(node.projectId, node.nodeId) === false
    return gone ? undefined : node
  }

  /** Whether `projectId` is of a Machine this one is in no pair with any more, or a Project the other Machine no longer has. */
  private leftPair(projectId: string): boolean {
    return isForeign(projectId) && !this.away(projectId) && !this.deps.projects().some((project) => project.id === projectId)
  }
```

- Что делает: считает чужую Session удалённой, если её Project-а нет в общем списке пары, а спросить о нём можно. Пока машину спросить нельзя, пометка держится.
- Почему здесь: ticket называет `window/view.ts`; о том, есть ли Session, здесь уже решают для своего Canvas.
- Без него: после конца пары пункт навсегда говорит, что Session уже начата, а начать новую не даёт.
- Требование: [Что делаем](../issues/584-assistant-пробуждения-и-две-машины-мелочи.md#что-делаем)
- Риски и пробелы test-ов: исправлена только сторона чтения, сам конец пары пишет worfy-assistant-home/05. Настоящая пара машин не проверялась.

## 5. Project-а нет, хотя список об этом ещё не знает

Code: `src/main/assistant/home/start-there.ts:38-45` · key lines: 42

```ts
export async function nodeThere({ link, call }: Pick<StartThereDeps, 'link' | 'call'>, projectId: string, nodeId: string): Promise<boolean> {
  const answer = await call(layoutGet.name, { projectId })
  const state = answer.ok ? layoutGet.output.safeParse(answer.value) : null
  if (state?.success === true) return state.data.layout.nodes.some((node) => node.id === nodeId)
  if (!answer.ok && NO_PROJECT.test(answer.error)) return false
  const { name } = link()
  throw new Error(`A Session of this was made already on ${name}, and ${name} does not say whether it is still there${answer.ok ? '' : `: ${shownReason(layoutGet.name, answer.error)}`}`)
}
```

- Что делает: ответ «No Project with id …» понимает как «Session нет», а не как «машина не ответила».
- Почему здесь: ticket называет `home/start-there.ts`: здесь Start спрашивает другую машину о прежней Session.
- Без него: Start отказывает, пока список Project-ов не перечитан.
- Требование: [Что делаем](../issues/584-assistant-пробуждения-и-две-машины-мелочи.md#что-делаем)
- Риски и пробелы test-ов: ответ узнаётся по тексту ошибки из `src/main/projects/store.ts`. Если текст там изменят, Start снова откажет; второй Session от этого не будет.

## 6. Карточка на второй машине

Code: `src/main/assistant/home/forward.ts:189-196` · key lines: 192

```ts
    /** The home does not know that a Session on a Canvas of this Machine was deleted: this Canvas does. */
    const standing = <T extends { started?: StartedView | undefined }>(card: T): T => {
      const open = card.started?.open
      if (open?.kind !== 'session' || isForeign(open.projectId) || this.deps.hasNode(open.projectId, open.nodeId)) return card
      const left = { ...card }
      delete left.started
      return left
    }
```

- Что делает: убирает «A Session was started already», если Session стояла на Canvas этой машины и её там больше нет.
- Почему здесь: ticket называет `home/forward.ts`. Экран приходит с home, а удалена ли Session, знает только эта машина.
- Без него: Open Session ведёт к тому, чего нет.
- Требование: [Что делаем](../issues/584-assistant-пробуждения-и-две-машины-мелочи.md#что-делаем)
- Риски и пробелы test-ов: на самом home слова остаются, пока Start не спросит эту машину; так было и раньше.

## 7. Какие Project-ы у изменения

Code: `src/main/assistant/calls/present.ts:845-851` · key lines: 848, 849, 850

```ts
async function projectsOf(channel: string, input: unknown, link: Reading['link'], deps: PresentDeps): Promise<string[]> {
  if (link !== null && 'projectId' in link) return [link.projectId]
  if (!isRecord(input)) return []
  if (!channel.startsWith('schedules.')) return typeof input.projectId === 'string' ? [input.projectId] : []
  const now = typeof input.id === 'string' ? (await read(deps, 'schedules.list', undefined))?.schedules.find(({ id }) => id === input.id)?.projectId : undefined
  return [now, isRecord(input.fields) ? input.fields.projectId : undefined].filter((id) => typeof id === 'string')
}
```

- Что делает: для Schedule находит Project, в котором он сейчас, и тот, куда он переходит; для остальных берёт Project из входа вызова.
- Почему здесь: карточку читают здесь до самого изменения, поэтому Project удаляемого Schedule ещё известен.
- Без него: удаление называет Schedule только по его id, и Project для строки взять негде.
- Требование: [Что делаем](../issues/584-assistant-пробуждения-и-две-машины-мелочи.md#что-делаем)
- Риски и пробелы test-ов: у Habit была та же ошибка, она исправлена тем же местом, хотя ticket называет только Schedule.

## 8. Project в строке Journal

Code: `src/main/assistant/calls/cards.ts:494-498` · key lines: 497, 498

```ts
    const { link } = change.reading
    const projects = change.projects ?? (link !== null && 'projectId' in link ? [link.projectId] : [])
    // Of a Schedule that moves: the Project local to this Machine, so that the line stays here too, else the one it is in now.
    const about = (change.machine === null ? projects.find((id) => this.deps.localOnly(id)) : undefined) ?? projects.at(-1) ?? null
    const projectId = about === null || change.machine === null ? about : idOn(change.machine.id, about)
```

- Что делает: пишет в строку Project изменения. При переходе Schedule между Project-ами выбирает тот, который живёт только здесь; для изменения на другой машине добавляет к id её имя.
- Почему здесь: ticket называет `calls/cards.ts`. Строка без Project-а считается общей и уходит на другую машину.
- Без него: название и настройки Schedule-а Demo Project-а видны на второй машине.
- Требование: [Что делаем](../issues/584-assistant-пробуждения-и-две-машины-мелочи.md#что-делаем)
- Риски и пробелы test-ов: строки, записанные раньше, остаются без Project-а до конца своих 14 дней. Поле `projects` необязательное, прежний файл читается.

## 9. Высота пустого поля

Code: `src/renderer/session/growing-field.ts:21-28` · key lines: 25, 26

```ts
  const measured = useRef<{ text: string; placeholder: string } | null>(null)
  // After each render: the placeholder is read from the field, for nothing else tells that it is another one.
  useLayoutEffect(() => {
    const element = field.current
    if (element === null || (measured.current?.text === text && measured.current.placeholder === element.placeholder)) return
    measured.current = { text, placeholder: element.placeholder }
    fit(element)
  })
```

- Что делает: измеряет поле заново, когда сменился текст или placeholder.
- Почему здесь: `scrollHeight` пустого поля в Chromium считает и placeholder, поэтому хватает измерить вовремя. Высоту поля считает только этот файл.
- Без него: при обрыве связи длинная причина обрезана на 240 px, что и видно на снимке «до».
- Требование: [Что делаем](../issues/584-assistant-пробуждения-и-две-машины-мелочи.md#что-делаем)
- Риски и пробелы test-ов: этим же кодом пользуется поле в виде Session, оно тоже растёт под свой placeholder. В jsdom высоты нет, поэтому test задаёт её сам; настоящая проверена на снимках.

## 10. Что сознательно не меняли

- Порядок групп: ticket называет его «сначала короткие группы», а код пускает первой более длинную. Поведение оставлено, test держит то, что есть.
- Конец пары и переезд Assistant-а: ими занят worfy-assistant-home/05.
- ADR-0114 и ADR-0005. Новое поле `projects` в `assistant/change-cards.json` названо в «Итоге» ticket-а.

## 11. Как проверено

- Команды с exit code и список mutant-ов стоят в «Итоге» ticket-а.
- Снимки узкой панели 240 px до и после, в светлой и тёмной теме, в headless Chrome с настоящими стилями и настоящим кодом панели.
- Не запускались e2e, окно приложения, gate fast, Windows и две настоящие машины.

## Проверить себя

### 1. Почему вечером в 20:00 пробуждение не бережётся на утро, а в 03:00 бережётся?
Ответ: дневной счёт начинается заново в полночь. Утро после 20:00 относится к новому дню со своими пробуждениями, а утро после 03:00 тратит те же самые.
Строки: `src/main/assistant/wake/planner.ts:293-298`

### 2. Почему пункт не освобождается, пока другая машина просто offline?
Ответ: тогда неизвестно, есть ли там Session, и новый Start мог бы сделать вторую. Освобождает только то, что спросить можно, а Project-а в паре нет.
Строки: `src/main/assistant/window/view.ts:1128-1138`

### 3. Schedule переходит из обычного Project-а в Demo project. Чей Project в строке Journal и почему?
Ответ: Demo project-а, в какую бы сторону ни шёл переход. Строка называет оба Project-а, поэтому она должна остаться на этой машине.
Строки: `src/main/assistant/calls/cards.ts:494-498`
