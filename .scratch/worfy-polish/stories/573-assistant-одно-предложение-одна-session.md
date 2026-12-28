# Code story — worfy-polish 573: Одно предложение Assistant-а начинает одну Session, и остатки одного экрана на двух Machine

Kind: pr · Epic: worfy-polish · Ticket: 573 · PR: - · Language: ru

## 1. Что было не так

Один Assistant виден на двух Machine. Предложение, текст которого написала сама worfy, ничем не держалось: два Start сразу давали две Session.
Пометка «Session уже есть» жила в памяти и терялась при перезапуске. Рядом остались мелочи: карточка чужого правила уходила на другую Machine,
home писал Summary для закрытой вкладки, а поле сообщения теряло фокус при коротком обрыве.

- Требование: [Что делаем](../issues/573-assistant-одно-предложение-одна-session.md#что-делаем)

## 2. За что держится Start

Code: `src/main/assistant/window/view.ts:1084-1091` · key lines: 1088, 1090

```ts
  private suggestionOf({ itemId, proposalId }: StartRequest): StartedOf | null {
    const proposal = proposalId === null ? undefined : this.deps.proposals.list().find((each) => each.id === proposalId)
    if (proposalId !== null && proposal === undefined) throw new Error(PROPOSAL_GONE)
    // A proposal without a text of its own stands on an item beside worfy's text.
    if (proposal !== undefined && (proposal.prepare !== null || itemId === null)) return { kind: 'proposal', id: proposal.id, version: digestOf(proposal.prepare?.text ?? '') }
    if (itemId === null) return null
    return { kind: 'item', id: itemId, version: this.allItems().find((each) => each.id === itemId)?.revision ?? '' }
  }
```

- Что делает: называет предложение, которое начинают: proposal с digest-ом текста или пункт с его revision. Другая версия — другое предложение.
- Почему здесь: Ticket требует держать по пункту то, что worfy предложила сама, и отпускать, когда Assistant заменил текст.
- Без него: два Start по одному пункту с двух Machine дают две Session, а новый текст Assistant-а остаётся запертым старой пометкой.
- Требование: [Что делаем](../issues/573-assistant-одно-предложение-одна-session.md#что-делаем)
- Риски и пробелы test-ов: у красного CI ветки main revision — это commit, поэтому каждый новый красный commit может начать свою Session. Test-ы: `assistant-window.test.ts` и пара Machine в `assistant-home-view.test.ts`.

## 3. Два отказа и пометка на время пути

Code: `src/main/assistant/window/view.ts:1069-1078` · key lines: 1069, 1070, 1072, 1076

```ts
    if (key !== null && this.starting.has(key)) throw new Error(START_ON_ITS_WAY)
    if (of !== null && this.load().starts?.some((made) => made.kind === of.kind && made.id === of.id && made.version === of.version) === true) throw new Error(START_MADE)
    if (project.machine === undefined || startThere === undefined) return this.started(request, of, this.deps.start(projectId, text))
    if (key !== null) this.starting.add(key)
    return startThere(projectId, text)
      .then((started) => this.started(request, of, started))
      .finally(() => {
        if (key !== null) this.starting.delete(key)
      })
  }
```

- Что делает: отказывает, если Start уже идёт или Session уже сделана. На время пути ставит пометку и снимает её при любом исходе.
- Почему здесь: Ticket требует снимать пометку после записи файла: `finally` стоит после `started`, который пишет.
- Без него: между ответом другой Machine и записью есть щель, в которую проходит второй Start.
- Требование: [Что делаем](../issues/573-assistant-одно-предложение-одна-session.md#что-делаем)
- Риски и пробелы test-ов: «в пути» остаётся в памяти. После перезапуска посреди Start второй щелчок пройдёт, как и при ответе «May have been started».

## 4. Пометка «сделано» лежит в файле

Code: `src/main/assistant/window/view.ts:1123-1128` · key lines: 1126, 1127

```ts
  private made(of: StartedOf): void {
    const proposals = new Set(this.deps.proposals.list().map((proposal) => proposal.id))
    const items = new Set(this.allItems().map((item) => item.id))
    const stands = ({ kind, id }: StartedOf): boolean => (kind === 'proposal' ? proposals.has(id) : items.has(id) || this.mayBeThere(id))
    this.keep((state) => void (state.starts = [...(state.starts ?? []).filter((each) => stands(each) && !(each.kind === of.kind && each.id === of.id)), of]), 'the note of a started Session')
  }
```

- Что делает: пишет в `assistant/window.json`, что Session предложения есть, и убирает пометки о предложениях и пунктах, которых больше нет.
- Почему здесь: Ticket требует, чтобы пометка пережила перезапуск. Пункт, о котором сейчас нельзя узнать, считается живым.
- Без него: после перезапуска предложение, чья Session осталась без текста, начинает вторую.
- Требование: [Что делаем](../issues/573-assistant-одно-предложение-одна-session.md#что-делаем)
- Риски и пробелы test-ов: если файл не записался, пометка держится в памяти до следующей записи. Поле `starts` необязательное, прежний файл читается.

## 5. Пометка переезжает с Assistant-ом

Code: `src/main/assistant/home/ids.ts:132-136` · key lines: 133, 134, 135

```ts
  const start = (kept: StartedOf): StartedOf[] => {
    if (kept.kind === 'proposal') return [kept]
    const [id, version] = [item(kept.id), revision(kept.id, kept.version)]
    return id === null || version === null ? [] : [{ ...kept, id, version }]
  }
```

- Что делает: переводит id пункта и revision в имена другой Machine. Пометка о пункте, который успел измениться, уходит.
- Почему здесь: состояние окна уже переводится в этом файле при переезде; Snooze пользуется тем же `revision`.
- Без него: после переезда пометка не находит свой пункт, и Start проходит второй раз.
- Требование: [Что делаем](../issues/573-assistant-одно-предложение-одна-session.md#что-делаем)
- Риски и пробелы test-ов: проверено в `assistant-home-ids.test.ts`. Переезд между двумя настоящими Machine не проверялся.

## 6. Карточка чужого правила остаётся дома

Code: `src/main/assistant/window/view.ts:431-432` · key lines: 432

```ts
    // A card of a rule names the Project of that rule in its rows.
    const rulesSeen = (change: AssistantProposal['change']): boolean => Object.keys(change?.duties ?? {}).every((duty) => seen(projectOfDuty(duty)))
```

- Что делает: смотрит, правила каких Project-ов меняет карточка настройки, и не показывает на другой Machine карточку о Project-е, который живёт только здесь.
- Почему здесь: Ticket называет это место; остальные источники экрана отбираются здесь же.
- Без него: название и строки карточки Demo Project-а видны на второй Machine.
- Требование: [Что делаем](../issues/573-assistant-одно-предложение-одна-session.md#что-делаем)
- Риски и пробелы test-ов: строка Journal об Undo такой карточки получила Project и тоже остаётся дома.

## 7. home узнаёт, что вкладку закрыли при обрыве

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

## 8. Поле не теряет фокус

Code: `src/renderer/assistant/AssistantPanel.tsx:654-658` · key lines: 654, 657

```tsx
  const disabled = away === null && held !== null
  // Chromium takes the focus from it without a blur.
  useEffect(() => {
    if (disabled) onWriting(false)
  }, [disabled, onWriting])
```

- Что делает: оставляет поле включённым, пока экрана Assistant-а нет: печатать можно, отправить нельзя. Поле, выключенное по другой причине, снимает отметку «человек пишет».
- Почему здесь: Ticket требует, чтобы поле не теряло фокус при обрыве. Поле стоит под экраном и под строкой о причине одним элементом.
- Без него: обрыв на секунду выбрасывает человека из поля посреди слова.
- Требование: [Что делаем](../issues/573-assistant-одно-предложение-одна-session.md#что-делаем)
- Риски и пробелы test-ов: тому, кто не писал, поле без связи не показывается: так решено в worfy-assistant-home/03. Настоящее окно не проверялось.

## 9. Меню Snooze не открывается само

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

## 10. Project, который другая Machine не прочитала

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

## 11. Что сознательно не меняли

- Prepare у пункта после Start остаётся, повторный Start отвечает отказом.
- Работа пробуждений: ею занят ticket 566.
- ADR-0005: новое поле файла названо в «Итоге» ticket-а.

## 12. Как проверено

- Все test-ы Assistant-а, таблиц стилей и сканеров репозитория через `node scripts/vitest-electron.mjs`, 149 файлов: exit 0.
- Четыре изменённых файла с test-ами с `--repeats 9`, types, eslint, `check-feature-docs`: exit 0.
- 23 mutant-а, все красные: по каждому пункту ticket-а и для текста о непрочитанном Project-е.
- Снимки Prepare при 800 и 480 px и поля при обрыве, в обеих темах, в headless Chrome с настоящими стилями.
- Не запускались e2e, окно приложения, gate fast, Windows и две настоящие Machine.

## Проверить себя

### 1. Почему в пометке кроме id есть версия?
Ответ: Assistant может заменить текст того же предложения, а пункт может измениться. Это уже другое предложение, и его Start не должен упираться в старую пометку.
Строки: `src/main/assistant/window/view.ts:1084-1091`

### 2. Почему «Start в пути» не пишется в файл, а «сделано» пишется?
Ответ: пометка пути снимается при любом исходе. После перезапуска исход неизвестен, и записанная пометка заперла бы предложение навсегда.
Строки: `src/main/assistant/window/view.ts:1069-1078`

### 3. Почему home сам не замечает, что вкладку закрыли при коротком обрыве?
Ответ: соединение для него продолжается, и он считает прежнее окно смотрящим. Поэтому вторая Machine помнит, в каком соединении сказала «открыта», и досылает «закрыта».
Строки: `src/main/assistant/home/forward.ts:277-293`
