# Code story — worfy-guided-acceptance 03: Экран Sitting-а: решения и картинки по порядку, три ответа, итог

Kind: pr · Epic: worfy-guided-acceptance · Ticket: 03 · PR: - · Language: ru

## 1. Что было не так

Check recipe уже говорил, что открыть и куда смотреть, но читать его было некому: владелец сам искал экран, сам помнил, на какой он проверке, и каждый ответ уходил сразу. Теперь вид Acceptance открывает раздел документа или снимки, берёт ответ и показывает следующее. Ответы лежат на этом компьютере и уходят только по Send.

- Требование: [Что получает человек](../issues/03-экран-sitting.md#что-получает-человек)

## 2. Какую проверку уже можно смотреть

Code: `src/shared/acceptance/queue.ts:88-96` · key lines: 89, 93, 94

```ts
export function whyNotChecked(ticket: Ticket, tickets: readonly Ticket[]): string | null {
  if (merged(ticket) || blockedOnOwner(ticket)) return null
  const name = `Ticket ${String(ticket.num).padStart(2, '0')}`
  if (inWork(ticket)) return `${name} is in work`
  if (ticket.state !== 'open') return `${name} is not done yet`
  if (!ticket.blockedParsed || !ticket.blockedNums.every((num) => tickets.some((each) => each.epic === ticket.epic && each.num === num && merged(each)))) return `${name} waits for other Tickets`
  return (ticket.evidence ?? []).every((item) => item.manual || item.checked) ? null : `${name} has an item of the agents that is not ticked yet`
}
export const canBeChecked = (ticket: Ticket, tickets: readonly Ticket[]): boolean => whyNotChecked(ticket, tickets) === null
```

- Что делает: пропускает влитый Ticket, Ticket, который ждёт владельца, и приёмку Epic-а: она open, никем не взята, все её blocker-ы done, а пункты без ручной метки отмечены. Остальным называет причину; её видно на экране проверки.
- Почему здесь: Ticket называет `canBeChecked` и этот файл. Группы очереди её не спрашивают: Ticket просит их не менять.
- Без него: 18 из 23 приёмок стоят со `Status: open` и попадают в In work, поэтому worfy не предложила бы их никогда.
- Требование: [1. Какие проверки готовы](../issues/03-экран-sitting.md#1-какие-проверки-готовы)
- Риски и пробелы test-ов: blocker из другого Epic-а не считается done; такой Ticket остаётся в In work.

## 3. Recipe берётся из commit-а main

Code: `src/main/acceptance/recipes.ts:202-219` · key lines: 206, 216, 217

```ts
  private async read(root: string, epic: string, name: string, commit: string | null): Promise<Text | null> {
    const { git, places } = this.sources
    const layout = await this.sources.layout(root)
    if (layout.failed) return null
    if (commit === null) return onDisk(layout, epic, name, places)
    const source = await resolveSource(root, layout, { details: false, ...(git === undefined ? {} : { git }) })
    if (source.kind !== 'ref') return null
    // committedFile answers `missing` for a git that failed too: that says nothing of the file.
    let failed = false
    const noted = <A extends unknown[], R>(run: (...args: A) => Promise<R>) => (...args: A): Promise<R> =>
      run(...args).catch((error: unknown) => {
        failed = true
        throw error
      })
    const read = await committedFile(source.top, commit, `${source.ticketsRel}/${epic}/checks/${name}`, RECIPE_FILE_BYTES, noted(git ?? evidenceGit), noted(this.blob))
    if (read === 'missing' && failed) return null
    return typeof read === 'string' ? read : { text: Buffer.from(read.bytes).toString('utf8') }
  }
```

- Что делает: в Full mode читает файл из того же commit-а, что и Ticket-ы; с диска — только в Silent mode, где commit-а нет. `null` значит «git не ответил»: recipe не объявляется пропавшим и читается снова.
- Почему здесь: Ticket называет `src/main/acceptance/recipes.ts` и функцию `committedFile`. Ошибку git-а замечают здесь, потому что `committedFile` прячет её в `missing`, а ей пользуются и другие.
- Без него: невлитый recipe из рабочей папки открыл бы владельцу то, чего в main нет, а один сбой git-а убирал бы проверку до следующего commit-а.
- Требование: [1. Какие проверки готовы](../issues/03-экран-sitting.md#1-какие-проверки-готовы)
- Риски и пробелы test-ов: сбой git-а изображает функция, которая бросает ошибку. На Windows эти test-ы запускает только CI.

## 4. Ответ сначала на диске, потом в окне

Code: `src/main/acceptance/sitting.ts:146-162` · key lines: 151, 158, 160

```ts
  async answer({ id, version, answer }: SittingAnswer): Promise<SittingState> {
    await this.load()
    const rows = itemRows(await this.sources.acceptance.get())
    if (this.sending) throw new Error(ON_ITS_WAY)
    const check = this.parts.checks.find((each) => each.id === id)
    if (version !== this.version || check === undefined) throw new Error(OLDER_VERSION)
    const none = { ...check, commit: null, shown: '', words: '', step: null, problem: null, sendingAt: null }
    let next: Kept = { ...none, answer: 'skip' }
    if (answer.kind === 'broken') {
      const row = rowOf(rows, seenAs(check, answer.itemText))
      // Before the answer: a window that hears of the answer knows then that the recipe is broken, and does not open it again.
      if (row !== undefined) this.sources.acceptance.placeFailed(check.projectId, rowCheckKey(row), answer.step, answer.error)
      next = goes(check) ? { ...check, problem: placeGone(answer.error) } : { ...none, answer: 'broken', problem: answer.error }
    } else if (answer.kind !== 'skip') next = judged(check, none, answer, rows)
    this.keep({ ...this.parts, checks: this.parts.checks.map((each) => (each === check ? next : each)) })
    return this.state()
  }
```

- Что делает: отклоняет ответ окна, которое отстало; `judged` отклоняет ответ на другой текст пункта или на другое место. Место, которое перестало открываться, данного «Yes» или слов не стирает: рядом встаёт причина. `keep` пишет файл и только потом меняет состояние.
- Почему здесь: Ticket просит, чтобы подход писал только main, а два окна видели один подход. Защита ответа стоит в main, а не только в окне: окон может быть два.
- Без него: ответ пропал бы при перезапуске, или картинка, которая не загрузилась, стёрла бы слова владельца.
- Требование: [4. Подход и его хранение](../issues/03-экран-sitting.md#4-подход-и-его-хранение)
- Риски и пробелы test-ов: полный диск изображает папка на месте файла; настоящей ошибки `ENOSPC` в test-ах нет.

## 5. Уходит ответ на тот пункт, который видел человек

Code: `src/main/acceptance/sitting.ts:477-497` · key lines: 478, 480, 483, 486, 496

```ts
    const rows = itemRows(queue)
    const row = rowOf(rows, now)
    if (row === undefined) return stay(whyNoRow(rows, now))
    if (isDecided(row)) return stay(CHECK_DECIDED)
    // The skill owner-check refuses this Pass too, but only in the Orchestrator's chat, where nobody looks for it.
    const open = now.answer === 'yes' && isWholeEpic(row) ? openOthers(rows, row).length : 0
    if (open > 0) return stay(openOthersText(open))
    const going: Kept = { ...now, sendingAt: this.now() }
    try {
      this.keep({ ...this.parts, [part]: this.parts[part].map((each) => (each === now ? going : each)) }, false)
    } catch (error) {
      if (!grows) throw error
      return stay(messageOf(error))
    }
    try {
      await launcher.ownerCheck(now.projectId, decisionOf(now, row, this.sources.platform, queue.stableCommit ?? null))
    } catch (error) {
      return messageOf(error) === OWNER_CHECK_AUTOPILOT_HINT ? hold() : stay(messageOf(error))
    }
    this.forget({ ...this.parts, [part]: without(this.parts[part], now) }, grows)
    return 'sent'
```

- Что делает: находит пункт по тексту, а не по номеру; два пункта с одним текстом после переезда не угадывает. На пункт, который тем временем получил Pass или Fail в панелях, ответ не уходит. «Yes» на Epic целиком не отправляет, пока в нём открыта другая ручная проверка. Пишет отметку `sendingAt` до отправки, после неё стирает ответ вместе со словами. Отказ возвращает ответ в итог с причиной, начавшийся Run откладывает его.
- Почему здесь: отправлять Ticket просит через `ActionLauncher.ownerCheck`, по одному решению; этот файл назван в Ticket-е. Окно Epic тоже проверяет, но между ответом и отправкой могло открыться новое.
- Без него: ответ «Yes» закрыл бы пункт, чей текст человек не читал, а отказ skill-а `owner-check` остался бы в chat-е Orchestrator-а, пока итог говорит «closed».
- Требование: [5. Итог](../issues/03-экран-sitting.md#5-итог)
- Риски и пробелы test-ов: Orchestrator в test-ах — массив отправленных текстов; живой агент не запускался.

## 6. Перезапуск посреди отправки

Code: `src/main/acceptance/sitting.ts:315-332` · key lines: 319, 320, 326, 329

```ts
  private takeIn(files: readonly { id: string; file: SittingFile }[], queue: AcceptanceState | null): void {
    const newest = this.sitting ?? files.map(({ file: { sitting, startedAt } }) => ({ sitting, startedAt })).sort((a, b) => (a.startedAt < b.startedAt ? 1 : -1))[0]
    if (newest === undefined) return
    const own = (projectId: string, kept: readonly KeptCheck[]): Kept[] => kept.map((each) => ({ ...each, projectId }))
    const went = (each: Kept): boolean => queue !== null && each.sendingAt !== null && this.hasGone(queue, each)
    const unsure = (each: Kept): Kept => (each.sendingAt === null ? each : { ...each, problem: MAY_HAVE_GONE, sendingAt: null })
    const checks = files.flatMap(({ id, file }) => own(id, file.checks).filter((each) => file.sitting === newest.sitting || goes(each)))
    const held = files.flatMap(({ id, file }) => own(id, file.held))
    this.sitting = newest
    for (const { id, file } of files) {
      this.read.add(id)
      this.written.set(id, JSON.stringify(file))
    }
    this.forget({
      checks: [...this.parts.checks, ...[...checks, ...held.filter(({ sendingAt }) => sendingAt !== null)].filter((each) => !went(each)).map(unsure)].sort(byOrder),
      held: [...this.parts.held, ...held.filter(({ sendingAt }) => sendingAt === null)],
    })
  }
```

- Что делает: берёт файл Project-а в подход — при старте worfy и когда Project добавили снова, до первой записи. Ответ с отметкой `sendingAt` уходит, если у пункта есть отметка Sent; иначе остаётся в итоге со словами «worfy stopped while this answer was on its way».
- Почему здесь: Ticket просит, чтобы каждый ответ ушёл ровно по одному разу и после перезапуска. Что делать, когда не видно, дошёл ли он, в Ticket-е не сказано: решено не отправлять второй раз без человека.
- Без него: worfy после перезапуска прислала бы Orchestrator-у то же решение ещё раз, а первая запись вернувшегося Project-а молча стёрла бы его прежние ответы.
- Требование: [5. Итог](../issues/03-экран-sitting.md#5-итог)
- Риски и пробелы test-ов: обрыв изображает новый экземпляр службы над файлом с отметкой; процесс посреди записи не убивали.

## 7. Ответить можно только на то, что показано

Code: `src/renderer/acceptance/Sitting.tsx:287-295` · key lines: 289, 290, 294

```tsx
  const given = answered(check)
  // The answer was given while the place opened: it stays, and its words may still be changed.
  const stays = given && !changed && (fell !== null || (instead !== null && instead !== 'reading' && !instead.gone))
  const notShown = fell ?? (instead !== null && instead !== 'reading' ? instead.text : seen === null ? NOT_SHOWN : null)
  const saving = busy ? 'Saving…' : null
  const rows = itemRows(queue)
  const others = row !== undefined && isWholeEpic(row) ? openOthers(rows, row, yesOf(sitting)).length : 0
  const noYes = notShown ?? (others > 0 ? openOthersText(others) : null) ?? saving
  const noWrong = (stays ? null : notShown) ?? saving
```

- Что делает: пока на экране нет именно того места, которое recipe называет сейчас, «Yes» и «Something is wrong» неактивны и говорят почему. У Epic-а целиком «Yes» ждёт остальных проверок. Уже данный ответ можно оставить или поправить его слова, даже если место больше не открывается. «Skip» причин не спрашивает.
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

- Изменённые test-ы, каждый файл отдельно, по десять раз — exit 0.
- Нарочные поломки кода, каждая даёт красный test; список — в «Итоге» Ticket-а.
- Остальные test-ы Acceptance, каналов, стилей и страниц docs — exit 0.
- Снимки каждого состояния в обеих темах, 1280 и 700 px. Это HTML компонентов в headless Chrome, а не собранная worfy.
- `test/e2e/acceptance-sitting.spec.ts` запускал Orchestrator в собранной worfy, зелёный на `5016c3c00`; после второго круга правок не запускался.

## Проверить себя

### 1. Человек нажал Send, а Orchestrator тем временем вписал пункт выше. На какой пункт уйдёт ответ?
Ответ: на тот же, но под новым номером: пункт ищут по его тексту, номер — только подсказка.
Строки: `src/main/acceptance/sitting.ts:477-479`

### 2. worfy упала после отправки, но до записи файла. Почему ответ не уйдёт второй раз?
Ответ: `sendingAt` записан до отправки. При старте worfy видит его: есть отметка Sent — ответ стёрт, нет — он ждёт человека в итоге.
Строки: `src/main/acceptance/sitting.ts:319-329`

### 3. Человек ответил «Something is wrong» со словами, вернулся к проверке, а картинка больше не открывается. Что станет со словами?
Ответ: останутся. Рядом встанет причина, и человек решит сам: оставить, поправить слова или пропустить.
Строки: `src/main/acceptance/sitting.ts:158`
