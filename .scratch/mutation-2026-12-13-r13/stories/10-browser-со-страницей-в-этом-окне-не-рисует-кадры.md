# Code story — mutation-2026-12-13-r13 10: Browser, чья страница живёт в этом окне, не рисует в теле кадры

Kind: pr · Epic: mutation-2026-12-13-r13 · Ticket: 10 · PR: - · Language: ru

## 1. Что было не так

Browser Node на Canvas показывает в теле одно из четырёх: выбор profile, «Asleep», кадры страницы или OpenBar. Кадры
нужны, только когда страницу рисует другое окно или другая Machine; страница этого окна лежит поверх тела своим
`<webview>`. Mutation testing нашёл выживший mutant S22-M3: условие `!life.here &&` удалено, и Browser со страницей в
этом окне получает в теле canvas кадров вместо OpenBar. Test-ы со страницей в этом окне смотрели на отметки рамки, а не
на тело, и оставались зелёными.

- Требование: [Что происходит](../issues/10-browser-со-страницей-в-этом-окне-не-рисует-кадры.md#что-происходит)

## 2. Условие, которое охраняет test

Code: `src/renderer/canvas/nodes/BrowserNode.tsx:511-512` · key lines: 512

```tsx
  // Live, and drawn by another window or another Machine: its body shows the frames of the page.
  const frames = life?.live === true && !life.here && choice.kind === 'use' && projectId !== undefined && readOnly === null
```

- Что делает: кадры в теле — только для Live страницы, которую рисует не это окно (`!life.here`), при выбранном profile,
  известном Project и не read-only экране. Код не менялся: новый test на нём зелёный.
- Почему здесь: Ticket называет эту строку местом выжившего mutant-а S22-M3; почему страница этого окна лежит поверх
  тела, а не в нём, — комментарий над строкой и Ticket, причина такого устройства not recorded.
- Без него: Browser со страницей в этом окне рисует в теле canvas кадров, его OpenBar (запрос страницы открыть адрес)
  не показывается.
- Требование: [Что происходит](../issues/10-browser-со-страницей-в-этом-окне-не-рисует-кадры.md#что-происходит)
- Риски и пробелы test-ов: адресная строка, которая при этом mutant-е ведёт через `navigateBrowserFrames`, своим test-ом
  не проверена; Ticket его не просит.

## 3. Новый test

Code: `test/unit/browser-node-life.test.tsx:102-111` · key lines: 107, 108, 110

```tsx
  it('no frames of the page in the body while this window runs the page; frames once another window does', async () => {
    const frames = 'The page of this Browser, shown from the window that runs it'
    main.lives = [life({ here: true })]
    drawBrowser()
    await waitFor(() => expect(screen.getByTestId('browser-frame').getAttribute('data-life')).toBe('live'))
    expect(screen.queryByLabelText(frames)).toBeNull()
    expect(screen.getByTestId('browser-frame-body').querySelector('canvas')).toBeNull()
    act(() => main.changed?.({ projectId: PROJECT, lives: [life({ here: false })] }))
    expect(await screen.findByLabelText(frames)).toBeTruthy()
  })
```

- Что делает: рисует Live Browser со страницей в этом окне, ждёт отметку `live` на рамке и требует, чтобы кадров не
  было — ни элемента с их aria-label, ни `<canvas>` в теле. Потом main сообщает, что страницу рисует другое окно
  (`here: false`), и test ждёт кадры.
- Почему здесь: Ticket просит test в блоке «the marks on the frame of a Live Browser» этого файла с его helper-ами
  `drawBrowser` и `life`. Вторая половина (кадры при `here: false`) — сверх Ticket-а: без неё test остался бы зелёным,
  если бы тело не рисовало кадры никогда.
- Без него: mutant S22-M3 выживает.
- Требование: [Готово, когда](../issues/10-browser-со-страницей-в-этом-окне-не-рисует-кадры.md#готово-когда)
- Риски и пробелы test-ов: OpenBar с запросом открыть адрес при `here: true` test не рисует — запроса в нём нет, и
  OpenBar пуст.

## 4. Как проверено

- Без mutant-а: `node scripts/vitest-electron.mjs test/unit/browser-node-life.test.tsx` — exit 0, 3 passed.
- Mutant S22-M3 (`!life.here &&` удалено): та же команда — exit 1, красный только новый test.
- Ещё два mutant-а: `!life.here` → `life.here` и `frames ?` → `false ?` в теле — exit 1 оба.
- `node scripts/vitest-electron.mjs test/unit/browser-node-life.test.tsx test/unit/browser-viewport.test.tsx` — exit 0,
  14 passed; `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.

## Проверить себя

1. Зачем test после проверки «кадров нет» переключает страницу на другое окно?
   Ответ: иначе он зелёный и тогда, когда тело не рисует кадры вообще; переключение доказывает, что пропажа кадров
   вызвана именно `here: true`.
   Строки: `src/renderer/canvas/nodes/BrowserNode.tsx:512`, `test/unit/browser-node-life.test.tsx:109-110`
2. Почему Browser со страницей в этом окне не должен рисовать кадры в теле?
   Ответ: страница этого окна лежит поверх тела своим `<webview>`; кадры нужны, только когда её рисует другое окно или
   Machine.
   Строки: `src/renderer/canvas/nodes/BrowserNode.tsx:511-512`
