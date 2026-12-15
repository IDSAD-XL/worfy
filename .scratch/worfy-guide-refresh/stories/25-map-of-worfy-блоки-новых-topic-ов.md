# Code story — worfy-guide-refresh 25: Map of worfy: блоки двенадцати новых Topic-ов до самих Topic-ов

Kind: pr · Epic: worfy-guide-refresh · Ticket: 25 · PR: - · Language: ru

## 1. Что было не так

`test/unit/guide-map.test.tsx` требует блок на Map у каждого Topic-а реестра. PR нового Topic-а (Ticket-и 11–22) без
блока на Map был бы красным. Поэтому блоки всех двенадцати новых Topic-ов ставятся заранее, до самих Topic-ов.

- Требование: [Что происходит](../issues/25-map-of-worfy-блоки-новых-topic-ов.md#что-происходит)

## 2. Положение блока говорит, где он

Code: `src/renderer/guide/topics/map-of-worfy/spec.ts:46-65` · key lines: 48, 53, 54, 55, 58

```ts
    { id: 'browser', x: 512, y: 496, group: 'tools', topic: 'browser', page: page('browser') },
    // A Product Session is a Session Node on the Canvas (product-session.md:22-23).
    { id: 'productSession', x: 336, y: 600, group: 'agents', topic: 'product-session', page: page('product-session') },
    { id: 'terminal', x: 576, y: 600, group: 'tools', topic: 'terminal', page: page('terminal') },
    // This Machine, not Nodes: Autopilot and the Limits it waits for, then what else works beside it.
    { id: 'autopilot', x: 800, y: 171, group: 'workflow', topic: 'autopilot', page: page('autopilot') },
    { id: 'limits', x: 800, y: 300, group: 'machine', topic: 'sessions', page: page('transcripts-and-usage') },
    { id: 'runHistory', x: 800, y: 410, group: 'workflow', topic: 'run-history', page: page('flight-recorder') },
    { id: 'schedule', x: 800, y: 520, group: 'agents', topic: 'schedules', page: page('schedules') },
    { id: 'assistant', x: 800, y: 630, group: 'agents', topic: 'assistant', page: page('assistant') },
    // Around the Canvas: the app itself in the column of the Machine; what a Session runs on and is given;
    // what stands around a finished change.
    { id: 'gettingStarted', x: 16, y: 720, group: 'machine', topic: 'getting-started', page: page('onboarding') },
    { id: 'vendor', x: 216, y: 720, group: 'agents', topic: 'vendors', page: page('vendors') },
    { id: 'integration', x: 416, y: 720, group: 'tools', topic: 'integrations', page: page('integrations') },
    { id: 'masking', x: 616, y: 720, group: 'agents', topic: 'masking', page: page('masking') },
    { id: 'update', x: 16, y: 830, group: 'machine', topic: 'updates', page: page('updates') },
    { id: 'pullRequests', x: 216, y: 830, group: 'workflow', topic: 'pull-requests', page: page('pr-inbox') },
    { id: 'codeStory', x: 416, y: 830, group: 'workflow', topic: 'code-stories', page: page('code-stories') },
    { id: 'evidence', x: 616, y: 830, group: 'workflow', topic: 'evidence-and-acceptance', page: page('evidence') },
```

- Что делает: Product Session стоит внутри рамки Canvas, потому что это Session Node. Run history, Schedule и Assistant
  стоят в колонке NOT NODES под Autopilot. Остальные восемь блоков стоят в полосе AROUND THE CANVAS под рамкой. У каждого
  блока есть `topic` (id Ticket-ов 11–22) и `page` (его Full page) из таблицы Ticket-а.
- Почему здесь: Ticket называет `spec.ts` и таблицу блоков, а spec Epic-а — правило «положение означает
  принадлежность». Высота `viewBox` выросла до 900, ширина осталась 976: схема в колонке Guide шириной не больше 680 px,
  и при большей ширине текст стал бы мельче.
- Без него: test «every Topic of the registry has a block» покраснел бы на первом же PR нового Topic-а.
- Требование: [Что делаем, п. 1](../issues/25-map-of-worfy-блоки-новых-topic-ов.md#что-делаем)
- Риски и пробелы test-ов: связей у новых блоков нет. Как схема читается на экране, test не проверяет: это пункт
  «вручную» со снимками.

## 3. Пока Topic-а нет, блок открывает Full page

Code: `test/unit/guide-map.test.tsx:364-376` · key lines: 366, 369, 373

```tsx
  it('leads a block of a new Topic to its Full page while that Topic is not in the registry', async () => {
    // worfy-guide-refresh 11–22 register these Topics after this Ticket; until each does, its block opens the page.
    for (const [, topic] of REFRESH_BLOCKS) registry.hidden.add(topic)
    render(<Scene labels={en.scene.labels} strings={GUIDE_STRINGS.en} />)
    for (const [id, , page] of REFRESH_BLOCKS) {
      expect(blockOf(id).dataset.target, id).toBe('page')
      expect(blockOf(id).dataset.to, id).toBe(page)
    }
    fireEvent.click(blockOf('schedule'))
    await act(() => Promise.resolve())
    expect(opened).toEqual([`${GUIDE_REPO_URL}/blob/e61cb1fe/docs/features/schedules.md`])
    expect(useGuide.getState().topic).toBe(ID)
  })
```

- Что делает: прячет двенадцать Topic-ов из реестра и проверяет, что каждый их блок ведёт на свою страницу, а клик
  открывает её на GitHub. Код не менялся: это уже делает `blockTarget` в `src/renderer/guide/scene/model.ts`.
- Почему здесь: бриф требует test на fallback к Full page, пока Topic не в реестре. Реестр не прячется по-настоящему, а
  через mock `shownTopics`, поэтому test останется верным и после Ticket-ов 11–22.
- Без него: блок без `page` вёл бы на Topic, которого нет, и клик не делал бы ничего.
- Требование: [Готово, когда, п. 1](../issues/25-map-of-worfy-блоки-новых-topic-ов.md#готово-когда)
- Риски и пробелы test-ов: e2e `test/e2e/guide.spec.ts` проверяет клик по каждому блоку в собранном приложении, его
  ждёт CI на macOS. Локально он не запускался.

## 4. Что сознательно не меняли

Реестр `src/shared/guide/registry.ts` не тронут: строки Topic-ов добавят Ticket-и 11–22. `topic.json` называет только
`concepts.md` и `epic-frames.md`. Страницы новых Topic-ов в источники Map не вошли, иначе проверка Ticket-а 23 «у каждой
страницы есть Topic» засчитала бы им Map.

## 5. Как проверено

`node scripts/vitest-electron.mjs` с каждым guide test-файлом, `test/unit/map-of-worfy-svg.test.tsx` и
`test/unit/affected-tests.test.ts` — exit 0. `pnpm typecheck` — exit 0, `pnpm lint` — exit 0, `node scripts/guide-lag.mjs` —
exit 0 без строки `map-of-worfy`. Два mutant-а красные: Product Session вне рамки Canvas и Schedule без `page`.

## Проверить себя

1. Почему блок Schedule открывает страницу на GitHub, а не Topic `schedules`?
   - Ответ: Topic-а ещё нет в реестре, а у блока есть `page`, поэтому `blockTarget` выбирает страницу.
   - Строки: `src/renderer/guide/topics/map-of-worfy/spec.ts:54`
2. Почему Product Session стоит внутри рамки Canvas, а Assistant — вне её?
   - Ответ: Product Session — это Session Node на Canvas, а у Assistant Node нет.
   - Строки: `src/renderer/guide/topics/map-of-worfy/spec.ts:47-48`, `src/renderer/guide/topics/map-of-worfy/spec.ts:55`
