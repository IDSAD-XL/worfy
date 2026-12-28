# Code story — worfy-assistant-home 02: Пункты обеих Machine в одном списке и отметка, которая может не пройти

Kind: pr · Epic: worfy-assistant-home · Ticket: 02 · PR: - · Language: ru

## 1. Что было не так

Один Assistant на две Machine должен видеть пункты обеих. Но пункт другой Machine меняет она сама, а связь пропадает: отметка может не дойти, а может
дойти без ответа. Сегодня `tick()` ставит отметку и тут же удаляет срок Snooze: при неудаче отложенный пункт не вернулся бы никогда. Создать пару в
приложении пока нельзя, для человека ничего не меняется.

- Требование: [Что получает человек](../issues/02-пункты-обеих-machine-и-отметки.md#что-получает-человек)

## 2. Кто может спросить

Code: `src/main/assistant/home/caller.ts:10-14` · key lines: 12

```ts
export function pairCaller(event: { readonly sender?: unknown }, record: HomeRecord | null): LinkSender {
  const { sender } = event
  if (record === null || !(sender instanceof LinkSender) || sender.machineId !== record.partner) throw new Error(NOT_THE_PAIR)
  return sender
}
```

- Что делает: пропускает только другую Machine пары. Любая другая Linked machine получает отказ, и с Full access тоже; после конца пары отказ получают все.
- Почему здесь: функция общая, её названо взять во все каналы Epic-а; каждый handler зовёт её первой.
- Без него: третья связанная Machine читала бы пункты и меняла их отметки.
- Требование: [1. Каналы](../issues/02-пункты-обеих-machine-и-отметки.md#1-каналы)
- Риски и пробелы test-ов: новый канал, который забудет её вызвать, test этого PR не поймает: он проверяет два канала, которые есть.

## 3. Что уходит с Machine Project-а

Code: `src/main/ipc/assistant-home.ts:67-93` · key lines: 70, 76, 82

```ts
function itemOf(item: AttentionItem, hide: Hide): AttentionItem {
  const { subject, whole, lastAt, pr, condition, message, stopReason, closedBy, closedWhy } = item
  return {
    id: digestOf(item.id),
    source: item.source,
    projectId: item.projectId,
    // The id of a Session, a PR or a Ticket names it: Open needs it. A message's is a text of its source.
    subject: { kind: subject.kind, id: subject.kind === 'message' ? digestOf(subject.id) : subject.id, label: hide(subject.label), ...(subject.run === undefined ? {} : { run: subject.run }) },
    kind: item.kind,
    text: lineOf(item.text, whole, hide),
    ...(whole === undefined ? {} : { whole: hide(whole) }),
    startedAt: item.startedAt,
    ...(lastAt === undefined ? {} : { lastAt }),
    updatedAt: item.updatedAt,
    // A Health check row's holds its text.
    revision: digestOf(item.revision),
    state: item.state,
    duty: item.duty,
    ...(pr === undefined ? {} : { pr: { repo: pr.repo, number: pr.number, title: hide(pr.title) } }),
    events: item.events,
    ...(condition === undefined ? {} : { condition: digestOf(condition) }),
    ...(message === undefined ? {} : { message: messageOf(message, hide) }),
    ...(stopReason === undefined ? {} : { stopReason }),
    ...(closedBy === undefined ? {} : { closedBy }),
    ...(closedWhy === undefined ? {} : { closedWhy: cut(hide(closedWhy), ITEM_CLOSE_WHY_MAX) }),
  }
}
```

- Что делает: собирает пункт поле за полем. Id пункта, `revision` и условие идут digest-ом, каждый текст — через Masking; обрезанная строка закрывается целиком и режется снова.
- Почему здесь: раздел 1 Ticket-а называет поля и ловушку с `revision` у Health. Почему поля перечислены, а не скопированы разом: новое поле ядра само на другую Machine не уйдёт.
- Без него: в `revision` ушёл бы текст проверки Health, а в обрезанной строке — начало секрета, которое уже не похоже на секрет.
- Требование: [1. Каналы](../issues/02-пункты-обеих-machine-и-отметки.md#1-каналы)
- Риски и пробелы test-ов: id Session-а, PR и Ticket-а в `subject` идут как есть: их ждёт Open. Имена Project-ов не закрываются, как и в `assistant.waiting`.

## 4. Отметка на другой Machine

Code: `src/main/assistant/home/partner-items.ts:144-166` · key lines: 148, 158, 163, 165

```ts
  async mark(itemId: string, from: AttentionState, to: (typeof MARK_STATES)[number]): Promise<void> {
    const partner = this.deps.partner()
    if (partner == null || !itemId.startsWith(idOn(partner, ''))) throw new Error(ITEM_GONE)
    const { name, online } = this.deps.link(partner)
    if (!online) throw new Error(`${name} is offline`)
    let result: IpcResult<unknown>
    try {
      result = await this.deps.call(partner, assistantHomeMark.name, { itemId: itemId.slice(partner.length + 1), from, to })
    } catch (error) {
      throw this.lost(messageOf(error))
    }
    if (!result.ok) {
      const reason = shownReason(assistantHomeMark.name, result.error)
      // An answer outside the contract says nothing of what was done either.
      if (LINK_LOST_ANSWER.test(result.error) || result.error.endsWith(' answered outside the contract')) throw this.lost(reason)
      throw new Error(reason)
    }
    const answer = assistantHomeMark.output.safeParse(result.value)
    if (!answer.success) throw this.lost(`${name} answered outside the contract`)
    this.countsFrom = this.begun + 1
    this.confirmed(partner, itemId, answer.data.state)
    if (answer.data.state !== to) throw new Error(CHANGED_MEANWHILE)
  }
```

- Что делает: отправляет отметку с состоянием, которое знает `home`. Снимок меняется только после ответа. Ответ потерян — это не отказ: ошибка `MarkLost`, и список нужно прочесть снова.
- Почему здесь: снимок и отметка — одно место: только здесь известно, какое чтение началось раньше отметки. Правила 1, 2 и 4 раздела 4.
- Без него: потерянный ответ читался бы как отказ, и срок отложенного пункта пропал бы.
- Требование: [4. Отметка может не пройти](../issues/02-пункты-обеих-machine-и-отметки.md#4-отметка-может-не-пройти)
- Риски и пробелы test-ов: `LINK_LOST_ANSWER` узнаёт потерю по тексту ошибки связи; обрыв после записи и до ответа проверен на настоящей связи в одном процессе.

## 5. Известное может быть старым

Code: `src/main/assistant/home/partner-items.ts:175-178` · key lines: 177

```ts
  private fresh(partner: string): boolean {
    const { online, refuses, epoch } = this.deps.link(partner)
    return online && !refuses && this.freshAt === epoch
  }
```

- Что делает: говорит, можно ли верить снимку: связь есть, доступ не выключен и последнее удачное чтение шло по этой же связи. Всё остальное — `away`.
- Почему здесь: одно правило для всех, кто хранит что-то по id пункта: `tick()`, пробуждение модели, карточка, уведомления, область Duty.
- Без него: после каждого соединения модель просыпалась бы из-за прежних пунктов, а срок Snooze удалялся бы у пункта, о котором ничего не известно.
- Требование: [5. Ловушки](../issues/02-пункты-обеих-machine-и-отметки.md#5-ловушки)
- Риски и пробелы test-ов: при коротком обрыве связь уже есть, а события обрыва ещё идут: миг снимок считается свежим. Отметку в этот миг защищает `from`.

## 6. Уход Assistant-а обнуляет прочитанное

Code: `src/main/assistant/home/partner-items.ts:119-133` · key lines: 125, 126, 127

```ts
  look(): void {
    const partner = this.deps.partner()
    if (partner === undefined) return
    const file = this.loaded()
    // No pair, or the Assistant went to the other Machine: `changedThere` hears nothing until it is back, maybe over the
    // same connection. So nothing read before counts then, a read still on its way neither.
    if (partner === null || (file !== null && file.partner !== partner)) {
      this.freshAt = null
      this.countsFrom = this.begun + 1
      if (file !== null) this.take(null)
    }
    const away = partner !== null && !this.fresh(partner)
    if (away && this.deps.link(partner).online) this.want()
    if (away !== this.toldAway) this.tell()
  }
```

- Что делает: когда пары нет или Assistant уехал, удаляет снимок и перестаёт считать всё прочитанное, даже чтение, ответ на которое ещё в пути. Затем просит новое чтение, если известное может быть старым.
- Почему здесь: сюда сходятся связь, запись о паре и минутный таймер. Условие добавлено после review PR-а.
- Без него: после переезда туда и обратно по той же связи `epoch` прежний: пустой список считался бы верным, сроки Snooze удалялись бы, а прежние пункты будили бы модель снова.
- Требование: [5. Ловушки](../issues/02-пункты-обеих-machine-и-отметки.md#5-ловушки)
- Риски и пробелы test-ов: переезд в test-е — смена записи; настоящий переезд с файлами добавит Ticket 05.

## 7. Щелчок Snooze: сначала срок, потом отметка

Code: `src/main/assistant/window/view.ts:699-718` · key lines: 706, 711, 715

```ts
  snooze(itemId: string, choice: SnoozeChoice): number | null | Promise<number | null> {
    const item = this.find(itemId)
    if (this.marking.has(itemId)) throw new Error(MARK_ON_ITS_WAY)
    const now = this.deps.now()
    const until = choice === 'hour' ? now + HOUR : choice === 'three-hours' ? now + 3 * HOUR : choice === 'next-work-hours' ? nextWorkHoursAfter(now, this.deps.workHours()) : null
    const before = this.load().snoozes.find((snooze) => snooze.itemId === itemId) ?? null
    const snooze: Snooze = { itemId, scope: item.projectId, until, revision: item.revision }
    this.putSnooze(itemId, { ...snooze, unconfirmed: true })
    return this.mark(
      item,
      'snoozed',
      () => {
        this.confirmSnoozes(new Set([itemId]))
        return until
      },
      (error) => {
        if (!(error instanceof MarkLost)) this.putSnooze(itemId, before)
      },
    )
  }
```

- Что делает: пишет срок с пометкой `unconfirmed` и только потом ставит отметку. Подтверждено — пометка снята; отказ — возвращён прежний срок; ответ потерян — срок остаётся ждать первого чтения.
- Почему здесь: порядок назван в разделе 4 Ticket-а. Для своих пунктов он тот же: иначе правило 6 вернуло бы пункт между отметкой и записью срока.
- Без него: пункт остался бы отложенным без срока или вернулся бы сразу после щелчка.
- Требование: [4. Отметка может не пройти](../issues/02-пункты-обеих-machine-и-отметки.md#4-отметка-может-не-пройти)
- Риски и пробелы test-ов: человек видит ошибку, а пункт после чтения может оказаться отложенным: так и задумано, иначе он пропал бы.

## 8. Срок кончился

Code: `src/main/assistant/window/view.ts:740-771` · key lines: 741, 756, 758, 760, 767

```ts
  tick(): void {
    if (this.deps.elsewhere?.() === true) return
    const core = this.deps.core()
    if (core === null) return
    const now = this.deps.now()
    const waits = (id: string): boolean => this.marking.has(id) || this.away(id)
    const read = new Map<string | null, readonly AttentionItem[] | null>()
    const itemsOf = (scope: string | null): readonly AttentionItem[] | null => {
      if (!read.has(scope)) read.set(scope, this.readScope(core, scope))
      return read.get(scope) ?? null
    }
    const { snoozes } = this.load()
    const over = new Set<string>()
    const confirmed = new Set<string>()
    const due: AttentionItem[] = []
    for (const snooze of snoozes) {
      if (waits(snooze.itemId)) continue
      const items = itemsOf(snooze.scope)
      if (items === null) continue
      const item = items.find((each) => each.id === snooze.itemId)
      if (item === undefined || item.state !== 'snoozed') over.add(snooze.itemId)
      else {
        if (snooze.unconfirmed === true) confirmed.add(snooze.itemId)
        if (snooze.until === null ? item.revision !== snooze.revision : now >= snooze.until) due.push(item)
      }
    }
    const held = new Set(snoozes.map((snooze) => snooze.itemId))
    for (const item of this.scopes().flatMap((scope) => itemsOf(scope) ?? [])) if (item.state === 'snoozed' && !held.has(item.id) && !waits(item.id)) due.push(item)
    for (const item of due) this.wake(item, now)
    this.dropSnoozes(over)
    this.confirmSnoozes(confirmed)
  }
```

- Что делает: будит пункты, чей срок вышел, и пункты, отложенные без срока. Срок удаляется, только когда известно, что пункт больше не отложен. Про пункт, о котором сейчас ничего не известно, и про Project, который не читается, не решает ничего.
- Почему здесь: здесь сроки ведёт раздел Assistant-а; раньше отметка и удаление срока шли одним проходом.
- Без него: срок, вышедший без связи, удалился бы вместе с неудачной отметкой, и пункт не вернулся бы никогда.
- Требование: [4. Отметка может не пройти](../issues/02-пункты-обеих-machine-и-отметки.md#4-отметка-может-не-пройти)
- Риски и пробелы test-ов: неудачная отметка повторяется минутным таймером; в test-е время подставное.

## 9. `turn`: срок Snooze на другой Machine

Code: `src/main/assistant/home/ids.ts:91-100` · key lines: 96, 97, 99

```ts
  const snooze = (kept: WindowState['snoozes'][number]): WindowState['snoozes'] => {
    const itemId = item(kept.itemId)
    if (itemId === null) return []
    const next = { ...kept, itemId, scope: kept.scope === null ? null : project(kept.scope) }
    const mine = ownItem(kept.itemId)
    if (mine === undefined) return [{ ...next, revision: isForeign(kept.itemId) ? kept.revision : digestOf(kept.revision) }]
    if (digestOf(mine.revision) === kept.revision) return [{ ...next, revision: mine.revision }]
    // The item is not as it was when it was snoozed: due, so that it is never lost behind a Snooze of something else.
    return [{ ...next, until: 0 }]
  }
```

- Что делает: переводит срок на точку зрения другой Machine: id Project-а, id пункта и `revision`. Не совпала `revision` ни с чем — срок считается наступившим.
- Почему здесь: раздел 2 Ticket-а; функция чистая, test переводит туда и обратно каждое поле трёх файлов.
- Без него: после переезда пункт «пока не изменится» остался бы отложен из-за `revision`, которой больше нет.
- Требование: [2. Id: функция `turn`](../issues/02-пункты-обеих-machine-и-отметки.md#2-id-функция-turn)
- Риски и пробелы test-ов: в приложении `turn` ещё никто не зовёт: его возьмут Ticket-ы 03 и 05.

## 10. Что сознательно не меняли

- Закрытый список действий и tools `worfy-app` видят только свои пункты: Ticket 04.
- Open чужого пункта цель не открывает, Journal второй Machine в разделе не показан: Ticket 03.
- Каналы `assistant.*` остались местными; третья Machine по-прежнему стоит группой «read-only».

## 11. Как проверено

- Test-ы Assistant-а, связи и общих правил — exit 0; изменённые — ещё и с `--repeats 9`, exit 0.
- `pnpm lint`, `pnpm typecheck` — exit 0. Полный `pnpm test`, e2e и Windows — за CI.
- 109 mutant-ов в первом раунде и 25 во втором. Review нашёл ещё пять условий чтения без test-а; теперь test есть у каждого, и все названные mutant-ы красные.

## Проверить себя

1. Человек отложил чужой пункт на час, и ответ потерялся. Почему срок не удаляют сразу и кто решит его судьбу?
   - Ответ: Другая Machine могла отложить пункт. Решает первое чтение, начатое после отметки: пункт `snoozed` — срок остаётся, иначе удаляется.
   - Строки: `src/main/assistant/window/view.ts:699-718`
2. Срок Snooze вышел, пока второй Machine не было на связи. Что делает `tick()` каждую минуту и что произойдёт после соединения?
   - Ответ: Ничего: о пункте сейчас ничего не известно. После первого чтения он поставит `new` один раз и удалит срок, когда отметку подтвердят.
   - Строки: `src/main/assistant/window/view.ts:740-771`
3. На второй Machine человек выключил доступ, а связь осталась. Почему снимку больше нельзя верить?
   - Ответ: Вместе с доступом пропала подписка на изменения, а `epoch` остался прежним. Без проверки `refuses` список старел бы молча.
   - Строки: `src/main/assistant/home/partner-items.ts:175-178`
