# Code story — worfy-insights 11: Toast «Fixed» после Update

Kind: pr · Epic: worfy-insights · Ticket: 11 · PR: - · Language: ru

## 1. Что было не так

Сервер (Ticket 07) уже отвечал, какие ошибки исправлены, с какой сборки и какими словами сказать об этом, а worfy только складывал ответ в `answers.json`. Человек, у
которого ошибка была, об исправлении не узнавал.

- Требование: [Что получает человек](../issues/11-toast-fixed.md#что-получает-человек)

## 2. О каких исправлениях сказать

Code: `src/main/insights/fixed/pick.ts:40-59` · key lines: 47, 49, 57

```ts
export function pickFixed({ groups, cases, build, open }: PickInput): FixedBatch | null {
  if (build === null) return null
  const own = new Map(cases.map((each) => [each.fingerprint, each]))
  const found = groups.flatMap(({ fingerprint, state, fixedIn, tellUsers }) => {
    const had = own.get(fingerprint)
    const text = sentence(tellUsers)
    if (state !== 'fixed' || fixedIn === undefined || text === null || had === undefined) return []
    if (build < fixedIn || had.shown === fixedIn) return []
    // It came again in the build of the fix or a later one: it is not fixed. Of a build without a number nobody knows.
    if (had.lastBuild === null || had.lastBuild >= fixedIn || (open.get(fingerprint) ?? 0) >= fixedIn) return []
    return [{ fingerprint, fixedIn, count: had.count, line: `Fixed: ${text} You hit this ${had.count === 1 ? 'once' : `${had.count} times`}.` }]
  })
  if (found.length === 0) return null
  found.sort((a, b) => b.count - a.count || a.fingerprint.localeCompare(b.fingerprint))
  return {
    id: found.map(({ fingerprint, fixedIn }) => `${fingerprint}:${fixedIn}`).join(' '),
    lines: found.slice(0, LINES_MAX).map(({ line }) => line),
    groups: found.map(({ fingerprint, fixedIn }) => ({ fingerprint, fixedIn })),
  }
}
```

- Что делает: из ответа сервера оставляет исправления, которые уже есть в этой сборке, ошибка которых была на этом компьютере и не повторилась в сборке с исправлением; пишет до трёх строк, частые первыми.
- Почему здесь: файл и условия названы в Ticket-е: чистая функция, без чтения файлов.
- Без него: человек прочитал бы «Fixed» об ошибке, которой у него не было, или о той, что вернулась.
- Требование: [2. Что показать](../issues/11-toast-fixed.md#2-что-показать)
- Риски и пробелы test-ов: `groups` называет и исправления без строки: их тоже надо отметить показанными. Сегодняшний счёт (`open`) отстаёт на минуту.

## 3. Сколько раз это было у человека

Code: `src/main/insights/fixed/store.ts:49-66` · key lines: 51, 58, 64

```ts
export function countCases(folder: string, { id, day, groups }: { id: string; day: string; groups: readonly Pick<ErrorGroup, 'fingerprint' | 'count' | 'firstBuild' | 'lastBuild'>[] }, now: number): void {
  const { days, errors } = read(folder)
  if (groups.length === 0 || days.includes(id)) return
  const cases = new Map(errors.map((each) => [each.fingerprint, each]))
  for (const { fingerprint, count, firstBuild, lastBuild } of groups) {
    const before = cases.get(fingerprint)
    cases.set(fingerprint, {
      fingerprint,
      count: (before?.count ?? 0) + count,
      lastBuild: highest([before?.lastBuild ?? null, firstBuild, lastBuild]),
      lastDay: before !== undefined && before.lastDay > day ? before.lastDay : day,
      shown: before?.shown ?? null,
    })
  }
  const oldest = dayOf(now - KEEP_DAYS * DAY_MS)
  const kept = [...cases.values()].filter(({ lastDay }) => lastDay >= oldest).sort((a, b) => b.lastDay.localeCompare(a.lastDay) || b.count - a.count)
  writePrivate(folder, FIXED_FILE, fixedSchema, { v: 1, days: [...days, id].slice(-OUTBOX_FILES), errors: kept.slice(0, CASES_MAX) })
}
```

- Что делает: прибавляет ошибки закрытого дня; день с тем же id второй раз не считает; помнит самую новую сборку, где ошибка была; удаляет старше 90 дней и сверх 500.
- Почему здесь: файл назван в Ticket-е; считать при закрытии дня, а не при отправке, — его же требование.
- Без него: закрытие дня, прерванное после записи счёта, удвоило бы «You hit this N times» при следующем старте.
- Требование: [1. Счёт своих случаев](../issues/11-toast-fixed.md#1-счёт-своих-случаев)
- Риски и пробелы test-ов: в `days` 30 последних id: столько же файлов держит `outbox/`.

## 4. Одно окно из нескольких

Code: `src/main/ipc/insights.ts:53-61` · key lines: 55

```ts
    defineHandler(insightsFixed, (_, { event }) => {
      const client = clientOf(event)
      if (client === undefined || (fixes !== null && fixes.client !== client && !fixes.client.isDestroyed())) return null
      const batch = insights()?.fixed() ?? null
      fixes = batch === null ? null : { client, batch }
      if (batch === null) return null
      follow(client)
      return { id: batch.id, lines: batch.lines }
    }),
```

- Что делает: отдаёт строки первому окну, которое спросило; остальным отвечает null, пока то окно живо.
- Почему здесь: между окнами судит main: Ticket требует, чтобы два окна не показали toast дважды.
- Без него: при старте с двумя окнами оба спросили бы раньше, чем первое подтвердит показ, и toast стоял бы в каждом.
- Требование: [3. Когда](../issues/11-toast-fixed.md#3-когда)
- Риски и пробелы test-ов: окно закрыли или перезагрузили — строки свободны, но другое открытое окно узнает об этом только с ответом сервера или при следующем старте.

## 5. Под сообщением об Update

Code: `src/renderer/update/toasts.ts:310-323` · key lines: 314

```ts
  function draw(): void {
    // The available toast waits for the setting: R11 decides it.
    if (snapshot === undefined || autoUpdate === undefined) return
    if (snapshot.enabled) tellRestart(snapshot)
    restartTold.setState({ last: snapshot.lastRestart })
    if (!snapshot.enabled) return
    tellHarnessAfterUpdate(snapshot)
    const built = drawReady(snapshot)
    drawAvailable(snapshot, built)
    drawFailed(snapshot)
    drawHarness(snapshot)
    drawWaveBoundary(snapshot)
    drawRestartRefused(snapshot)
  }
```

- Что делает: сообщает, что итог последнего перезапуска уже показан или показывать нечего; только после этого приходит «Fixed».
- Почему здесь: `src/renderer/update/toasts.ts` назван в Ticket-е: новый toast стоит вторым, под сообщением об Update.
- Без него: «Fixed» мог бы встать раньше сообщения об Update или рядом с откатом.
- Требование: [3. Когда](../issues/11-toast-fixed.md#3-когда)
- Риски и пробелы test-ов: main хранит итог до следующего Update, поэтому после отката строки ждут и при обычных стартах.

## 6. Не вытеснить его с экрана

Code: `src/renderer/update/fixed-toast.ts:60-68` · key lines: 64, 67

```ts
  const draw = (): void => {
    if (offer === null) return
    const shown = shownToasts(toasts.getState())
    // One more would push the toast of the Update off the screen: that one goes by itself in a moment.
    if (shown.length >= MAX_SHOWN && shown.some(({ id }) => id === RESTART_RESULT_KEY)) return
    drawn = true
    const { lines } = offer
    showToast({ kind: 'action', key: FIXED_KEY, testId: FIXED_KEY, text: lines.join(' '), lines, actions: [{ label: 'Got it', run: () => undefined }] })
  }
```

- Что делает: ставит toast с кнопкой «Got it»; если на экране уже три и среди них «worfy updated to …», ждёт.
- Почему здесь: Ticket называет файл и требует, чтобы toast не закрывал сообщение об Update.
- Без него: новый toast вытеснил бы с полного экрана тот, что исчезает сам, — как раз сообщение об Update.
- Требование: [4. Вид](../issues/11-toast-fixed.md#4-вид)
- Риски и пробелы test-ов: ждёт до четырёх секунд: столько стоит toast вида `success`.

## 7. Что считается показом

Code: `src/renderer/update/fixed-toast.ts:100-113` · key lines: 105, 111

```ts
  toasts.subscribe((state) => {
    if (offer === null) return
    if (!drawn) draw()
    else if (!isToastShown(FIXED_KEY)) {
      const { id } = offer
      closed.add(id)
      const done = tell(id)
      forget()
      void done.then(ask)
    } else if (unwatch === undefined && shownToasts(state).some((toast) => toast.id === FIXED_KEY)) {
      const { id } = offer
      unwatch = watchSeen(() => void tell(id))
    }
  })
```

- Что делает: говорит main «показано», когда человек закрыл toast или тот простоял три секунды в окне на переднем плане; потом спрашивает, нет ли следующих строк.
- Почему здесь: отметка по подтверждению окна — требование Ticket-а; три секунды — тот же срок, что у notice-а из Ticket-а 05.
- Без него: окно, закрытое сразу после старта, навсегда потеряло бы строку, которую никто не прочёл.
- Требование: [3. Когда](../issues/11-toast-fixed.md#3-когда)
- Риски и пробелы test-ов: диск отказал в записи — в этом окне строки не вернутся, а при следующем старте придут ещё раз.

## 8. Что сознательно не меняли

- `insights-server/`: форма ответа прежняя, test-ы идут против настоящего Worker-а.
- `INSIGHTS_URL` пустая: у друзей нет ни счёта, ни ответа, ни toast-а.
- What's new, системные уведомления, ссылка на issue и список прошлых исправлений: Ticket их исключает.

## 9. Как проверено

- `node scripts/vitest-electron.mjs test/unit/insights-fixed.test.ts` exit 0: выбор, слова и счёт.
- `node scripts/vitest-electron.mjs test/contract/insights-fixed.test.tsx` exit 0: несколько окон над настоящим счётом, handler-ами и Worker-ом; с `--repeats 9` тоже exit 0.
- `node scripts/vitest-electron.mjs test/unit/insights-start.test.ts` exit 0: номер сборки и событие для окон.
- 40 mutant-ов, все красные; список — в «Итог» Ticket-а.

## Проверить себя

1. Человек откатился с новой сборки на старую, а ошибка успела повториться в новой. Почему toast-а потом не будет?
   - Ответ: счёт помнит самую новую сборку со случаем, а не последнюю по времени; она не меньше `fixedIn`, значит, исправление не помогло.
   - Строки: `src/main/insights/fixed/store.ts:49-66`
2. Подошли пять исправлений, а строк три. Что будет с двумя другими?
   - Ответ: их называет `groups`, поэтому вместе с показанными они отмечаются и больше не появляются.
   - Строки: `src/main/insights/fixed/pick.ts:40-59`
3. Окно закрыли через секунду после старта. Потерян ли toast?
   - Ответ: нет: main не услышал подтверждения, `shown` пуст, и строки придут при следующем старте.
   - Строки: `src/renderer/update/fixed-toast.ts:100-113`
