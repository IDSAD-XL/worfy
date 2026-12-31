# Code story — worfy-guided-acceptance 05: Recipe-ы открытых приёмок, «Prepare older checks» и страница документации

Kind: pr · Epic: worfy-guided-acceptance · Ticket: 05 · PR: - · Language: ru

## 1. Что было не так

Экран подхода уже был, но открывать ему было почти нечего: у старых ручных пунктов не было Check recipe-ов. Ответы уходили по одному сообщению на каждый, хотя Ticket 04 уже научил Orchestrator-а принимать список. Попросить агента подготовить старые пункты было нельзя.

- Требование: [Что получает человек](../issues/05-recipe-открытых-приёмок.md#что-получает-человек)

## 2. Кто из ответов уходит, а кто остаётся

Code: `src/main/acceptance/sitting.ts:539-549` · key lines: 543, 545, 547, 549

```ts
    for (const check of now) {
      const row = rowOf(rows, check)
      const whole = row !== undefined && check.answer === 'yes' && isWholeEpic(row)
      // The skill owner-check refuses this Pass too, but only in the Orchestrator's chat, where nobody looks for it.
      const open = whole ? openOthers(rows, row, going.filter((each) => each.check.answer === 'yes').map((each) => each.check)).length : 0
      if (row === undefined) stay.set(check.id, { problem: whyNoRow(rows, check) })
      else if (isDecided(row) || going.some((each) => each.row === row)) stay.set(check.id, { problem: CHECK_DECIDED })
      else if (open > 0) stay.set(check.id, { problem: openOthersText(open) })
      else going.push({ check, row, decision: { ...decisionOf(check, row, this.sources.platform, queue.stableCommit ?? null), ...(whole ? { after: openOthers(rows, row).map(rowCheckKey) } : {}) } })
    }
    if (stay.size > 0) this.settle(part, stay)
```

- Что делает: сверяет каждый ответ со свежей очередью. Пункт пропал, изменился или уже решён — ответ остаётся в итоге с причиной. Yes на Epic целиком идёт, только если остальные его проверки закрыты или едут в этом же сообщении. С ним уходит список `after`: кого он ждёт.
- Почему здесь: Ticket называет этот файл местом отправки и требует, чтобы отказ одному пункту не задерживал остальные.
- Без него: launcher отказывает всему списку, если два решения стоят на одном пункте, и один повтор остановил бы все ответы Project-а.
- Требование: [2. Отправка списком](../issues/05-recipe-открытых-приёмок.md#2-отправка-списком)
- Риски и пробелы test-ов: test-ы идут на настоящем launcher-е и заменённой Session. Настоящий Orchestrator такого сообщения в них не читает.

## 3. Отметка на диске до отправки и расчёт после неё

Code: `src/main/acceptance/sitting.ts:552-566` · key lines: 554, 559, 561, 563

```ts
    const sendingAt = this.now()
    try {
      this.keep({ ...this.parts, [part]: this.parts[part].map((each) => (checks.includes(each) ? { ...each, sendingAt } : each)) }, false)
    } catch (error) {
      if (!byHand) throw error
      return allOf(checks, { problem: messageOf(error) })
    }
    const endOf = (reason: string): End => (reason === OWNER_CHECK_AUTOPILOT_HINT ? 'held' : { problem: reason })
    try {
      const { sent, refused } = await launcher.ownerChecks(projectId, going.map(({ decision }) => decision))
      const on = (decision: PlacedOwnerCheck) => (each: Pick<CheckKey, 'epic' | 'num' | 'item'>) => each.epic === decision.epic && each.num === decision.num && each.item === decision.item
      return this.settle(part, new Map(going.map(({ check, decision }) => [check.id, sent.some(on(decision)) ? 'sent' : endOf(refused.find(on(decision))?.reason ?? MAY_HAVE_GONE)])))
    } catch (error) {
      return allOf(checks, endOf(messageOf(error)))
    }
```

- Что делает: сначала пишет на диск, что все ответы сообщения в пути, потом зовёт launcher. Ушедшие стирает вместе со словами. Остальные возвращает с причиной, а если помешал Run Autopilot-а — держит до его конца.
- Почему здесь: правила отправки Ticket-а 03 не должны стать слабее. Раньше отметку получал один ответ перед своим сообщением, теперь все ответы общего.
- Без него: worfy, которую остановили посередине, при следующем старте отправила бы ушедшие ответы ещё раз.
- Требование: [2. Отправка списком](../issues/05-recipe-открытых-приёмок.md#2-отправка-списком)
- Риски и пробелы test-ов: когда решения уходят по одному, слова ушедшего лежат в файле, пока не вернётся весь вызов, а не до конца своего сообщения.

## 4. Epic ждёт тех, кому отказали по дороге

Code: `src/main/actions/launch.ts:749-752` · key lines: 750, 751

```ts
    const othersFirst = ({ after = [] }: PlacedOwnerCheck): void => {
      const open = after.filter((other) => refused.some((each) => sameItem(each, other))).length
      if (open > 0) throw new Error(openOthersText(open))
    }
```

- Что делает: перед решением по Epic-у целиком смотрит, не отказали ли в этом же вызове одной из проверок, которых он ждёт. Отказали — остаётся и он.
- Почему здесь: отказы внутри одного вызова знает только launcher. Сам Ticket об этом случае не говорит, решение записано в его «Итоге».
- Без него: Yes на Epic уехал бы, хотя одна из его проверок осталась открытой, и отказ пришёл бы уже в чате Orchestrator-а.
- Требование: [2. Отправка списком](../issues/05-recipe-открытых-приёмок.md#2-отправка-списком)
- Риски и пробелы test-ов: оба пути, списком и по одному, проверены test-ом.

## 5. Какие проверки можно попросить подготовить

Code: `src/shared/acceptance/sitting.ts:147-154` · key lines: 151, 152

```ts
export function toPrepare(state: AcceptanceState | null): { row: AcceptanceItemRow; acceptance: boolean }[] {
  const rows = itemRows(state)
  const lines = rows.filter(({ item }) => isEpicLine(item.text)).map(rowCheckKey)
  const all = rows
    .filter((row) => row.item.check === undefined && row.recipe === undefined && !isDecided(row))
    .map((row) => ({ row, acceptance: lines.some((line) => sameTicket(line, rowCheckKey(row))) }))
  return [...all.filter(({ acceptance }) => acceptance), ...all.filter(({ acceptance }) => !acceptance)]
}
```

- Что делает: берёт пункты без строки `check:`, которые уже можно смотреть и по которым нет решения. Приёмки Epic-ов ставит первыми.
- Почему здесь: окно и main считают список одной функцией, поэтому main откажет ровно в том, чего окно не показало бы.
- Без него: агента просили бы готовить проверки к Ticket-ам, которые ещё в работе.
- Требование: [3. «Prepare older checks»](../issues/05-recipe-открытых-приёмок.md#3-prepare-older-checks)
- Риски и пробелы test-ов: приёмку узнают по строке о том, что владелец принял Epic. Приёмка без такой строки попадёт в «Other checks».

## 6. Просьба агенту: одна, и ничего лишнего

Code: `src/main/acceptance/sitting.ts:251-268` · key lines: 252, 253, 255, 259, 262, 264

```ts
    const rows = new Set(items.flatMap(({ itemText, ...key }) => waiting.filter((row) => sameCheck(rowCheckKey(row), { projectId, ...key }) && row.item.text === itemText)))
    if (rows.size !== items.length) throw new Error('These checks changed: look at the list again')
    this.noRun(projectId)
    const all = itemRows(queue)
    if (this.prepare.some((each) => rows.has(rowOf(all, each)!))) throw new Error(ASKED_ALREADY)
    const at = new Date(this.now()).toISOString()
    const chosen: Asked[] = [...rows].map((row) => ({ ...rowCheckKey(row), text: row.item.text, twins: twinsOf(all, { ...rowCheckKey(row), text: row.item.text }), at }))
    // Before the first await: of two windows that ask together one does.
    this.prepare = [...this.prepare, ...chosen]
    try {
      const named = chosen.map((each) => ({ ...each, hash: itemTextHash(each.text) }))
      await this.tell(projectId, { epics: [...new Set(named.map(({ epic }) => epic))], hashes: named.map(({ hash }) => hash) }, prepareText(named))
    } catch (failure) {
      this.prepare = this.prepare.filter((each) => !chosen.includes(each))
      throw failure
    } finally {
      this.tellWindows()
    }
```

- Что делает: сверяет пункты с очередью, смотрит, не идёт ли Run и не просили ли уже, запоминает просьбу и отправляет одно сообщение. Не ушло — забывает её.
- Почему здесь: Ticket требует, чтобы метка «Asked today» жила до recipe-а или перезапуска и ничего не писала на диск. Память main process видят все окна.
- Без него: два окна отправили бы одну просьбу дважды, и агент дважды потратил бы Limits.
- Требование: [3. «Prepare older checks»](../issues/05-recipe-открытых-приёмок.md#3-prepare-older-checks)
- Риски и пробелы test-ов: что агент напишет по этой просьбе, не проверено. Его recipe-ы проверит `check-recipe` в его PR.

## 7. Что сознательно не меняли

- Ни один чужой пункт не изменён: добавлены только строки `check:`. У пункта с другим текстом сменился бы hash.
- Recipe-ов вида `app` нет, это Ticket 06.
- Правило, когда приёмку уже можно смотреть, осталось от Ticket-а 03. Поэтому 26 новых recipe-ов пока ждут своих Ticket-ов.

## 8. Как проверено

- `node scripts/vitest-electron.mjs test/unit/acceptance-prepare.test.tsx test/contract/acceptance-sitting.test.ts test/unit/acceptance-queue.test.ts test/unit/link-access.test.ts --repeats 9` — exit 0.
- `harness/bin/check-recipe` — exit 0, 91 recipe; `harness/bin/evidence-check --changed` — exit 0.
- 23 нарочные поломки, все красные; перечень — в «Итоге» Ticket-а.
- e2e написан и не запущен.

## Проверить себя

### 1. Почему `sendingAt` получают сразу все ответы сообщения, а не каждый перед своим решением?
Ответ: сообщение одно, и уходят они вместе. Если worfy остановится посередине, про любой из них неизвестно, дошёл ли он. Без отметки он ушёл бы второй раз.
Строки: `src/main/acceptance/sitting.ts:552-554`

### 2. Владелец ответил Yes на четыре проверки Epic-а и на Epic целиком, а launcher отказал третьей. Что останется в итоге?
Ответ: третья проверка со своей причиной и Epic целиком со словами, что одна другая проверка ещё открыта. Три остальные уйдут.
Строки: `src/main/actions/launch.ts:749-752`

### 3. Почему main сам считает список пунктов, хотя окно уже прислало выбранные?
Ответ: окно могло отстать. За это время пункт мог измениться, получить recipe или решение. Тогда не уходит ничего, и человек смотрит на список заново.
Строки: `src/main/acceptance/sitting.ts:250-252`
