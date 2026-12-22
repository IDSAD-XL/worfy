# Code story — worfy-polish 272: Masking: вопросы агента и уведомления уходят на Linked machine без имён вместо значений

Kind: pr · Epic: worfy-polish · Ticket: 272 · PR: - · Language: ru

## 1. Что было не так

Живые события Session уже уходили на Linked machine с именами `‹TYPE_N›` вместо значений. Но команда запроса разрешения
и вопрос агента в списке Asks, текст уведомления и ошибка, на которой Session остановилась, шли туда как есть.

- Требование: [Что происходит](../issues/272-masking-вопросы-и-уведомления-к-linked-machine.md#что-происходит)

## 2. Одно место для текста, который уходит с машины

Code: `src/main/agent/client-events.ts:143-154` · key lines: 145, 147, 152

```ts
export function textForLinked(sessions: MaskedSessions, owner: TextOwner, words: Words): string {
  try {
    if (!masks(sessions)) return words((text) => text)
    const masker = maskerOf(sessions, owner)
    const text = words((each) => masker.text(each))
    masker.save()
    return text
  } catch (error) {
    console.warn('[masking] a text was not sent to a Linked machine', error)
    return NOT_SHOWN
  }
}
```

- Что делает: маскирует чужие слова внутри фразы worfy; любая ошибка по дороге превращает весь текст в строку без содержания.
- Почему здесь: Ticket требует тот же способ, что у живых событий; он в этом файле.
- Без него: каждый из трёх путей маскировал бы сам и по-своему решал, что делать при ошибке.
- Требование: [Что делаем](../issues/272-masking-вопросы-и-уведомления-к-linked-machine.md#что-делаем)
- Риски и пробелы test-ов: при `sessions.masking === null` текст идёт как есть; у приложения Masking есть всегда, `null` бывает у registry в test-ах.

## 3. Какой таблицей маскировать

Code: `src/main/agent/client-events.ts:124-140` · key lines: 127, 128, 129, 134, 138

```ts
function maskerOf(sessions: MaskedSessions & { masking: SessionMasking }, owner: TextOwner): HistoryMasker {
  const { id, cwd } = owner
  const live = id === null ? undefined : sessions.find(id)
  if (live !== undefined) return linkedMasking(sessions, live).masker
  if (cwd === null) throw new Error('the folder of the Session is not known')
  if (id?.startsWith('pending-') === true) throw new Error('the Session closed before it had an id, and its table went with it')
  const { store } = sessions.masking
  let { settings } = sessions.masking
  if (id === null) {
    // Read here, where a failure is a failure: historyMaskers would go on by the level of secrets.
    const own = settings(cwd)
    settings = () => own
  }
  const tables = id === null ? [] : VENDOR_IDS.map((vendor) => store.table({ vendor, id }))
  const table = tables.find((each) => Object.keys(each.snapshot().values).length > 0) ?? new PlaceholderTable()
  return historyMaskers({ settings, store: { table: () => table, saveTable: () => undefined } }, cwd)({ vendor: UNNAMED_VENDOR, id: id ?? '' })
}
```

- Что делает: живая Session — своя таблица, и до появления id тоже; закрытая — сохранённая, любого Vendor-а; текст без Session — категории и список слов Project-а, а если настройки не читаются, текст не уходит.
- Почему здесь: Ticket требует не отправлять текст без словаря: неизвестная папка и Session, закрытая до появления id, — отказ.
- Без него: слово, скрытое в чате вручную, ушло бы в ошибке уже закрытой Session.
- Требование: [Что делаем](../issues/272-masking-вопросы-и-уведомления-к-linked-machine.md#что-делаем)
- Риски и пробелы test-ов: повреждённый файл таблиц worfy откладывает и начинает новый: скрытое вручную до этого уже не известно. Это записано в `docs/features/masking.md`.

## 4. Список Asks: те же источники, другие тексты

Code: `src/main/asks/hub.ts:320-326` · key lines: 322, 325

```ts
  /** `list`, built from `made`, with its texts made by `words`; as it is without them. */
  private worded(list: AskList, made: AskSources | null, words: WordsOf | undefined): AskList {
    if (words === undefined) return list
    const project = this.projectOf(list.projectId)
    if (project === undefined || made === null) throw new Error(`No Project with id ${list.projectId}`)
    return { ...list, asks: asksOf(made, words(project)) }
  }
```

- Что делает: собирает список для Linked machine заново из источников последней сборки; окну отдаёт готовый.
- Почему здесь: маскировать надо до обрезки, а в готовом Ask текст уже обрезан.
- Без него: значение, разрезанное обрезкой, не узнал бы ни один detector, и его начало ушло бы.
- Требование: [Что делаем](../issues/272-masking-вопросы-и-уведомления-к-linked-machine.md#что-делаем)
- Риски и пробелы test-ов: само по себе изменение списка слов новый список не рассылает: он уйдёт со следующим изменением или чтением.

## 5. Уведомление: здесь и там — два текста

Code: `src/main/notify.ts:455-464` · key lines: 458, 462, 463

```ts
  private notify(note: SaidNote): void {
    const { title, body, cwd, ...rest } = note
    const here = (text: NoteText): string => (typeof text === 'string' ? text : text((quoted) => quoted))
    this.display.show({ title: here(title), body: clip(here(body)), ...rest })
    const { link } = this
    if (link === undefined) return
    const owner: TextOwner = { id: rest.sessionId, cwd }
    const there = (text: NoteText): string => (typeof text === 'string' ? text : textForLinked(link.sessions, owner, text))
    link.send(() => ({ title: there(title), body: clip(there(body), cutMasked), ...rest }))
  }
```

- Что делает: показывает здесь настоящий текст, а для Linked machine даёт функцию, которая маскирует, и только потом обрезает.
- Почему здесь: метод назван в «Где в коде»: раньше одна запись и показывалась, и отправлялась.
- Без него: команда из запроса разрешения уходила бы в уведомлении, хотя в чате она скрыта.
- Требование: [Что делаем](../issues/272-masking-вопросы-и-уведомления-к-linked-machine.md#что-делаем)
- Риски и пробелы test-ов: доставка проверена подставным link service; два настоящих компьютера не проверялись.

## 6. Ошибка на карточке Session и Orchestrator-а

Code: `src/main/agent/client-events.ts:163-170` · key lines: 167, 168

```ts
export function viewForLinked<V extends ViewTexts>(sessions: MaskedSessions, owner: TextOwner, view: V): V {
  const masked = (text: string): string => textForLinked(sessions, owner, (mask) => mask(text))
  return {
    ...view,
    error: view.error === null ? null : masked(view.error),
    ...(view.restart === undefined ? {} : { restart: { ...view.restart, reason: masked(view.restart.reason) } }),
  }
}
```

- Что делает: маскирует ошибку и причину обрыва при restart-е; остальные поля не трогает. Status block — в шаге 7.
- Почему здесь: ошибка названа в Ticket-е; причина обрыва лежит в том же view и тоже несёт слова агента.
- Без него: первое чтение или событие показало бы значение, скрытое в самом чате.
- Требование: [Готово, когда](../issues/272-masking-вопросы-и-уведомления-к-linked-machine.md#готово-когда)
- Риски и пробелы test-ов: `cwd` и `model` остаются: по ним Linked machine узнаёт папку и model.

## 7. Status block: маскировать до склейки в строку

Code: `src/main/agent/orchestrator.ts:714-718` · key lines: 715, 716, 717

```ts
  statusBlockThrough(view: OrchestratorView, mask: Mask): string | null {
    const facts = this.builtFrom.get(view)
    if (facts !== undefined) return buildStatusBlock(facts, mask).text
    return view.statusBlock === null ? null : mask(view.statusBlock)
  }
```

- Что делает: собирает блок заново из фактов, из которых он построен, и пропускает каждый текст через `mask` до склейки; блок из transcript-а маскирует как есть.
- Почему здесь: review нашёл, что блок склеивается в одну строку раньше Masking. Факты есть только у того, кто строит блок.
- Без него: вопрос с таблицей `password,id,login` и строкой под ней ушёл бы с паролем: в одной строке таблицу не узнать.
- Требование: [Что делаем](../issues/272-masking-вопросы-и-уведомления-к-linked-machine.md#что-делаем)
- Риски и пробелы test-ов: факты привязаны к объекту view; копия view маскируется готовой строкой. Все пути приложения отдают сам объект, а построенный блок пишет только `setView`, вместе с фактами.

## 8. Уведомление о переносе файла

Code: `src/main/notify.ts:258-273` · key lines: 259, 266, 267

```ts
function movedLine(toolName: string, input: unknown, mask: (text: string) => string): string | null {
  const changes = toolName === 'fileChange' ? (input as { changes?: unknown } | null)?.changes : undefined
  if (!Array.isArray(changes)) return null
  const files = changes as ({ path?: unknown; kind?: { move_path?: unknown } | null } | null)[]
  for (const file of files) {
    const [from, to] = [file?.path, file?.kind?.move_path]
    if (typeof from !== 'string' || typeof to !== 'string') continue
    const named = [from, to].map((path) => {
      const masked = mask(path)
      return masked.length <= MOVED_PATH_LIMIT ? masked : `…${endMasked(masked, MOVED_PATH_LIMIT - 1)}`
    })
    const more = files.length - 1
    return `${named.join(' → ')}${more === 0 ? '' : ` and ${more} more ${more === 1 ? 'file' : 'files'}`}`
  }
  return null
}
```

- Что делает: для переноса файла в Codex показывает `откуда → куда`; каждый путь сначала маскируется целиком, потом обрезается с начала.
- Почему здесь: пункт перенесён из worfy-polish/284, место названо там.
- Без него: JSON запроса обрезан на 160 символах, и при длинном пути нового места в уведомлении нет.
- Требование: [Итог](../issues/272-masking-вопросы-и-уведомления-к-linked-machine.md#итог)
- Риски и пробелы test-ов: при нескольких переносах назван первый, остальные файлы — числом.

## 9. Ответ с Linked machine

Code: `src/main/agent/client-events.ts:192-199` · key lines: 195, 197, 198

```ts
function openedAnswer(sessions: MaskedSessions, session: Session, request: OpenRequestEvent, text: string): string {
  if (!masks(sessions) || text.match(PLACEHOLDER) === null) return text
  const { masker } = linkedMasking(sessions, session)
  const shown = JSON.stringify(masker.masked(request, shapeOf(request)))
  masker.save()
  const written = JSON.stringify(request)
  return text.replace(PLACEHOLDER, (placeholder) => (shown.includes(placeholder) && !written.includes(placeholder) ? (masker.valueOf(placeholder) ?? placeholder) : placeholder))
}
```

- Что делает: меняет имя на значение, только если вопрос показан с этим именем, а сам агент имени не писал.
- Почему здесь: Ticket просит вернуть значения до того, как ответ попадёт агенту. Сужение — решение этого PR-а: такое имя агент видит вместо скрытого от него значения.
- Без него: агент написал бы в вопросе `‹API_KEY_1›`, человек повторил бы его, и ключ попал бы к model.
- Требование: [Готово, когда](../issues/272-masking-вопросы-и-уведомления-к-linked-machine.md#готово-когда)
- Риски и пробелы test-ов: имя, которого в вопросе нет, останется именем; об этом сказано в `docs/features/masking.md`.

## 10. Masking не сработал

Code: `test/contract/linked-texts.test.ts:288-298` · key lines: 291, 295, 297

```ts
  it('a text that cannot be masked does not go: a Linked machine reads a line without it, and the rest of the list', async () => {
    live.get(ID)!.requests = [permission({ command: `curl ${TOKEN}` })]
    read = () => ({ ...nothing, sessions: [asking()], pullRequests: [{ group: 'needs-fix', rows: [{}] }] })
    vi.spyOn(store, 'table').mockImplementation(() => {
      throw new Error('could not read the masking secrets file')
    })
    const there = await get(LINKED)
    expect(there.asks.map((ask) => [ask.kind, ask.text])).toEqual([['permission', NOT_SHOWN], ['pull-requests', '1 PR needs you']])
    expect(there.asks[0]!.target).toEqual({ kind: 'session', sessionId: ID, requestId: 'r1' })
    expect((await get(WINDOW)).asks[0]!.text).toBe(`Bash: curl ${TOKEN}`)
  })
```

- Что делает: ломает чтение таблицы и требует: на Linked machine строка без содержания, остальной список на месте, в окне настоящий текст.
- Почему здесь: п. 5 «Готово, когда»; для уведомления и view такие же test-ы рядом.
- Без него: возврат к отправке текста при ошибке никто бы не заметил.
- Требование: [Готово, когда](../issues/272-masking-вопросы-и-уведомления-к-linked-machine.md#готово-когда)
- Риски и пробелы test-ов: ошибка подставлена через spy, а не настоящим повреждённым файлом.

## 11. Что сознательно не меняли

- Список Assistant-а, ошибки Autopilot-а и прошлых run-ов Schedule, имена живых Session терминала, Flight Recorder и файлы Project-а уходят как раньше. Ticket их не называет; они перечислены в `docs/features/masking.md`.

## 12. Как проверено

- 48 test-файлов изменённых модулей и их прямых пользователей — exit 0.
- `--repeats 9`: девять изменённых test-файлов — exit 0; после третьего круга ещё раз три изменённых в нём файла, 112 test-ов — exit 0. `test/unit/notify.test.ts` при повторе был красным до worfy-polish/291, он в этом же PR.
- 28 mutant-ов второго круга и 10 третьего — каждый красный; один сначала выжил, под него дописана проверка значения на двух строках.
- gate fast не запускался: полный run — CI.

## Проверить себя

### 1. Почему для Linked machine список Asks собирается заново, а не маскируется готовый?
Ответ: в готовом тексты уже обрезаны и склеены в строку. Разрезанное значение не узнать, поэтому Masking идёт до обрезки, по исходным текстам.
Строки: `src/main/asks/hub.ts:320-326`

### 2. Человек на Linked machine написал в ответе имя `‹API_KEY_1›`. Когда агент получит вместо него значение?
Ответ: когда значение стоит в самом вопросе, то есть агент его уже знает. Если имя написал сам агент, значение от него скрыто, и имя остаётся.
Строки: `src/main/agent/client-events.ts:192-199`

### 3. Session закрылась раньше, чем получила id. Что увидит Linked machine вместо её ошибки?
Ответ: строку без содержания. Таблица такой Session была только в памяти и пропала с ней, а без неё неизвестно, что скрыто вручную.
Строки: `src/main/agent/client-events.ts:124-140`

### 4. Почему status block для Linked machine строится второй раз, а не маскируется готовый?
Ответ: в готовом блоке переводы строк уже заменены пробелами. Таблицу узнают по первой строке, а значение на двух строках — по его переводу строки, поэтому Masking идёт по исходным текстам.
Строки: `src/main/agent/orchestrator.ts:714-718`
