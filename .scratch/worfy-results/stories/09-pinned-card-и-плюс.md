# Code story — worfy-results 09: Pinned Card, «+» в панели и Pin в деталях Card-а

Kind: pr · Epic: worfy-results · Ticket: 09 · PR: - · Language: ru

## 1. Что было не так

Card живёт только на Canvas: работать с ней рядом с разговором Orchestrator-а нельзя, а расписание Project-а из панели
не открыть. В деталях Card-а (Ticket 05) есть Open on Canvas, но нет Pin, а в шапке панели нет «+».

- Требование: [Что происходит](../issues/09-pinned-card-и-плюс.md#что-происходит)

## 2. Закреплённая Card — файл в папке данных Project-а

Code: `src/main/projects/pinned-card.ts:17-25` · key lines: 19, 24

```ts
/** The Card the Project pins; null when there is no file yet or it pins none (an unreadable file is set aside by readJsonFile). */
export function readPinnedCard(projectDataDir: string): string | null {
  return readJsonFile(pinnedCardPath(projectDataDir), pinnedCardFileSchema)?.cardId ?? null
}

/** Pins `cardId` in place of the Card pinned before; null unpins. */
export function writePinnedCard(projectDataDir: string, cardId: string | null): void {
  writeJsonFile(pinnedCardPath(projectDataDir), pinnedCardFileSchema, { cardId })
}
```

- Что делает: читает и пишет `<Project data folder>/pinned-card.json` — одна Card на Project; новая Pin перезаписывает
  прежнюю, Unpin пишет `null`.
- Почему здесь: Ticket называет `src/main/layout/store.ts` или `src/main/projects/settings.ts` и оставляет выбор
  «Итог»-у; выбран отдельный файл рядом с `settings.json`, причины — в «Итог». Папка данных Project-а — ADR-0120,
  пункт 7, и Amendment ADR-0005 от 2026-12-04.
- Без него: закреплённая Card терялась бы при перезапуске, или запись шла бы в Layout и меняла Canvas.
- Требование: [Что строить](../issues/09-pinned-card-и-плюс.md#что-строить), пункт 4
- Риски и пробелы test-ов: файл, который не читается, `readJsonFile` откладывает в сторону, и Project остаётся без
  закреплённой Card; этот случай отдельным test-ом не проверен.

## 3. Отказ всякому вызову через Link

Code: `src/main/ipc/pinned-card.ts:33-42` · key lines: 34, 38

```ts
    defineHandler(pinnedCardGet, ({ projectId }, { event }) => {
      if (isRemoteCall(event) && localOnly().has(projectId)) throw new Error(`No Project with id ${projectId}`)
      return { projectId, cardId: readPinnedCard(dataDirOf(projectId)) }
    }),
    defineHandler(pinnedCardSet, ({ projectId, cardId }, { event }) => {
      if (isRemoteCall(event)) throw new Error(PIN_ON_OWN_MACHINE)
      const dataDir = dataDirOf(projectId)
      writePinnedCard(dataDir, cardId)
      return { projectId, cardId: readPinnedCard(dataDir) }
    }),
```

- Что делает: `pinnedCard.set` отказывает с причиной каждому вызову, пришедшему через Link, при любом уровне доступа;
  `pinnedCard.get` отвечает с правом Project-а.
- Почему здесь: так велит ADR-0120, пункт 6: `write` ADR-0066 отказывает только при Read only, поэтому проверка — в
  handler-е, по `isRemoteCall`, как уже отказывает `src/main/ipc/projects.ts`.
- Без него: Linked machine с Full access закрепила бы Card на чужой Machine.
- Требование: [Что строить](../issues/09-pinned-card-и-плюс.md#что-строить), пункт 5
- Риски и пробелы test-ов: настоящий Link не поднимается: test подаёт клиент со строковым id, как `ipc-adapter.ts`.

## 4. Вкладка — тот же iframe и тот же мост, что на Canvas

Code: `src/renderer/project-panel/PinnedCardTab.tsx:63-86` · key lines: 70, 86

```tsx
  else
    body = (
      <iframe
        // A new frame for every revision, as on the Canvas: reloading means a fresh document from the protocol.
        key={`${src}#${info.revision}`}
        className="w-pinned-card__frame"
        src={src}
        sandbox={CARD_SANDBOX}
        referrerPolicy="no-referrer"
        title={title}
        data-testid="pinned-card-frame"
        data-revision={info.revision}
      />
    )

  const unpin = () => {
    setFailed(null)
    void setPinnedCard(projectId, null).then((reason) => {
      if (reason !== undefined) setFailed(reason)
    })
  }

  return (
    <div className="w-pinned-card" data-testid="pinned-card" data-card-id={cardId}>
```

- Что делает: показывает Card той же рамкой, что Node на Canvas (`useCard`, `frameUrl`, `CARD_SANDBOX` теперь в
  `canvas/nodes/card-frame.ts`); обёртка несёт `data-card-id`, и мост окна `overlays/CardBridge.tsx` находит эту рамку
  так же, как рамку Node-а.
- Почему здесь: Ticket называет новые файлы в `src/renderer/project-panel/` и «тот же iframe с тем же мостом и теми же
  правами». Мост ищет рамки по `[data-card-id] iframe` — это видно в `CardBridge.tsx`, его код не менялся.
- Без него: Card во вкладке не получила бы ответа на `data.get` и `workflow.get` — мост её бы не узнал.
- Требование: [Что строить](../issues/09-pinned-card-и-плюс.md#что-строить), пункт 1
- Риски и пробелы test-ов: мост работает, пока смонтирован Canvas (он скрыт, но смонтирован в `AppShell.tsx`) и
  открыт тот же Project; в настоящем окне это не проверялось, только component test.

## 5. Вкладка есть, пока Card закреплена

Code: `src/renderer/project-panel/ProjectPanel.tsx:120-126` · key lines: 123, 124

```tsx
  const chosen = shownTabs((state) => state.byProject[rail.projectId] ?? 'work')
  // The Pinned Card's tab stands while the Project pins a Card; unpinned, the panel shows Work (worfy-results ticket 09).
  const pinned = usePinnedCard(rail.projectId)
  const shownTabList = pinned === null ? TABS : [...TABS, PINNED_TAB]
  const tab: Tab = chosen === 'pinned' && pinned === null ? 'work' : chosen
  // «+» → Pin a Card: the Project's Cards to choose from, in place of the open tab until one is chosen or Back.
  const [choosing, setChoosing] = useState(false)
```

- Что делает: четвёртая вкладка Pinned Card появляется, только когда Project закрепил Card; после Unpin панель
  показывает Work.
- Почему здесь: Ticket называет `src/renderer/project-panel/`; место вкладки (последней) — выбор, записанный в «Итог».
- Без него: вкладка без Card была бы пустой, или после Unpin панель осталась бы на несуществующей вкладке.
- Требование: [Готово, когда](../issues/09-pinned-card-и-плюс.md#готово-когда), пункт 1
- Риски и пробелы test-ов: четыре вкладки в панели 320 px прокручиваются вбок без полосы; как это выглядит, не
  проверялось глазами.

## 6. Pin: отказ в окне Linked machine, вкладка открывается

Code: `src/renderer/project-panel/pinned-card.ts:43-51` · key lines: 45, 49

```ts
export async function setPinnedCard(projectId: string, cardId: string | null): Promise<string | undefined> {
  const refused = pinRefusal()
  if (refused !== null) return refused
  const result = await invoke('pinnedCard.set', { projectId, cardId })
  if (!result.ok) return result.error
  keep(result.value.projectId, result.value.cardId)
  if (result.value.cardId !== null) chooseTab(projectId, 'pinned')
  return undefined
}
```

- Что делает: окно Linked machine не шлёт Pin и Unpin вовсе и отдаёт причину; иначе пишет через main и открывает
  вкладку Pinned Card.
- Почему здесь: ADR-0120, пункт 6: «Окно Linked machine Pin не предлагает»; кнопки Pin, Pin a Card и Unpin там
  неактивны, причина — строкой рядом.
- Без него: окно Linked machine отправило бы запись и показало бы отказ main-а только после щелчка.
- Требование: [Готово, когда](../issues/09-pinned-card-и-плюс.md#готово-когда), пункт 4
- Риски и пробелы test-ов: другие окна той же Machine об изменении не узнают до перезагрузки — события нет, выбор в
  «Итог».

## 7. «+»: Scheduled tasks и Pin a Card

Code: `src/renderer/project-panel/PanelPlus.tsx:29-37` · key lines: 29, 30

```tsx
      <MenuItem onClick={() => setView('schedules')}>Scheduled tasks</MenuItem>
      <MenuItem disabled={refusal !== null} onClick={onPinACard} {...(refusal === null ? {} : { 'aria-description': refusal })}>
        Pin a Card
        {refusal === null ? null : (
          <span className="w-project-panel__plus-reason" data-testid="pin-a-card-refused">
            {refusal}
          </span>
        )}
      </MenuItem>
```

- Что делает: Scheduled tasks открывает вид Schedules; Pin a Card показывает список Card-ов Project-а на месте вкладки.
- Почему здесь: Ticket называет `src/renderer/project-panel/` и `SchedulesView.tsx`; вид Schedules сам ставит открытый
  Project первым, поэтому `SchedulesView.tsx` не менялся.
- Без него: расписание Project-а из панели не открыть (история 20).
- Требование: [Что строить](../issues/09-pinned-card-и-плюс.md#что-строить), пункт 3
- Риски и пробелы test-ов: список Card-ов берётся из Results; Card, которой нет в списке результатов, закрепить
  через «+» нельзя — только из деталей.

## 8. Что сознательно не меняли

- `ResultPicture.tsx` (`CardDetail`) не менялся: Pin добавлен в `open-result.tsx` под деталями, Library Ticket-а 06
  получает его через тот же `openResult`.
- `src/main/layout/store.ts` и `src/main/projects/settings.ts` не менялись — закрепление в своём файле.
- Перевод `docs/features/ru/` не правился (ADR-0088): английская страница `docs/features/sessions.md` получила абзац.

## 9. Как проверено

- `node scripts/vitest-electron.mjs test/unit/project-panel-pinned.test.tsx test/contract/pinned-card-ipc.test.ts` —
  11 test-ов, exit 0.
- Test-ы затронутых модулей — 27 файлов, 622 test-а, exit 0. `pnpm lint`, `pnpm typecheck` — exit 0. Gate fast не
  запускался по брифу.
- Mutant-ы (6), все красные: без отказа через Link; вкладка не появляется; обёртка без `data-card-id`; Scheduled tasks
  открывает не Schedules; окно Linked machine может закрепить; вторая Pin не заменяет первую.

## Проверить себя

1. Владелец открыл Project своей Machine с другого Mac через Link с доступом Full и щёлкнул бы Pin. Что запишется?
   - Ответ: ничего — окно Linked machine не шлёт Pin, а handler отказывает любому вызову через Link при любом доступе.
   - Строки: `src/renderer/project-panel/pinned-card.ts:45`, `src/main/ipc/pinned-card.ts:38`
2. Почему мост Card API отвечает Card во вкладке без единой правки моста?
   - Ответ: обёртка рамки несёт `data-card-id`, а мост ищет рамки по этому признаку, где бы они ни стояли.
   - Строки: `src/renderer/project-panel/PinnedCardTab.tsx:86`
3. Card откреплена, а последней была выбрана вкладка Pinned Card. Что покажет панель?
   - Ответ: Work — выбранная вкладка без закреплённой Card заменяется на Work.
   - Строки: `src/renderer/project-panel/ProjectPanel.tsx:124`

## 10. Что нашёл review и что осталось

> VERIFIED
>
> Medium review, two lenses (correctness, spec). No high or med findings.
>
> Noted (low, no fix required):
> - `src/renderer/project-panel/pinned-card.ts:1-3, 16-29` — a pin change is not sent to other windows (a choice named in «Итог»); a window opened earlier shows the old pin until reload, and Unpin there writes `null` over the other window's pin; a failed `pinnedCard.get` is not read again until the Project changes. Both lenses raised it.
> - `src/renderer/project-panel/PinnedCardTab.tsx:86` — the Card API bridge for the tab lives inside the Canvas (`src/renderer/canvas/Canvas.tsx:510`); if the Canvas failed to load or its view hit the error boundary, the pinned Card's `worfy.data.get/set` go unanswered.
> - `src/main/ipc/pinned-card.ts:37-41` — `set` does not check that the Card exists in the Project; the UI only offers existing Cards.
> - `PinnedCardTab.tsx:28`, `PanelPlus.tsx:31` — ADR-0120 says a Linked machine window does not offer Pin; the code shows Pin/Unpin disabled with the reason, which the ticket asks for; ticket 10 should word it so.
>
> Checked:
> - One Card per Project in `<Project data folder>/pinned-card.json` (atomic write via a temporary file and rename, schema-checked; the card id is bounded by `CARD_ID_PATTERN` at the IPC input and when the file is read — no path traversal; `pinnedCard.get` returns only the id).
> - Same iframe and rights as on Canvas: `CARD_SANDBOX`, `frameUrl`, `useCard` moved to `card-frame.ts` unchanged; the bridge answers the frame by `event.source`, so the same Card in the Node and in the tab does not mix answers; no `layout.*` call.
> - `pinnedCard.set` refuses every call over Link, Unpin included (ADR-0005 Amendment: a Linked machine does not write this file); both channels are in the link-access lists.
> - Files outside the trail are justified (new IPC and storage in main, `card-frame.ts` for react-refresh lint, `link-access.test.ts`). Nothing of tickets 06–08.
> - `docs/features/sessions.md:439,506-514,733` match the code; `check-feature-docs.mjs` exit 0, `feature-docs-lag.mjs` exit 0, `story-check` exit 0.
> - Tests by name: project-panel-pinned, pinned-card-ipc, link-access, card-bridge-overlay, node-kind-header, canvas-zoom — 103/103; seven project-panel files — 153/153; `pnpm typecheck` exit 0; eslint on the 15 changed files exit 0.
> - Mutation testing: no Link refusal in `set`, no `data-card-id` in the tab, no return to Work after Unpin — all red.
>
> Not run by the reviewers: the live behaviour in Electron; CI.
>
> Review depth: medium — ticket header
> Review tokens: 201004

Code: `src/renderer/project-panel/pinned-card.ts:1-3` · key lines: 1

```ts
// The Pinned Card of each Project as this window has it (worfy-results ticket 09; ADR-0120, points 6 and 7): read with
// `pinnedCard.get` when the panel of a Project first shows, changed only by Pin and Unpin through `pinnedCard.set`, which
// main writes into the Project's data folder (src/main/ipc/pinned-card.ts). Pin opens the tab Pinned Card. A window of a
```

Code: `src/renderer/project-panel/PinnedCardTab.tsx:86-86` · key lines: 86

```tsx
    <div className="w-pinned-card" data-testid="pinned-card" data-card-id={cardId}>
```

Code: `src/renderer/canvas/Canvas.tsx:510-510` · key lines: 510

```tsx
          {overlays.map(({ id, Component }) => (
```

Code: `src/main/ipc/pinned-card.ts:37-41` · key lines: 37

```ts
    defineHandler(pinnedCardSet, ({ projectId, cardId }, { event }) => {
      if (isRemoteCall(event)) throw new Error(PIN_ON_OWN_MACHINE)
      const dataDir = dataDirOf(projectId)
      writePinnedCard(dataDir, cardId)
      return { projectId, cardId: readPinnedCard(dataDir) }
```

Code: `docs/features/sessions.md:439-439` · key lines: 439

```md
are Work, Context and Session, and Pinned Card while the Project pins a Card, walked with ← and → once a tab has the focus; only the open tab is drawn. It opens on Work; back
```
