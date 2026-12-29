# Code story — worfy-polish 591: Переезд Assistant-а: ничего не теряется молча

Kind: pr · Epic: worfy-polish · Ticket: 591 · PR: - · Language: ru

## 1. Что было не так

Что осталось на прежней Machine, искалось при возврате по списку Project-ов на тот день. Project, который за это время убрали и
вернули, терял свои правила и карточки, а удалённое на другой Machine возвращалось. Сорванная связка оставляла вторую Machine с
выключенным Assistant-ом, и ни один экран об этом не говорил.

- Требование: [Что случилось](../issues/591-переезд-assistant-ничего-не-теряет.md)

## 2. Заметка пишется до того, как набор уйдёт

Code: `src/main/assistant/home/move.ts:326-331` · key lines: 327, 329

```ts
    const unread = `${name} could not read what its Assistant keeps: check its disk`
    const [set, left] = this.plainly(() => [this.deps.set(), this.deps.left(false)] as const, unread)
    // Before the set goes: nobody could tell later what was not in it.
    this.plainly(() => this.deps.agreement.leaves(left), this.notWritten())
    return set
  }
```

- Что делает: вместе с набором собирает id всего, что в него не вошло, и кладёт их рядом с записью пары.
- Почему здесь: только в этот момент известно, что именно не вошло. Ticket просит запомнить это при отправке.
- Без него: при возврате пришлось бы снова угадывать по списку Project-ов.
- Требование: [Что делаем](../issues/591-переезд-assistant-ничего-не-теряет.md)
- Риски и пробелы test-ов: диск отказал — набор не уходит, и переезд ждёт повтора. Это проверено; Windows — нет.

## 3. Возвращается ровно записанное

Code: `src/main/assistant/home/portion.ts:216-224` · key lines: 216, 220

```ts
  const [rules, cards] = [own.rules.filter((rule) => left.rules.includes(rule.id)), (own.proposals ?? []).filter((card) => left.cards.includes(card.id))]
  return {
    ...came,
    duties,
    rules: beside(came.rules, rules, (rule) => rule.id).sort((a, b) => a.createdAt - b.createdAt),
    items: { ...itemsWhere(own.items, (id) => left.items.includes(id)), ...came.items },
    ...(came.proposals === undefined && cards.length === 0 ? {} : { proposals: beside(came.proposals ?? [], cards, (card) => card.id) }),
  }
}
```

- Что делает: к приехавшему добавляет свои правила и карточки, чьи id есть в заметке. Остальное в старых файлах не трогает.
- Почему здесь: `memoryWith` и раньше соединяла приехавшее со своим; изменилось то, чем она выбирает своё.
- Без него: правило, которое уехало и было удалено на другой Machine, вернулось бы из старого файла.
- Требование: [Что делаем](../issues/591-переезд-assistant-ничего-не-теряет.md)
- Риски и пробелы test-ов: одинаковое «не нравится» на обеих Machine даёт два одинаковых правила с разными id.

## 4. Уехавшее ждёт Project, который за это время убрали

Code: `src/main/assistant/home/set.ts:142-145` · key lines: 143, 144

```ts
  const listed = new Set(parts.projects().map((project) => project.id))
  const [found, removed] = [new Set(names.items.map((item) => item.id)), itemsOutOfList(filesOf(root), (id) => listed.has(id))]
  const items = [...names.items, ...removed.filter((item) => !found.has(item.id))]
  const turned = turn({ ...names, items, moved: new Set(set.messages.items.map((item) => item.id)) })
```

- Что делает: к пунктам Project-ов из списка добавляет пункты убранных Project-ов, которые называют прежние файлы этой Machine.
- Почему здесь: набор называет чужой пункт только его digest-ом. `turn` находит по нему полное имя, а у пункта убранного Project-а это имя есть только в файлах.
- Без него: карточка с текстом, Snooze и оценка такого пункта пропали бы при возврате, а правило осталось бы.
- Требование: [Что получает человек](../issues/591-переезд-assistant-ничего-не-теряет.md)
- Риски и пробелы test-ов: карточка, созданная только на другой Machine о пункте, которого эти файлы не называют, теряется.

## 5. Заметка живёт, пока Assistant не вернулся

Code: `src/main/assistant/home/agreement.ts:464-470` · key lines: 466, 467, 469

```ts
  private keep(next: HomeRecord | null, off: string | null = null): void {
    // What this Machine left behind stays noted until the Assistant is back.
    const left = next?.partner === this.own?.partner && next !== null && !isHomeHere(next) ? this.own?.left : undefined
    const record = next === null || next.left !== undefined || left === undefined ? next : { ...next, left }
    const partner = (record ?? this.own)?.partner
    this.deps.store.write(record ?? (off === null ? null : { offFor: off }))
    this.off = off
```

- Что делает: переносит заметку в каждую новую запись той же пары. С возвратом Assistant-а или концом пары она уходит.
- Почему здесь: все записи о паре проходят через `keep`, а другая Machine о заметке не знает и прислать её не может.
- Без него: щелчок выключателя на другой Machine стирал бы заметку.
- Требование: [Что делаем](../issues/591-переезд-assistant-ничего-не-теряет.md)
- Риски и пробелы test-ов: если пара кончилась, пока Assistant не здесь, заметка уходит. Этот предел назван в ticket-е и в ADR-0129.

