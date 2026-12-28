# Code story — worfy-polish 566: Пробуждения Assistant: верные слова и срочное первым

Kind: pr · Epic: worfy-polish · Ticket: 566 · PR: - · Language: ru

## 1. Что было не так

Когда пробуждения обрывались, Chat обещал попробовать «at once when you write to me», а пункт, сломавший три Session, всё равно ждал сутки. При пределе 1 Chat говорил «once a day» о
пункте, который сам больше не пробуется. Пауза росла, пока половины ещё искали плохой пункт, и хорошие ждали днями.

- Требование: [Что делаем](../issues/566-мелочи-пробуждений-assistant.md#что-делаем)

## 2. Плохой пункт ждёт один

Code: `src/main/assistant/wake/planner.ts:207-210` · key lines: 207, 210

```ts
const ownPause = (tries: number): number => (tries < WAKE_TRIES_MAX ? BATCH_SPACING_MS * 2 ** (tries - 1) : TRY_AGAIN_MS)

/** How long all that broke wait after the `broke`th group in a row, once those are more than SEARCH_BREAKS_MAX. */
const pauseAfter = (broke: number): number => Math.min(BATCH_SPACING_MS * 2 ** Math.max(0, broke - WAKE_TRIES_MAX), TRY_AGAIN_MS)
```

- Что делает: задаёт два ожидания: своё у пункта, который сломал Session в одиночку (час, два, сутки), и общее, которое растёт только после шести сломанных групп подряд.
- Почему здесь: ticket называет `wake/planner.ts`; оба ожидания читает `notBefore`, когда решает, что можно взять сейчас.
- Без него: при одном плохом срочном пункте 19 хороших ждали бы до 64 часов: его поломки удваивали паузу всем.
- Требование: [Что делаем](../issues/566-мелочи-пробуждений-assistant.md#что-делаем)
- Риски и пробелы test-ов: с двумя или тремя плохими семь сломанных групп подряд возможны, и общая пауза тогда вырастет раньше конца поиска; в «Итоге» это 19 случаев из 6600.

## 3. Группа со срочным пунктом первой, ночь экономна

Code: `src/main/assistant/wake/planner.ts:290-297` · key lines: 292, 297

```ts
    // Of two halves of one size the urgent one goes first; one that broke alone still goes after those that did not.
    const [size, rank] = [(group: AttentionItem[]): number => most(group[0]!), (group: AttentionItem[]): number => tries(group[0]!) * 2 - Number(group.some(urgent))]
    groups.sort((a, b) => size(b) - size(a) || b.length - a.length || rank(a) - rank(b))
    const left = this.dailyLimit() - this.options.ledger.automaticWakesToday()
    for (const [n, carried] of [all.filter((item) => most(item) === Number.POSITIVE_INFINITY), ...groups].entries()) {
      if (carried.length === 0) continue
      // An urgent one that broke alone tries at night too, but leaves each group that waits for the morning a wake.
      if (tries(carried[0]!) > 0 && !inWorkHours(now, hours) && left <= groups.filter((group) => tries(group[0]!) === 0).length) continue
```

- Что делает: из групп одного размера ставит вперёд ту, где есть срочный пункт. Ночью срочный пункт, сломавший Session в одиночку, пропускается, если пробуждений осталось не больше, чем групп, ждущих утра.
- Почему здесь: здесь собираются группы и выбирается та, что пойдёт; ticket просит порядок при равном размере.
- Без него: срочный пункт ждал бы вторую половину, а при пределе 5 ночные попытки плохого отодвигали бы хорошие на день.
- Требование: [Что делаем](../issues/566-мелочи-пробуждений-assistant.md#что-делаем)
- Риски и пробелы test-ов: большая половина без срочного пункта по-прежнему идёт раньше меньшей со срочным: ticket говорит только о равных.

## 4. Ответ человеку снимает одно ожидание

Code: `src/main/assistant/wake/planner.ts:407-415` · key lines: 414, 415

```ts
  private bringForward(): void {
    const { again = {}, escalated } = this.state
    const triedAt = (id: string): number | null => again[id]?.at ?? null
    if (Object.keys(again).every((id) => triedAt(id) === null)) return
    try {
      const items = this.options.items()
      const waiting = new Set([...this.pending(items), ...this.visible(items.filter((item) => isOpen(item) && escalated.includes(item.id)))])
      const [first] = [...waiting].filter((item) => triedAt(item.id) !== null).sort((a, b) => triedAt(a.id)! - triedAt(b.id)!)
      if (first !== undefined) this.keep({ ...this.state, again: { ...again, [first.id]: { ...again[first.id]!, at: null } } })
```

- Что делает: среди видимых пунктов, которые ломали Session в одиночку, находит тот, что пробовали раньше всех, и снимает его ожидание.
- Почему здесь: ticket просит, чтобы ответ снимал ожидание одного такого пункта; вызывает это `settle`, куда приходит исход каждой Session.
- Без него: обещание в Chat осталось бы неправдой: ответ снимал общую паузу, но не ожидание пункта.
- Требование: [Что делаем](../issues/566-мелочи-пробуждений-assistant.md#что-делаем)
- Риски и пробелы test-ов: правило половины дневного предела остаётся в `notBefore`, поэтому частые сообщения не тратят больше половины пробуждений; это держит test с сообщением каждые полчаса.

## 5. Chat обещает только возможное

Code: `src/main/assistant/wake/planner.ts:565-568` · key lines: 567, 568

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

Code: `src/main/assistant/home/partner-items.ts:380-384` · key lines: 383, 384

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

## 9. Срочный пункт не теряется

Code: `src/main/assistant/home/partner-items.ts:145-149` · key lines: 146, 148

```ts
    const { items, notRead = [] } = file.snapshot
    const lines = escalationsOf(file.snapshot, (line) => line.projectId === null || !notRead.includes(line.projectId) || items.some((item) => item.id === line.item))
    const done = new Set(file.escalated ?? lines.keys())
    const due = new Set([...lines].flatMap(([key, item]) => (done.has(key) ? [] : [item])))
    if (due.size === 0) return
```

- Что делает: берёт из журнала другой Machine строки `escalated`, но пропускает строку Project-а, который там не прочитался, пока её пункт здесь не известен.
- Почему здесь: здесь решается, какие строки обработаны; отмеченная строка второй раз не читается.
- Без него: строка считалась бы обработанной, а срочного пробуждения не было бы никогда.
- Требование: [Что делаем](../issues/566-мелочи-пробуждений-assistant.md#что-делаем)
- Риски и пробелы test-ов: если Project не читается долго, пробуждение ждёт столько же.

## 10. Что сознательно не меняли

Порядок «большая половина первой», три попытки в одиночку и правило половины дневного предела остались из Ticket-а 519. Форма `wake.json` прежняя.

- Требование: [Что делаем](../issues/566-мелочи-пробуждений-assistant.md#что-делаем)

## 11. Как проверено

Test-ы Assistant-а и соседних модулей в первом круге: 108 файлов, exit 0. После review 85 файлов Assistant-а: 83 зелёные, в двух файлах окна три timeout-а под высокой нагрузкой Mac; отдельно они прошли. Изменённые test-файлы с `--repeats 9`: exit 0. 22 mutant-а, test-ы красные на каждом. Перебор 17 040 смешанных случаев против прежнего planner-а — в «Итоге». Типы и eslint: exit 0.

- Требование: [Готово, когда](../issues/566-мелочи-пробуждений-assistant.md#готово-когда)

## Проверить себя

### 1. Почему после шести сломанных групп подряд пауза растёт, хотя виновный ещё не найден?
Ответ: один плохой пункт среди 64 находится за шесть групп. Если их больше, плохих много, и поиск без паузы истратил бы дневной предел.
Строки: `src/main/assistant/wake/planner.ts:57-60`

### 2. Человек пишет каждые полчаса. Почему плохие пункты не съедают все пробуждения дня?
Ответ: ответ снимает только собственное ожидание пункта, а при истраченной половине предела пункт всё равно ждёт полуночи.
Строки: `src/main/assistant/wake/planner.ts:321-322`
