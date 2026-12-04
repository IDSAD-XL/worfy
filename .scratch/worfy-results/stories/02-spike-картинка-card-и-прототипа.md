# Code story — worfy-results 02: Spike — картинка Card-а и прототипа, два способа; первая проверка — фокус

Kind: pr · Epic: worfy-results · Ticket: 02 · PR: - · Language: ru

## 1. Что было не так

Картинку страницы в worfy снимает только Browser. `<webview>` пускают только на partition Browser profile-а, схемы
`worfy-card` там нет. Card под слоем Focus mode, которая звала `focus()` каждые 100 мс, уже забирала клавиатуру. Замер
двух способов снимка был только в headless Chromium — не Electron и не схема `worfy-card`. Spike должен сравнить оба
способа в собранном worfy и первым делом проверить фокус.

- Требование: [Что происходит](../issues/02-spike-картинка-card-и-прототипа.md#что-происходит)

## 2. Способ (г): правило spike-а перед правилом окна для `<webview>`

Code: `test/e2e/card-snapshot-spike.spec.ts:222-242` · key lines: 224, 229, 233, 238, 240

```ts
    contents.on('will-attach-webview', (event, prefs, params) => {
      const partition = prefs.partition ?? ''
      if (!partition.startsWith('spike-snap-')) {
        for (const listener of originals) listener(event, prefs, params)
        return
      }
      // The same walls as a Browser's page (attach-policy.ts), on a partition in memory, and no dialogs.
      if ((prefs.preload ?? '') !== '' || (params.preload ?? '') !== '' || prefs.nodeIntegration === true || prefs.contextIsolation !== true || prefs.sandbox !== true) {
        event.preventDefault()
        return
      }
      prefs.disableDialogs = true
      prefs.spellcheck = false
      const ses = session.fromPartition(partition)
      ses.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
      ses.setPermissionCheckHandler(() => false)
      ses.webRequest.onBeforeRequest((details, callback) => {
        const own = details.url.startsWith('worfy-card:') || details.url.startsWith('data:') || details.url.startsWith('about:')
        if (!own) state.blocked.push(details.url)
        callback({ cancel: !own })
      })
```

- Что делает: partition-ы `spike-snap-*` проходят с теми же стенами, что страница Browser-а, без диалогов; всё прочее
  уходит прежним обработчикам окна. Session такого partition-а живёт в памяти, без разрешений, а сеть, кроме
  `worfy-card:`, `data:` и `about:`, отменяется.
- Почему здесь: Ticket, «Что строить», 2: «spike либо меняет правило `will-attach-webview`, либо отказывается от
  способа». Правило поставлено из test-а через `app.evaluate`, а не в `src/main/window.ts`: код spike-а выбрасывается,
  и в `main` его нести незачем.
- Без него: `<webview>` на partition снимка не прикрепился бы вовсе — правило окна пускает только partition-ы Browser-ов.
- Требование: [Что строить](../issues/02-spike-картинка-card-и-прототипа.md#что-строить)
- Риски и пробелы test-ов: правило spike-а копирует проверку `attach-policy.ts` не целиком (нет `webSecurity`,
  `plugins` и прочих выключенных настроек). Это замер, а не продуктовое правило: ADR-0121 называет, что войдёт в
  ADR-0078.

## 3. Способ (г): страница получает ответы API вместе с собой

Code: `test/e2e/card-snapshot-spike.ts:245-254` · key lines: 246, 248, 249, 250

```ts
export function snapshotRuntimeScript(dataJson: string): string {
  const safe = dataJson.replace(/</g, '\\u003c')
  return (
    `(() => { const data = ${safe}; const workflow = { epics: [], snapshot: true };` +
    ` const api = { data: Object.freeze({ get: () => Promise.resolve(data), set: () => Promise.resolve(undefined) }),` +
    ` ask: () => Promise.resolve({ sent: false, canceled: true }),` +
    ` workflow: Object.freeze({ get: () => Promise.resolve(workflow), subscribe: (listener) => { Promise.resolve().then(() => listener(workflow)); return () => undefined } }) };` +
    ` Object.defineProperty(window, 'worfy', { value: Object.freeze(api), enumerable: true, configurable: false, writable: false }) })();`
  )
}
```

- Что делает: строит `window.worfy` для страницы (г): `data.get` — данные Card-а, вложенные main-ом, `data.set` —
  успех без записи, `ask` — «отменено», `workflow.get` — снимок. `<` в данных экранируется, чтобы данные не закрыли тег
  `<script>`.
- Почему здесь: spec, таблица двух способов: у (г) «данные вкладывает протокол, моста нет»; права — spec, «Картинка
  Card-а и прототипа».
- Без него: у гостя `<webview>` `window.parent` — он сам, и обычный runtime Card-а ждал бы ответа, которого никто не
  пошлёт.
- Требование: [Что строить](../issues/02-spike-картинка-card-и-прототипа.md#что-строить)
- Риски и пробелы test-ов: снимок workflow в spike-е пустой; настоящий снимок `workflowSnapshot` не вкладывался.

## 4. Способ (а): host снимка со своим CSP рядом с Card-ами Canvas

Code: `test/e2e/card-snapshot-spike.spec.ts:200-209` · key lines: 204, 206, 207

```ts
    protocol.unhandle('worfy-card')
    protocol.handle('worfy-card', (request) => {
      const url = new URL(request.url)
      const [id = '', second = '', third] = url.hostname.split('.')
      if (second === opts.prototypeLabel && third === undefined) return serve(path.join(opts.prototypesDir, id), url.pathname, '', snapshotHeaders)
      if (second !== opts.label) return new Response('', { status: 404 })
      if (third === opts.snapLabel) return serve(path.join(opts.cardsDir, id), url.pathname, runtimeTag, snapshotHeaders)
      if (third === undefined) return serve(path.join(opts.cardsDir, id), url.pathname, runtimeTag, canvasHeaders)
      return new Response('', { status: 404 })
    })
```

- Что делает: заменяет обработчик `worfy-card://` окна. Host из трёх частей с меткой снимка — страница Card-а на своём
  origin с CSP снимка; host из двух частей — Card на Canvas с теми же runtime и заголовками, что взяты из ответа
  прежнего обработчика; `<id>.prototype` — прототип без runtime.
- Почему здесь: spec, таблица двух способов: у (а) «нужен свой host страницы» и «свой CSP на этом host-е». Прежний
  обработчик такого host-а не знает, а менять `src/main/cards/protocol.ts` ради выбрасываемого кода не нужно.
- Без него: iframe плитки грузил бы Card на её же origin Canvas — с общим хранилищем и сетью по https.
- Требование: [Что строить](../issues/02-spike-картинка-card-и-прототипа.md#что-строить)
- Риски и пробелы test-ов: Card-ы на Canvas после замены обслуживает копия логики spike-а (только `.html`, `.js`,
  `.css`), а не настоящий обработчик; fixtures других файлов не держат.

## 5. Первая проверка — фокус

Code: `test/e2e/card-snapshot-spike.spec.ts:525-551` · key lines: 526, 529, 531, 540, 544, 551

```ts
  for (const clicked of [false, true]) {
    if (clicked) {
      await viewButton(window, 'canvas').click()
      await expect(window.locator('.w-shell__view[data-view="canvas"]')).toBeVisible()
      await window.frameLocator(`.react-flow__node[data-id="${grabber.id}"] iframe`).locator('#grab').click()
    }
    for (const way of ['none', 'webview', 'iframe'] as const) {
      const field = await openSession(window)
      await field.fill('')
      const opened = way === 'none' ? null : await openPage(window, way, { kind: 'card', id: grabber.id })
      if (opened !== null) {
        // The page runs: its focus() calls have started before the first key.
        await expect.poll(async () => (await readProbe(app, opened))?.ready ?? false, { timeout: ms(10_000), message: `the ${way} page is ready` }).toBe(true)
      }
      await field.click()
      await window.keyboard.type(TYPED, { delay: 40 })
      const received = await field.inputValue()
      const probe = opened === null ? null : await readProbe(app, opened)
      const canvasKeys = (await canvasFrame(window, grabber.id)?.evaluate("document.getElementById('grab').value")) as string | undefined
      results.push({ clicked, way, lost: lostCharacters(TYPED, received), received, pageKeys: probe?.keys ?? null, pageFocusTaken: probe?.focusTaken ?? null, canvasKeys: canvasKeys ?? null })
      if (opened !== null) await closePage(app, opened)
      await field.fill('')
    }
  }
  report('focus', { scaleFactor: (await counters(app)).scaleFactor, results })
  // Without any snapshot page the field must get every key: anything else is worfy's own bug.
  for (const result of results as { way: string; lost: number }[]) if (result.way === 'none') expect(result.lost, 'the field without a snapshot page').toBe(0)
```

- Что делает: в поле «Message Orchestrator» набирается 54 знака по 40 мс, пока страница Card-а, которая зовёт `focus()`
  каждые 100 мс, живёт в плитке: без страницы, способом (г), способом (а); сначала без щелчка в Card на Canvas, потом
  после щелчка. Пишет, сколько знаков не дошло, сколько ушло в страницу и в Card на Canvas.
- Почему здесь: Ticket, «Что строить», 1: «Первая проверка — фокус» и «Готово, когда», пункт 1. Падает только строка
  без страницы снимка: потеря знаков там — ошибка самого worfy, а не результат spike-а.
- Без него: код картинок Card-ов (Ticket 07) писался бы без ответа на главный риск spec-а («Страница забирает фокус из
  поля ввода»).
- Требование: [Готово, когда](../issues/02-spike-картинка-card-и-прототипа.md#готово-когда)
- Риски и пробелы test-ов: Playwright шлёт клавиши через CDP, а не через клавиатуру системы; quiet mode не даёт окну
  настоящий фокус системы. Набор руками — ручной пункт Ticket-а на ПК.

## 6. Что сознательно не меняли

`src/` не правился: правило `<webview>`, обработчик протокола и мост плитки ставит spec. Поправки ADR-0012 и ADR-0078
записаны текстом в ADR-0121 и внесутся в их файлы после выбора владельца. `scripts/e2e-specs.table.json` — путь проверки,
guard отказал в правке: строку нового spec-а в правило Browser-а добавляет Orchestrator.

- Требование: [Где в коде](../issues/02-spike-картинка-card-и-прототипа.md#где-в-коде)

## 7. Как проверено

`node scripts/vitest-electron.mjs test/unit/e2e-card-snapshot-spike.test.ts` — exit 0; `pnpm typecheck` — exit 0;
`pnpm lint` — exit 0. Семь мутантов `test/e2e/card-snapshot-spike.ts`, каждый красный в этом test-е. Contract test-ы
e2e и документов — exit 1 из-за одного: `ci-scope-e2e.test.ts` ждёт spec в правиле Browser-а таблицы e2e. Сам e2e spec
локально не запускался — его гоняет CI этого PR.

- Требование: [Готово, когда](../issues/02-spike-картинка-card-и-прототипа.md#готово-когда)

## Проверить себя

1. Почему строка без страницы снимка роняет test, а строки (г) и (а) — нет?
   - Ответ: без страницы потеря знаков — ошибка worfy; со страницей это результат spike-а, он идёт в ADR
   - Строки: `test/e2e/card-snapshot-spike.spec.ts:549-551`
2. Почему странице (г) не нужен мост к окну?
   - Ответ: ответы API вкладываются в страницу вместе с данными Card-а, а у гостя `<webview>` родитель — он сам
   - Строки: `test/e2e/card-snapshot-spike.ts:245-254`
3. Почему способ (а) получает свой host, а не origin Card на Canvas?
   - Ответ: иначе хранилище страницы снимка было бы общим с Card на Canvas, а CSP — тот, что пускает сеть по https
   - Строки: `test/e2e/card-snapshot-spike.spec.ts:206-207`
