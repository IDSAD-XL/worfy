# Code story — worfy-results 02: Spike — картинка Card-а и прототипа, два способа; первая проверка — фокус

Kind: pr · Epic: worfy-results · Ticket: 02 · PR: - · Language: ru

## 1. Что было не так

Картинку страницы в worfy снимает только Browser. `<webview>` пускают только на partition Browser profile-а, схемы
`worfy-card` там нет. Card под слоем Focus mode, которая звала `focus()` каждые 100 мс, уже забирала клавиатуру. Замер
двух способов снимка был только в headless Chromium — не Electron и не схема `worfy-card`. Spike должен сравнить оба
способа в собранном worfy и первым делом проверить фокус.

- Требование: [Что происходит](../issues/02-spike-картинка-card-и-прототипа.md#что-происходит)

## 2. Способ (г): правило spike-а перед правилом окна для `<webview>`

Code: `test/e2e/card-snapshot-spike.spec.ts:253-273` · key lines: 255, 260, 264, 269, 271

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

Code: `test/e2e/card-snapshot-spike.ts:264-273` · key lines: 265, 267, 268, 269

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

Code: `test/e2e/card-snapshot-spike.spec.ts:231-240` · key lines: 235, 237, 238

```ts
    protocol.unhandle('worfy-card')
    protocol.handle('worfy-card', (request) => {
      const url = new URL(request.url)
      const [id = '', second = '', third] = url.hostname.split('.')
      if (second === opts.prototypeLabel && third === undefined) return serve(path.join(opts.prototypesDir, id), url.pathname, '', prototypeHeaders)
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

Code: `test/e2e/card-snapshot-spike.spec.ts:569-601` · key lines: 573, 578, 585, 591, 595, 597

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
        // The page runs: its focus() calls have started before the first key. A page that never says
        // ready is typed against all the same, and the row says so.
        let ready: boolean | null = null
        if (opened !== null) {
          const until = Date.now() + ms(10_000)
          ready = false
          while (!ready && Date.now() < until) {
            ready = (await readProbe(app, opened))?.ready === true
            if (!ready) await new Promise((done) => setTimeout(done, 100))
          }
        }
        await field.click()
        await window.keyboard.type(TYPED, { delay: 40 })
        const received = await field.inputValue()
        const probe = opened === null ? null : await readProbe(app, opened)
        const canvasKeys = (await canvasFrame(window, grabber.id)?.evaluate("document.getElementById('grab').value")) as string | undefined
        const row = { clicked, way, ready, lost: lostCharacters(TYPED, received), received, pageKeys: probe?.keys ?? null, pageFocusTaken: probe?.focusTaken ?? null, canvasKeys: canvasKeys ?? null }
        results.push(row)
        console.log(`[card-snapshot-spike] ${JSON.stringify({ name: 'focus-row', platform: process.platform, value: row })}`)
        if (opened !== null) await closePage(app, opened)
        await field.fill('')
      }
    }
```

- Что делает: в поле «Message Orchestrator» набирается 54 знака по 40 мс, пока страница Card-а, которая зовёт `focus()`
  каждые 100 мс, живёт в плитке: без страницы, способом (г), способом (а); сначала без щелчка в Card на Canvas, потом
  после щелчка. Каждая строка печатается сразу (`focus-row`): сколько знаков не дошло, сколько ушло в страницу и в Card
  на Canvas, сказала ли страница «готова».
- Почему здесь: Ticket, «Что строить», 1: «Первая проверка — фокус» и «Готово, когда», пункт 1. Страница, не сказавшая
  «готова» за 10 с, проверяется всё равно: в первом круге `expect.poll` на готовности (а) уронил test до печати, и цифр
  не осталось ни по одному положению.
- Без него: код картинок Card-ов (Ticket 07) писался бы без ответа на главный риск spec-а («Страница забирает фокус из
  поля ввода»).
- Требование: [Готово, когда](../issues/02-spike-картинка-card-и-прототипа.md#готово-когда)
- Риски и пробелы test-ов: Playwright шлёт клавиши через CDP, а не через клавиатуру системы; quiet mode не даёт окну
  настоящий фокус системы. Набор руками — ручной пункт Ticket-а на ПК.

## 6. Шаг, который бросил ошибку, — строка, а не красный test

Code: `test/e2e/card-snapshot-spike.spec.ts:120-127` · key lines: 121, 124, 125

```ts
async function measure(name: string, body: () => Promise<void>): Promise<void> {
  try {
    await body()
  } catch (error) {
    troubled = true
    report(`${name}-error`, { message: String(error instanceof Error ? (error.stack ?? error.message) : error).slice(0, 2000), dialogsSeen })
  }
}
```

- Что делает: тело каждого test-а spike-а идёт через `measure`. Ошибка шага печатается строкой `<test>-error` с текстом
  и числом диалогов, которые видел CDP; test кончается зелёным, а `troubled` велит `afterEach` закрыть приложение как
  то, чьё окно не отвечает.
- Почему здесь: в первом круге три test-а spike-а уронили `macos-e2e` и `windows-e2e` не по критериям, а на ошибках
  измерения и на зависшем окне (а). Brief второго круга: spec остаётся в PR, только если не роняет CI.
- Без него: зависшее окно (а) держало test до предела 180 с и красило CI, а напечатанное до этого пропадало.
- Требование: [Готово, когда](../issues/02-spike-картинка-card-и-прототипа.md#готово-когда)
- Риски и пробелы test-ов: сломанный spike теперь зелёный в CI; его видно только по строкам `-error` в log-е. Поэтому
  ADR-0121 и «Итог» Ticket-а пишутся по строкам, а не по цвету job-а.

## 7. Зависшая Card, которая остановила окно

Code: `test/e2e/card-snapshot-spike.spec.ts:679-683` · key lines: 679, 680, 681

```ts
      if (during === null) {
        troubled = true
        report(`${way}-hang`, { windowBlocked: true, windowFramesWhileHung: 'the window did not answer within 5 s', probeWhileHung, totalMs: Date.now() - hung.startedAt })
        return
      }
```

- Что делает: если окно не дало ни одного кадра за 5 с, пока Card висит, это и есть результат: строка `<способ>-hang`
  с `windowBlocked: true`. Страница не убирается — это был бы ещё один вызов в то же окно.
- Почему здесь: Ticket, «Что строить», 3: «зависшая Card убирается за 6 с и не задерживает кадры окна». В первом круге
  iframe (а) с бесконечным циклом остановил окно на macOS и Windows: вызов, который убирает страницу, не вернулся за
  3 минуты.
- Без него: test (а) снова ждал бы окно до своего предела, и память с временем (а) не напечатались бы.
- Требование: [Что строить](../issues/02-spike-картинка-card-и-прототипа.md#что-строить)
- Риски и пробелы test-ов: 5 с — порог spike-а, а не продукта; окно, которое отвечает раз в 6 с, сюда не попадёт, его
  покажут паузы кадров в той же строке.

## 8. Что сознательно не меняли

`src/` не правился: правило `<webview>`, обработчик протокола и мост плитки ставит spec. Поправки ADR-0012 и ADR-0078
записаны текстом в ADR-0121 и внесутся в их файлы после выбора владельца. `scripts/e2e-specs.table.json` — путь проверки,
guard отказал в правке: строку нового spec-а в правило Browser-а добавляет владелец.

- Требование: [Где в коде](../issues/02-spike-картинка-card-и-прототипа.md#где-в-коде)

## 9. Как проверено

`node scripts/vitest-electron.mjs test/unit/e2e-card-snapshot-spike.test.ts` — exit 0; `pnpm typecheck` — exit 0;
`pnpm lint` — exit 0. Девять мутантов `test/e2e/card-snapshot-spike.ts`, каждый красный в этом test-е. Contract test-ы
e2e и документов — exit 1 из-за одного: `ci-scope-e2e.test.ts` ждёт spec в правиле Browser-а таблицы e2e. Сам e2e spec
локально не запускался — его гоняет CI этого PR; цифры двух CI run (head `577c703ac` и `9e2bf7767`) — в ADR-0121: способ (г) прошёл первую проверку (0 потерянных знаков из 54), способ (а) — нет (53–54).

- Требование: [Готово, когда](../issues/02-spike-картинка-card-и-прототипа.md#готово-когда)

## Проверить себя

1. Почему test spike-а остаётся зелёным, когда шаг бросил ошибку или окно зависло?
   - Ответ: `measure` ловит ошибку и печатает её строкой `<test>-error`; провал критерия или шага — результат spike-а
   - Строки: `test/e2e/card-snapshot-spike.spec.ts:120-127`
2. Почему странице (г) не нужен мост к окну?
   - Ответ: ответы API вкладываются в страницу вместе с данными Card-а, а у гостя `<webview>` родитель — он сам
   - Строки: `test/e2e/card-snapshot-spike.ts:264-273`
3. Почему способ (а) получает свой host, а не origin Card на Canvas?
   - Ответ: иначе хранилище страницы снимка было бы общим с Card на Canvas, а CSP — тот, что пускает сеть по https
   - Строки: `test/e2e/card-snapshot-spike.spec.ts:237-238`
