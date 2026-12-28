# Code story — worfy-polish 566: Пробуждения Assistant: верные слова и срочное первым

Kind: pr · Epic: worfy-polish · Ticket: 566 · PR: - · Language: ru

## 1. Что было не так

Когда пробуждения обрывались, Chat обещал попробовать «at once when you write to me», а пункт, сломавший три Session, всё равно ждал сутки. При пределе 1 Chat говорил «once a day» о
пункте, который сам больше не пробуется. Пауза росла, пока половины ещё искали плохой пункт, и хорошие ждали днями.

- Требование: [Что делаем](../issues/566-мелочи-пробуждений-assistant.md#что-делаем)

## 2. Пауза не растёт, пока половины ищут

Code: `src/main/assistant/wake/planner.ts:540-542` · key lines: 540, 542

```ts
      if (alone || broke > SEARCH_BREAKS_MAX) pause = pauseAfter(broke)
      if (alone && again[ids[0]!]!.tries === WAKE_TRIES_MAX) stuck = ids[0]!
      else if (pause > BATCH_SPACING_MS) stuck = null
```

- Что делает: оставляет час между половинами и удваивает паузу после поломки пункта в одиночку либо после шести поломок подряд. О том, что ломается всё, человек слышит, когда пауза начала расти.
- Почему здесь: ticket называет `wake/planner.ts`; здесь считается исход каждой сломанной Session.
- Без него: с тремя плохими из 20 последний хороший срочный пункт ждал до 1,22 дня при 20 пробуждениях в день, теперь до 0,80.
- Требование: [Что делаем](../issues/566-мелочи-пробуждений-assistant.md#что-делаем)
- Риски и пробелы test-ов: число шесть выведено из трёх плохих пунктов на двадцать. При другом составе пауза может начать расти раньше, чем поиск кончится.

## 3. Половина со срочным пунктом первой

Code: `src/main/assistant/wake/planner.ts:283-283` · key lines: 283

```ts
    const halved = this.underWay.length > 0 ? [] : all.filter((item) => most(item) !== Number.POSITIVE_INFINITY).sort((a, b) => most(b) - most(a) || tries(a) - tries(b) || Number(urgent(b)) - Number(urgent(a)))
```

- Что делает: сортирует пункты по размеру половины, затем по числу поломок в одиночку, затем срочные вперёд. Поэтому срочные попадают в первую из равных половин.
- Почему здесь: здесь из ждущих пунктов собираются группы; ticket просит порядок при равном размере.
- Без него: срочный пункт, который пришёл последним, ждал бы вторую половину, то есть ещё час или больше.
- Требование: [Что делаем](../issues/566-мелочи-пробуждений-assistant.md#что-делаем)
- Риски и пробелы test-ов: большая половина без срочного пункта по-прежнему идёт раньше меньшей со срочным: ticket говорит только о равных.

## 4. Ответ человеку снимает одно ожидание

Code: `src/main/assistant/wake/planner.ts:398-406` · key lines: 405, 406

```ts
  private bringForward(): void {
    const { again = {}, escalated } = this.state
    const triedAt = (id: string): number | null => ((again[id]?.tries ?? 0) >= WAKE_TRIES_MAX ? (again[id]?.at ?? null) : null)
    if (Object.keys(again).every((id) => triedAt(id) === null)) return
    try {
      const items = this.options.items()
      const waiting = new Set([...this.pending(items), ...this.visible(items.filter((item) => isOpen(item) && escalated.includes(item.id)))])
      const [first] = [...waiting].filter((item) => triedAt(item.id) !== null).sort((a, b) => triedAt(a.id)! - triedAt(b.id)!)
      if (first !== undefined) this.keep({ ...this.state, again: { ...again, [first.id]: { ...again[first.id]!, at: null } } })
```

- Что делает: среди пунктов, которые идут раз в сутки и видны человеку, находит тот, что пробовали раньше всех, и снимает его суточное ожидание.
- Почему здесь: ticket просит, чтобы ответ снимал ожидание одного такого пункта; вызывает это `settle`, куда приходит исход каждой Session.
- Без него: обещание в Chat осталось бы неправдой: ответ снимал общую паузу, но не ожидание пункта.
- Требование: [Что делаем](../issues/566-мелочи-пробуждений-assistant.md#что-делаем)
- Риски и пробелы test-ов: правило половины дневного предела остаётся в `notBefore`, поэтому частые сообщения не тратят больше половины пробуждений; это держит test с сообщением каждые полчаса.

## 5. Chat обещает только возможное

Code: `src/main/assistant/wake/planner.ts:556-559` · key lines: 558, 559

```ts
  private nextTry(itemId: string | null, uncounted: boolean): WakeStuck['next'] {
    const share = this.shareOfBroken()
    if (share === 0) return 'never'
    return this.options.ledger.automaticWakesToday() + (uncounted ? 1 : 0) < (itemId === null ? this.dailyLimit() : share) ? 'sooner' : 'daily'
```

- Что делает: говорит словам в Chat, что будет с пунктом: `never` при пределе 1, `daily`, когда сегодняшняя доля истрачена, иначе `sooner`.
- Почему здесь: предел и счёт пробуждений знает planner; `no-answer.ts` по этому слову выбирает фразу.
- Без него: при пределе 1 Chat обещал бы попытку раз в сутки, которой не будет.
- Требование: [Что делаем](../issues/566-мелочи-пробуждений-assistant.md#что-делаем)
- Риски и пробелы test-ов: слово верно на момент сообщения: если предел изменят позже, текст в Chat не меняется.

## 6. Отказ Limits из одиночного запроса

Code: `src/main/vendors/claude/one-shot.ts:99-99` · key lines: 99

```ts
  return observedByLimits(query({ prompt: request.prompt, options })) as QueryHandle
```

- Что делает: передаёт сообщения этого запроса в Limits приложения.
- Почему здесь: ticket называет этот файл; так же сделано у остальных запросов worfy (Ticket 519).
- Без него: после отказа черновику или Code story следующее пробуждение спрашивало бы зря.
- Требование: [Что делаем](../issues/566-мелочи-пробуждений-assistant.md#что-делаем)
- Риски и пробелы test-ов: проверено со stub-ом SDK; с настоящим отказом не проверялось.

## 7. Один нечитаемый Project назван

Code: `src/main/ipc/assistant-home.ts:186-188` · key lines: 186, 188

```ts
    const read = projects.map((project) => ({ project, items: reads.items(core, project.id) }))
    const items = new Map(read.flatMap(({ project, items }) => (items ?? []).map((item) => [item.id, { item, project }] as const)))
    const notRead = read.flatMap(({ project, items }) => (items === null ? [project.id] : []))
```

- Что делает: читает каждый Project отдельно; Project, который не прочитался, попадает в `notRead`, остальные отдают пункты.
- Почему здесь: ticket называет это место; `ScopeReads` уже делает то же для пробуждений (Ticket 519).
- Без него: один файл без прав срывал весь ответ для второй Machine пары.
- Требование: [Что делаем](../issues/566-мелочи-пробуждений-assistant.md#что-делаем)
- Риски и пробелы test-ов: home со старым worfy поля не знает и сочтёт пункты этого Project-а закрытыми.

## 8. Home не забывает его пункты

Code: `src/main/assistant/home/partner-items.ts:379-383` · key lines: 382, 383

```ts
    const there = (id: string | null): boolean => next.projects.some((project) => project.id === id)
    return {
      ...next,
      items: [...next.items, ...known.items.filter((item) => there(item.projectId) && next.notRead?.includes(item.projectId!) === true)],
      rules: [...next.rules, ...known.rules.filter((each) => !read.has(each.projectId) && there(each.projectId))],
```

- Что делает: добавляет к новому ответу последние известные пункты и правила Project-ов, которые там не прочитались.
- Почему здесь: здесь ответ другой Machine заменяет прежний снимок; правила уже сохранялись этим же способом.
- Без него: пропавшие пункты считались бы закрытыми: их Snooze снялся бы, а потом они разбудили бы Assistant заново.
- Требование: [Что делаем](../issues/566-мелочи-пробуждений-assistant.md#что-делаем)
- Риски и пробелы test-ов: карточка такого пункта говорит, что Machine ещё не ответила; точный текст в файле другого Ticket-а.

## 9. Что сознательно не меняли

Порядок «большая половина первой», три попытки в одиночку и правило половины дневного предела остались из Ticket-а 519. Форма `wake.json` прежняя.

- Требование: [Что делаем](../issues/566-мелочи-пробуждений-assistant.md#что-делаем)

## 10. Как проверено

Все test-ы Assistant-а и соседних модулей: 108 файлов, exit 0. Изменённые test-файлы с `--repeats 9`: exit 0. Десять mutant-ов, test-ы красные на каждом. Типы и eslint: exit 0.

- Требование: [Готово, когда](../issues/566-мелочи-пробуждений-assistant.md#готово-когда)

## Проверить себя

### 1. Почему после шести поломок подряд пауза растёт, хотя виновный ещё не найден?
Ответ: три плохих пункта из 20 столько подряд не дают, значит ломается каждая Session, и поиск без паузы истратил бы дневной предел.
Строки: `src/main/assistant/wake/planner.ts:56-59`

### 2. Человек пишет каждые полчаса. Почему плохие пункты не съедают все пробуждения дня?
Ответ: ответ снимает только суточное ожидание, а при истраченной половине предела пункт всё равно ждёт полуночи.
Строки: `src/main/assistant/wake/planner.ts:311-313`
