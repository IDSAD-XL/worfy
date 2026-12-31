# Code story — worfy-guided-acceptance 03: Экран Sitting-а: решения и картинки по порядку, три ответа, итог

Kind: pr · Epic: worfy-guided-acceptance · Ticket: 03 · PR: - · Language: ru

## 1. Что было не так

Check recipe уже говорил, что открыть и куда смотреть, но читать его было некому: владелец сам искал экран, сам помнил, на какой он проверке, и каждый ответ уходил сразу. Теперь вид Acceptance открывает раздел документа или снимки, берёт ответ и показывает следующее. Ответы лежат на этом компьютере и уходят только по Send.

- Требование: [Что получает человек](../issues/03-экран-sitting.md#что-получает-человек)

## 2. Какую проверку уже можно смотреть

Code: `src/shared/acceptance/queue.ts:87-92` · key lines: 88, 90, 91

```ts
export function canBeChecked(ticket: Ticket, tickets: readonly Ticket[]): boolean {
  if (merged(ticket) || blockedOnOwner(ticket)) return true
  if (ticket.state !== 'open' || inWork(ticket) || !ticket.blockedParsed) return false
  if (!ticket.blockedNums.every((num) => tickets.some((each) => each.epic === ticket.epic && each.num === num && merged(each)))) return false
  return (ticket.evidence ?? []).every((item) => item.manual || item.checked)
}
```

- Что делает: пропускает влитый Ticket, Ticket, который ждёт владельца, и приёмку Epic-а: она open, никем не взята, все её blocker-ы done, а пункты без ручной метки отмечены.
- Почему здесь: Ticket называет эту функцию и этот файл. Группы очереди её не спрашивают: Ticket просит их не менять.
- Без него: 18 из 23 приёмок стоят со `Status: open` и попадают в In work, поэтому worfy не предложила бы их никогда.
- Требование: [1. Какие проверки готовы](../issues/03-экран-sitting.md#1-какие-проверки-готовы)
- Риски и пробелы test-ов: blocker из другого Epic-а не считается done; такой Ticket остаётся в In work.

## 3. Recipe берётся из commit-а main

Code: `src/main/acceptance/recipes.ts:156-165` · key lines: 160, 162, 163

```ts
  private async read(root: string, epic: string, name: string, commit: string | null): Promise<Text | null> {
    const { git, places } = this.sources
    const layout = await this.sources.layout(root)
    if (layout.failed) return null
    if (commit === null) return onDisk(layout, epic, name, places)
    const source = await resolveSource(root, layout, { details: false, ...(git === undefined ? {} : { git }) })
    if (source.kind !== 'ref') return null
    const read = await committedFile(source.top, commit, `${source.ticketsRel}/${epic}/checks/${name}`, RECIPE_FILE_BYTES, git ?? evidenceGit, this.blob)
    return typeof read === 'string' ? read : { text: Buffer.from(read.bytes).toString('utf8') }
  }
```

- Что делает: в Full mode читает файл из того же commit-а, что и Ticket-ы. С диска читает только тогда, когда commit-а нет, то есть в Silent mode.
- Почему здесь: Ticket называет `src/main/acceptance/recipes.ts` и функцию `committedFile`.
- Без него: невлитый recipe из рабочей папки открыл бы владельцу то, чего в main нет.
- Требование: [1. Какие проверки готовы](../issues/03-экран-sitting.md#1-какие-проверки-готовы)
- Риски и пробелы test-ов: снимки и документы читают другие вызовы worfy; здесь проверяется только сам recipe. На Windows эти test-ы запускает только CI.

## 4. Ответ сначала на диске, потом в окне

Code: `src/main/acceptance/sitting.ts:117-135` · key lines: 122, 129, 132

```ts
  async answer({ version, answer, ...key }: SittingAnswer): Promise<SittingState> {
    await this.load()
    const queue = await this.sources.acceptance.get()
    if (this.sending) throw new Error(ON_ITS_WAY)
    const check = this.parts.checks.find((each) => sameCheck(each, key))
    if (version !== this.version || check === undefined) throw new Error(OLDER_VERSION)
    const none = { ...check, commit: null, shown: '', words: '', step: null, problem: null, sendingAt: null }
    let next: Kept = { ...none, answer: 'skip' }
    if (answer.kind === 'broken') next = { ...none, answer: 'broken', problem: answer.error }
    else if (answer.kind !== 'skip') {
      const row = itemRows(queue).find((each) => sameCheck(rowCheckKey(each), key))
      if (row === undefined) throw new Error(CHECK_GONE)
      if (row.item.text !== answer.itemText || row.recipe?.state !== 'ready') throw new Error(CHECK_CHANGED)
      next = { ...none, hash: itemTextHash(answer.itemText), commit: answer.commit, shown: shownText(row.recipe), answer: answer.kind, ...(answer.kind === 'wrong' ? { words: answer.words.trim(), step: answer.step } : {}) }
    }
    this.keep({ ...this.parts, checks: this.parts.checks.map((each) => (each === check ? next : each)) })
    if (answer.kind === 'broken') this.sources.acceptance.placeFailed(key.projectId, key, answer.step, answer.error)
    return this.state()
  }
```

- Что делает: отклоняет ответ окна, которое отстало, и ответ на другой текст пункта. `keep` пишет файл и только потом меняет состояние; не записалось — вызов отвечает ошибкой, и проверка остаётся на экране.
- Почему здесь: Ticket просит, чтобы подход писал только main, а два окна видели один подход.
- Без него: ответ пропал бы при перезапуске, или второе окно молча затёрло бы ответ первого.
- Требование: [4. Подход и его хранение](../issues/03-экран-sitting.md#4-подход-и-его-хранение)
- Риски и пробелы test-ов: полный диск изображает папка на месте файла; настоящей ошибки `ENOSPC` в test-ах нет.

## 5. Уходит ответ на тот пункт, который видел человек

Code: `src/main/acceptance/sitting.ts:366-393` · key lines: 369, 370, 377, 386, 392

```ts
    const ofTicket = itemRows(queue).filter((each) => sameCheck({ ...rowCheckKey(each), item: now.item }, now))
    const found = ofTicket.find(({ item }) => item.index === now.item)
    // An item added above the check moved it: its text says which one it is.
    const same = ofTicket.filter(({ item }) => itemTextHash(item.text) === now.hash)
    const row = same.find((each) => each === found) ?? same[0]
    if (row === undefined || unread !== undefined) {
      // Not read now: a held answer waits for it, and one a person sends is refused with the reason.
      if (unread !== undefined && !grows) return 'held'
      this.move(part, now, unread !== undefined ? `The Tickets of ${unread.projectName} could not be read: ${unread.reason}` : found === undefined ? CHECK_GONE : CHECK_CHANGED)
      return 'stays'
    }
    const going: Kept = { ...now, sendingAt: this.now() }
    try {
      this.keep({ ...this.parts, [part]: this.parts[part].map((each) => (each === now ? going : each)) }, false)
    } catch (error) {
      if (!grows) throw error
      this.move(part, now, messageOf(error))
      return 'stays'
    }
    try {
      await launcher.ownerCheck(now.projectId, decisionOf(now, row, this.sources.platform, queue.stableCommit ?? null))
    } catch (error) {
      if (messageOf(error) === OWNER_CHECK_AUTOPILOT_HINT) return hold()
      this.move(part, now, messageOf(error))
      return 'stays'
    }
    this.forget({ ...this.parts, [part]: without(this.parts[part]) }, grows)
    return 'sent'
```

- Что делает: находит пункт по hash-у текста, а не по номеру; пишет отметку `sendingAt` до отправки; после неё стирает ответ вместе со словами. Отказ возвращает ответ в итог с причиной, начавшийся Run откладывает его.
- Почему здесь: отправлять Ticket просит через `ActionLauncher.ownerCheck`, по одному решению; этот файл назван в Ticket-е.
- Без него: ответ «Yes» закрыл бы пункт, чей текст человек не читал, а слова лежали бы на диске и после отправки.
- Требование: [5. Итог](../issues/03-экран-sitting.md#5-итог)
- Риски и пробелы test-ов: Orchestrator в test-ах — массив отправленных текстов; живой агент не запускался.

## 6. Перезапуск посреди отправки

Code: `src/main/acceptance/sitting.ts:253-265` · key lines: 255, 258, 260

```ts
    const cut = [...checks, ...held].filter(({ sendingAt }) => sendingAt !== null)
    const queue = cut.length === 0 ? null : await this.sources.acceptance.get()
    const went = (each: Kept): boolean => queue !== null && each.sendingAt !== null && this.hasGone(queue, each)
    this.sitting = { sitting: newest.sitting, startedAt: newest.startedAt }
    for (const { id, file } of files) this.written.set(id, JSON.stringify(file))
    const unsure = (each: Kept): Kept => ({ ...each, problem: MAY_HAVE_GONE, sendingAt: null })
    const next: Parts = {
      checks: [...checks.filter((each) => !went(each)).map((each) => (each.sendingAt === null ? each : unsure(each))), ...held.filter((each) => each.sendingAt !== null && !went(each)).map(unsure)].sort(byOrder),
      held: held.filter(({ sendingAt }) => sendingAt === null),
    }
    this.forget(next)
  }

```

- Что делает: ответ с отметкой `sendingAt` уходит из файла, если у пункта есть отметка Sent; иначе остаётся в итоге со словами «worfy stopped while this answer was on its way».
- Почему здесь: Ticket просит, чтобы каждый ответ ушёл ровно по одному разу и после перезапуска. Что делать, когда не видно, дошёл ли он, в Ticket-е не сказано: решено не отправлять второй раз без человека.
- Без него: worfy после перезапуска прислала бы Orchestrator-у то же решение ещё раз.
- Требование: [5. Итог](../issues/03-экран-sitting.md#5-итог)
- Риски и пробелы test-ов: обрыв изображает новый экземпляр службы над файлом с отметкой; процесс посреди записи не убивали.

## 7. Ответить можно только на то, что показано

Code: `src/renderer/acceptance/Sitting.tsx:222-225` · key lines: 222

```tsx
  const reason = ready === null || shown === null ? NOT_SHOWN : busy ? 'Saving…' : null
  const itemText = row?.item.text ?? ''
  const key = checkKeyOf(check)
  const draft: Draft = drafts[key] ?? { words: check.answer === 'wrong' ? check.words : '', step: check.answer === 'wrong' ? check.step : null }
```

- Что делает: пока `CheckPlace` не сказал, что текст или все снимки на экране, «Yes» и «Something is wrong» неактивны и говорят почему. «Skip» эту причину не спрашивает.
- Почему здесь: файл назван в Ticket-е; неактивность до показа — его требование.
- Без него: лишний щелчок закрыл бы проверку, места которой человек не видел.
- Требование: [3. Проверка](../issues/03-экран-sitting.md#3-проверка)
- Риски и пробелы test-ов: jsdom картинок не грузит, их `load` и `error` подаёт test. Настоящую загрузку видит только e2e.

## 8. Что сознательно не меняли

- Группы очереди, панель пункта, Pass и Fail работают как раньше: любой пункт можно решить и без Sitting-а.
- `src/main/actions/` и skill `owner-check` не тронуты: одно сообщение на Project делает Ticket 04, подключает его Ticket 05.
- `app` не открывается: такая проверка стоит во второй группе с причиной «A screen of worfy» до Ticket-а 06.
- В окне на Linked machine полосы нет: новые каналы — `local`, а поле `recipe` вырезано из ответа.

## 9. Как проверено

- Новые и изменённые test-ы, каждый файл отдельно, по десять раз — exit 0.
- Нарочные поломки кода, каждая даёт красный test; список — в «Итоге» Ticket-а.
- Все test-ы, которые называют изменённые файлы или читают стили, — итог по частям в «Итоге» Ticket-а.
- Снимки каждого состояния в обеих темах, 1280 и 700 px, сравнены с прототипом. Это HTML компонентов в headless Chrome, а не собранная worfy.
- `test/e2e/acceptance-sitting.spec.ts` написан, но не запускался.

## Проверить себя

### 1. Человек нажал Send, а Orchestrator тем временем вписал пункт выше. На какой пункт уйдёт ответ?
Ответ: на тот же, но под новым номером: пункт ищут по hash-у его текста, номер — только подсказка.
Строки: `src/main/acceptance/sitting.ts:369-370`

### 2. worfy упала после отправки, но до записи файла. Почему ответ не уйдёт второй раз?
Ответ: `sendingAt` записан до отправки. При старте worfy видит его: есть отметка Sent — ответ стёрт, нет — он ждёт человека в итоге.
Строки: `src/main/acceptance/sitting.ts:253-263`

### 3. Два окна открыты на одной проверке, и в обоих нажали ответ. Что увидит второе?
Ответ: отказ: номер версии в его ответе уже старый. Состояние подхода оно получает событием и показывает новое.
Строки: `src/main/acceptance/sitting.ts:122`