## 6. Сорванная связка оставляет след

Code: `src/main/assistant/home/agreement.ts:456-461` · key lines: 457

```ts
  private end(): void {
    this.keep(null, this.own?.wasOn === true ? this.own.partner : null)
    this.waiting.clear()
    this.dropRetry()
    this.settle()
  }
```

- Что делает: если пара кончилась неподтверждённой, а здешний Assistant до неё работал, в файле вместо записи остаётся id Machine, ради которой он выключен.
- Почему здесь: конец пары и след пишутся одной записью на диск, и сбой между ними невозможен.
- Без него: Assistant выключен, и причину взять неоткуда.
- Требование: [Что делаем](../issues/591-переезд-assistant-ничего-не-теряет.md)
- Риски и пробелы test-ов: пока связи нет, вторая Machine не знает, что пары нет, и показывает пару.

## 7. Отказ называет Machine, где Assistant выключен

Code: `src/main/assistant/home/move.ts:244-246` · key lines: 245

```ts
      // It holds a record of a pair with this one, or may hold one: nothing works there then, and nobody there clicked.
      if (!answered && !(error instanceof NoAnswer)) throw error
      throw new Error(`${messageOf(error)}. The Assistant of ${this.linkTo(id).name} may be off now: turn it on there, or try again here`, { cause: error })
```

- Что делает: добавляет к причине имя второй Machine, если ответ потерян или она уже ответила. Простой отказ остаётся как был.
- Почему здесь: только первая Machine видит, чем кончился её вопрос.
- Без него: человек у первой Machine не узнаёт, что на второй Assistant больше не работает.
- Требование: [Что делаем](../issues/591-переезд-assistant-ничего-не-теряет.md)
- Риски и пробелы test-ов: «may be off»: первая не знает, работал ли он там. Точно говорит экран второй.

## 8. Начало и конец переезда слышны

Code: `src/renderer/settings/AssistantHomeRow.tsx:203-213` · key lines: 205

```tsx
            // A screen reader says it too: that a move has begun, and where the Assistant is at its end.
            label={
              <span role="status">
                {pair.moving === null
                  ? `Assistant runs on ${pair.here ? `this ${self}` : pair.machine.name}, for this ${self} and ${pair.machine.name}`
                  : `Moving to ${pair.moving === 'there' ? pair.machine.name : `this ${self}`}`}
              </span>
            }
            // There also while it is empty: a screen reader says only what changes in a region it knows.
            description={<span role="status">{why}</span>}
            testId="settings-assistant-pair-home"
```

- Что делает: делает live region из заголовка строки. Описание под ним было такой областью и раньше.
- Почему здесь: ticket называет эту строку. Элемент один на все состояния пары, поэтому область стоит до изменения.
- Без него: screen reader молчит, когда переезд начался и когда закончился.
- Требование: [Что делаем](../issues/591-переезд-assistant-ничего-не-теряет.md)
- Риски и пробелы test-ов: настоящий screen reader не запускался.

## 9. Что сознательно не меняли

- Пункт, которого нет у Project-а из списка, при возврате отбрасывается вместе со своей карточкой, как и раньше: с ним разобрались.
- Assistant второй Machine сам не включается: так решено в spec, экран только говорит об этом и даёт кнопку.
- Файл прежней сборки без заметки читается, и переезд с ним идёт по прежнему правилу.
- Заметка, `wasOn` и `offFor` не уходят на другую Machine.

## 10. Как проверено

- `node scripts/vitest-electron.mjs test/contract/assistant-home-move.test.ts` — exit 0: две Machine над настоящими файлами, три переезда туда и обратно с перезапуском обеих.
- То же для `assistant-home-move-app.test.ts`, `assistant-home.test.ts`, `assistant-home-row.test.tsx` и `assistant-pair.test.tsx` — exit 0, каждый ещё и с `--repeats 9`.
- 29 mutant-ов, все красные.
- Проверка типов и eslint изменённых файлов — exit 0.
- Снимки строки, раздела и диалога в обеих темах, 321 и 540 px.
- Не запускались e2e, полный `pnpm test`, gate fast и Windows.

## Проверить себя

### 1. Почему заметка хранит id, а не Project-ы?
Ответ: список Project-ов к возврату может быть другим, а по Project-у нельзя отличить оставшееся от того, что уехало и было удалено там. По id возвращается ровно оставшееся.
Строки: `src/main/assistant/home/portion.ts:216-224`

### 2. Что будет, если диск не дал записать заметку?
Ответ: набор не уйдёт, другая Machine получит отказ с причиной и повторит попытку. Assistant в это время не работает нигде, но ничего не потеряно.
Строки: `src/main/assistant/home/move.ts:326-331`

### 3. Почему след сорванной связки остаётся не всегда?
Ответ: только если здешний Assistant до неё работал. Если он и так был выключен, человек ничего не потерял, и говорить не о чем.
Строки: `src/main/assistant/home/agreement.ts:456-461`
