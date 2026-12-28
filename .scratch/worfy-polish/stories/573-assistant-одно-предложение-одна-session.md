# Code story — worfy-polish 573: Одно предложение Assistant-а начинает одну Session, и остатки одного экрана на двух Machine

Kind: pr · Epic: worfy-polish · Ticket: 573 · PR: - · Language: ru

## 1. Что было не так

Один Assistant виден на двух Machine. Предложение, текст которого написала сама worfy, ничем не держалось: два Start сразу давали две Session.
Пометка «Session уже есть» жила в памяти и терялась при перезапуске. Рядом остались мелочи: карточка чужого правила уходила на другую Machine,
home писал Summary для закрытой вкладки, а поле сообщения теряло фокус при коротком обрыве.

- Требование: [Что делаем](../issues/573-assistant-одно-предложение-одна-session.md#что-делаем)

## 2. За что держится Start

Code: `src/main/assistant/window/view.ts:1111-1119` · key lines: 1115, 1116, 1118

```ts
  private suggestionsOf({ itemId, proposalId }: StartRequest): Suggestion[] {
    const proposal = proposalId === null ? undefined : this.deps.proposals.list().find((each) => each.id === proposalId)
    if (proposalId !== null && proposal === undefined) throw new Error(PROPOSAL_GONE)
    const about = itemId ?? proposal?.item ?? null
    const item: Suggestion[] = about === null ? [] : [{ kind: 'item', id: about, version: this.allItems().find((each) => each.id === about)?.revision ?? '' }]
    // A proposal without a text of its own stands on an item beside worfy's text.
    return proposal === undefined || (proposal.prepare === null && itemId !== null) ? item : [suggestedText(proposal.id, proposal.prepare?.text ?? ''), ...item]
  }

```

- Что делает: называет, что начинают: первым само предложение, вторым пункт, о котором оно. Версия — digest текста или revision пункта.
- Почему здесь: Ticket требует держать по пункту то, что worfy предложила сама, и отпускать, когда Assistant заменил текст. Пункт после proposal добавлен по review.
- Без него: после Start по тексту Assistant-а та же карточка предлагает текст worfy, и на один красный run выходит вторая Session.
- Требование: [Что делаем](../issues/573-assistant-одно-предложение-одна-session.md#что-делаем)
- Риски и пробелы test-ов: новый текст Assistant-а о том же run может начать ещё одну Session: так задумано. Test-ы: `assistant-window.test.ts` и пара Machine в `assistant-home-view.test.ts`.

## 3. Когда Start отказывает

Code: `src/main/assistant/window/view.ts:1087-1105` · key lines: 1089, 1091, 1092, 1095, 1103

```ts
    const of = this.suggestionsOf(request)
    const keys = of.map(({ kind, id }) => `${kind}:${id}`)
    if (keys.some((key) => this.starting.has(key))) throw new Error(START_ON_ITS_WAY)
    const made = of[0] === undefined ? undefined : this.madeOf(of[0])
    const there = made !== undefined && isForeign(made.projectId) ? this.deps.nodeThere?.(made.projectId, made.nodeId) : undefined
    if (made !== undefined && there === undefined) throw new Error(START_MADE)
    if (there === undefined && (project.machine === undefined || startThere === undefined)) return this.started(request, of, this.deps.start(projectId, text))
    const run = async (): Promise<StartedThere> => {
      if (there !== undefined && (await there)) throw new Error(START_MADE)
      return project.machine === undefined || startThere === undefined ? this.deps.start(projectId, text) : startThere(projectId, text)
    }
    for (const key of keys) this.starting.add(key)
    return run()
      .then((started) => this.started(request, of, started))
      .finally(() => {
        for (const key of keys) this.starting.delete(key)
      })
  }

```

- Что делает: отказывает, если Start уже идёт или Node прежней Session ещё есть. О своём Node отвечает сразу, о чужом спрашивает другую Machine. На время пути держит пометку и снимает её при любом исходе.
- Почему здесь: Ticket требует снимать пометку после записи файла: `finally` стоит после `started`, который пишет. Вопрос о Node добавлен по review.
- Без него: отказ остаётся навсегда, хотя Session уже удалили, или между ответом другой Machine и записью проходит второй Start.
- Требование: [Что делаем](../issues/573-assistant-одно-предложение-одна-session.md#что-делаем)
- Риски и пробелы test-ов: «в пути» остаётся в памяти: после перезапуска посреди Start второй щелчок пройдёт. Если другая Machine не ответила о Node, Start отказывает.

## 4. Session, которую удалили, ничего не держит

Code: `src/main/assistant/window/view.ts:1121-1124` · key lines: 1122, 1123

```ts
  private madeOf({ kind, id, version }: Suggestion): StartedOf['node'] {
    const node = this.load().starts?.find((made) => made.kind === kind && made.id === id && made.version === version)?.node
    return node === undefined || (!isForeign(node.projectId) && this.deps.hasNode?.(node.projectId, node.nodeId) === false) ? undefined : node
  }
```

- Что делает: находит Node Session, которую начало предложение, и забывает о нём, если на своём Canvas его больше нет.
- Почему здесь: по review: отказ должен действовать, только пока Session есть.
- Без него: через день run всё ещё красный, Session удалена, а Start отвечает, что она на Canvas.
- Требование: [Что делаем](../issues/573-assistant-одно-предложение-одна-session.md#что-делаем)
- Риски и пробелы test-ов: архивный Node считается существующим. Если `layout.json` не прочитался, Node тоже считается существующим. Запись без Node ничего не держит.

## 5. Пометка лежит в файле

Code: `src/main/assistant/window/view.ts:1157-1163` · key lines: 1161, 1162

```ts
  private made(of: readonly StartedOf[]): void {
    if (of.length === 0) return
    const proposals = new Set(this.deps.proposals.list().map((proposal) => proposal.id))
    const items = new Set(this.allItems().map((item) => item.id))
    const stands = ({ kind, id }: StartedOf): boolean => (kind === 'proposal' ? proposals.has(id) : items.has(id) || this.mayBeThere(id))
    this.keep((state) => void (state.starts = [...(state.starts ?? []).filter((each) => stands(each) && !of.some(({ kind, id }) => each.kind === kind && each.id === id)), ...of]), 'the note of a started Session')
  }
```

- Что делает: пишет в `assistant/window.json`, какую Session начали предложение и его пункт, и убирает пометки о том, чего больше нет.
- Почему здесь: Ticket требует, чтобы пометка пережила перезапуск. Пункт, о котором сейчас нельзя узнать, считается живым.
- Без него: после перезапуска предложение, чья Session осталась без текста, начинает вторую.
- Требование: [Что делаем](../issues/573-assistant-одно-предложение-одна-session.md#что-делаем)
- Риски и пробелы test-ов: если файл не записался, пометка держится в памяти до следующей записи. Поле `starts` необязательное, прежний файл читается.

## 6. Карточка заранее говорит о Session

Code: `src/main/assistant/window/view.ts:604-609` · key lines: 607, 608

```ts
    const startedOf = (suggestion: Suggestion, item?: AttentionItem): { started?: StartedView } => {
      const own = this.madeOf(suggestion)
      const made = own ?? (item === undefined ? undefined : this.madeOf({ kind: 'item', id: item.id, version: item.revision }))
      if (made === undefined || !names.has(made.projectId)) return {}
      return { started: { open: { kind: 'session', projectId: made.projectId, nodeId: made.nodeId }, again: own === undefined || isForeign(made.projectId) } }
    }
```

- Что делает: даёт карточке ссылку на начатую Session и ответ, можно ли пробовать Start ещё раз.
- Почему здесь: по review: на карточке заранее видно, что Session начата, и к ней можно перейти. Project, которого в этом виде экрана нет, не называется.
- Без него: человек узнаёт о Session только из отказа после Start, а id Demo Project-а может уйти на другую Machine.
- Требование: [Что делаем](../issues/573-assistant-одно-предложение-одна-session.md#что-делаем)
- Риски и пробелы test-ов: для Session на другой Machine Prepare остаётся: есть ли она, станет известно при Start. Снимки при 240, 320 и 440 px, настоящее окно не проверялось.

## 7. Имена в пометке на другой Machine

Code: `src/main/assistant/home/ids.ts:132-137` · key lines: 133, 135, 136

```ts
  const start = (kept: StartedOf): StartedOf[] => {
    const next = kept.node === undefined ? kept : { ...kept, node: { ...kept.node, projectId: project(kept.node.projectId) } }
    if (kept.kind === 'proposal') return [next]
    const [id, version] = [item(kept.id), revision(kept.id, kept.version)]
    return id === null || version === null ? [] : [{ ...next, id, version }]
  }
```

- Что делает: переводит Project, id пункта и revision в имена другой Machine. Пометка о пункте, который успел измениться, уходит.
- Почему здесь: состояние окна уже переводится в этом файле при переезде; Snooze пользуется тем же `revision`.
- Без него: при переезде Assistant-а пометка не найдёт свой пункт, и Start пройдёт второй раз.
- Требование: [Что делаем](../issues/573-assistant-одно-предложение-одна-session.md#что-делаем)
- Риски и пробелы test-ов: проверена только сама функция, в `assistant-home-ids.test.ts`: в `src/main` её пока никто не вызывает.

## 8. Карточка чужого правила остаётся дома

Code: `src/main/assistant/window/view.ts:440-441` · key lines: 441

```ts
    // A card of a rule names the Project of that rule in its rows.
    const rulesSeen = (change: AssistantProposal['change']): boolean => Object.keys(change?.duties ?? {}).every((duty) => seen(projectOfDuty(duty)))
```

- Что делает: смотрит, правила каких Project-ов меняет карточка настройки, и не показывает на другой Machine карточку о Project-е, который живёт только здесь.
- Почему здесь: Ticket называет это место; остальные источники экрана отбираются здесь же.
- Без него: название и строки карточки Demo Project-а видны на второй Machine.
- Требование: [Что делаем](../issues/573-assistant-одно-предложение-одна-session.md#что-делаем)
- Риски и пробелы test-ов: строка Journal об Undo такой карточки получила Project и тоже остаётся дома.

## 9. home узнаёт, что вкладку закрыли при обрыве

Code: `src/main/assistant/home/forward.ts:277-293` · key lines: 284, 285, 288

```ts
  private tellSummary(): void {
    const home = this.home()
    const closed = this.watchers.size === 0
    const trouble = this.trouble()?.kind
    if (home === null) return
    const { access, epoch } = this.deps.link(home.id)
    if (access !== 'all') return
    if (trouble !== undefined && (!closed || trouble === 'offline' || trouble === 'moving')) return
    if (!closed) this.counted = epoch
    this.do('summary', { op: closed ? 'close' : 'open' }).then(
      () => {
        if (closed && this.watchers.size === 0) this.counted = null
      },
      (error: unknown) => this.log(`the tab Summary was not told of: ${error instanceof Error ? error.message : String(error)}`),
    )
  }

```

- Что делает: помнит соединение, в котором home услышал «вкладка открыта», и забывает его, когда home принял «закрыта». Следующий экран того же соединения досылает это.
- Почему здесь: Ticket называет `home/forward.ts`. Обрыв короче 10 s не кончает соединение, поэтому home сам никого не вычёркивает.
- Без него: home пишет Summary, на которое никто не смотрит, и тратит запросы к модели.
- Требование: [Что делаем](../issues/573-assistant-одно-предложение-одна-session.md#что-делаем)
- Риски и пробелы test-ов: обрыв в test-е ставится на паузу рукой, настоящей сети в нём нет.

## 10. Поле не теряет фокус

Code: `src/renderer/assistant/AssistantPanel.tsx:657-662` · key lines: 657, 661

```tsx
  const disabled = away === null && held !== null
  const gone = away !== null
  // Chromium takes the focus from a disabled field, and from Send once the text went, without a blur.
  useLayoutEffect(() => {
    if (disabled || (gone && box.current?.contains(document.activeElement) !== true)) onWriting(false)
  }, [disabled, gone, onWriting])
```

- Что делает: оставляет поле включённым, пока экрана Assistant-а нет: печатать можно, отправить нельзя. Отметка «человек пишет» снимается, если фокуса в блоке поля и кнопок уже нет.
- Почему здесь: Ticket требует, чтобы поле не теряло фокус при обрыве. Поле стоит под экраном и под строкой о причине одним элементом.
- Без него: обрыв на секунду выбрасывает человека из поля посреди слова.
- Требование: [Что делаем](../issues/573-assistant-одно-предложение-одна-session.md#что-делаем)
- Риски и пробелы test-ов: тому, кто не писал, поле без связи не показывается: так решено в worfy-assistant-home/03. Настоящее окно не проверялось.

## 11. Меню Snooze не открывается само

Code: `src/renderer/assistant/parts.tsx:77-79` · key lines: 79

```tsx
  const held = acts['aria-disabled'] !== undefined
  // Closed for good: it does not open by itself once the button works again.
  if (open && held) setOpen(false)
```

- Что делает: закрывает меню, когда кнопка стала неактивной.
- Почему здесь: Ticket называет это место. Раньше меню только пряталось.
- Без него: когда Full access вернулся, меню всплывает без щелчка.
- Требование: [Что делаем](../issues/573-assistant-одно-предложение-одна-session.md#что-делаем)
- Риски и пробелы test-ов: рядом исправлены отказ Prepare, который называл id вместо имени Machine, и длинное имя, которое выталкивало Start. Перенос имени видно на снимках, test проверяет правило в таблице стилей.

## 12. Project, который другая Machine не прочитала

Code: `src/renderer/assistant/home.ts:54-57` · key lines: 55, 57

```ts
  // It answers, but could not read the items of this Project: what is known of them is from before that answer.
  const notRead = home.online && home.access !== 'off' && item.projectId !== null && home.notRead?.includes(item.projectId) === true
  if (item.unavailable === true && notRead) {
    parts.push(`${name} could not read the items of ${item.projectName ?? 'this Project'}.${home.knownAt === undefined ? '' : ` This is from before ${shortTime(home.knownAt)}.`}`)
```

- Что делает: отличает «Machine не ответила» от «ответила, но этот Project не прочитала».
- Почему здесь: об этом попросил ticket 566, где ответ другой Machine называет такие Project-ы. Требования в ticket 573 нет.
- Без него: карточка говорит «PC has not answered yet», хотя PC ответил.
- Требование: [Что делаем](../issues/573-assistant-одно-предложение-одна-session.md#что-делаем)
- Риски и пробелы test-ов: поле `notRead` пока никто не заполняет: строка в `forward-app.ts` ждёт ветку 566. Без поля текст прежний, это проверено.

## 13. Что сознательно не меняли

- Новый текст Assistant-а о том же пункте может начать ещё одну Session.
- Работа пробуждений: ею занят ticket 566.
- ADR-0005: новое поле файла названо в «Итоге» ticket-а.

## 14. Как проверено

- Все test-ы Assistant-а, таблиц стилей и сканеров репозитория через `node scripts/vitest-electron.mjs`, 149 файлов: exit 0.
- Пять изменённых файлов с test-ами с `--repeats 9`, types, eslint, `check-feature-docs`: exit 0.
- 43 mutant-а, все красные: 23 в первом круге, 20 в круге после review. Девять новых и изменённых test-ов красные на прежнем `view.ts`.
- Снимки карточки с начатой Session при 240, 320 и 440 px, Prepare при 800 и 480 px и поля при обрыве, в обеих темах, в headless Chrome с настоящими стилями.
- Не запускались e2e, окно приложения, gate fast, Windows и две настоящие Machine.

## Проверить себя

### 1. Почему в пометке кроме id есть версия?
Ответ: Assistant может заменить текст того же предложения, а пункт может измениться. Это уже другое предложение, и его Start не должен упираться в старую пометку.
Строки: `src/main/assistant/window/view.ts:1111-1119`

### 2. Почему «Start в пути» не пишется в файл, а «сделано» пишется?
Ответ: пометка пути снимается при любом исходе. После перезапуска исход неизвестен, и записанная пометка заперла бы предложение навсегда.
Строки: `src/main/assistant/window/view.ts:1089-1105`

### 3. Почему для своей Session карточка прячет Prepare, а для Session на другой Machine оставляет?
Ответ: о своём Node worfy знает сразу и второй Start точно отклонит. Удалён ли Node на другой Machine, знает только она, и спрашивают её при Start. Без Prepare человек не смог бы начать заново.
Строки: `src/main/assistant/window/view.ts:1121-1124`

### 4. Почему home сам не замечает, что вкладку закрыли при коротком обрыве?
Ответ: соединение для него продолжается, и он считает прежнее окно смотрящим. Поэтому вторая Machine помнит, в каком соединении сказала «открыта», и досылает «закрыта».
Строки: `src/main/assistant/home/forward.ts:277-293`
