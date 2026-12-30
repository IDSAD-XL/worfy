# Code story — worfy-insights 12: Вид с аналитикой недели в самой worfy

Kind: pr · Epic: worfy-insights · Ticket: 12 · PR: - · Language: ru

## 1. Что было не так

Сервер (Ticket 08) уже считал неделю — ошибки, чем пользуются, слитый код, обещания — и отдавал её по ключу владельца, но прочесть её можно было только запросом
руками. worfy этого не показывала. А показать надо одному человеку: друзья о виде узнать не должны.

- Требование: [Что получает человек](../issues/12-вид-аналитики-в-worfy.md#что-получает-человек)

## 2. Ключ на диске этого компьютера

Code: `src/main/insights/week/weeks.ts:58-75` · key lines: 61, 70, 73

```ts
  /** Keeps `text` as the key; throws when it is none, or the disk refuses it. */
  setKey(text: string): void {
    const key = text.trim()
    if (!KEY_FORM.test(key)) throw new Error(NO_KEY)
    this.secrets.set(KEY, key)
    this.keys += 1
  }

  /** Deletes the key and every number; throws when something is still there. */
  removeKey(): void {
    this.keys += 1
    try {
      removeTree(this.options.folder)
    } finally {
      // It read the file once: from now on it says what is there.
      this.secrets = this.store()
    }
  }
```

- Что делает: записывает ключ в свой `FileSecretStore`; «Remove» удаляет папку целиком, вместе с неделями.
- Почему здесь: папка `src/main/insights/week/` названа в Ticket-е; обе функции рядом, потому что у ключа и недель один срок жизни.
- Без него: после «Remove» на диске остались бы числа, тексты ошибок и имя приватного репозитория.
- Требование: [Что строить](../issues/12-вид-аналитики-в-worfy.md#что-строить)
- Риски и пробелы test-ов: `keys` растёт до удаления: ответ, который ещё в пути, уже чужой, даже если удаление не удалось.

## 3. Неделя: с сервера, иначе прочитанная последней

Code: `src/main/insights/week/weeks.ts:77-90` · key lines: 85, 86, 88

```ts
  /** The numbers of `week`, null for the last one that has ended: from the server, else those that were read last. */
  async read(week: string | null): Promise<WeekRead> {
    const key = this.secrets.get(KEY)
    if (key === undefined) return { problem: { kind: 'refused' }, numbers: null, read: null }
    const asked = this.keys
    const address = await this.options.address()
    const answer: Week | WeekProblem = address === null ? { kind: 'no-server' } : await askWeek({ ...this.options.through, address, key, version: this.options.version() }, week)
    // The key was removed or replaced meanwhile: nothing is written after that, and nothing shown.
    if (asked !== this.keys) return { problem: { kind: 'refused' }, numbers: null, read: null }
    if (!('kind' in answer)) return { problem: null, ...this.keep(answer) }
    const kept = this.kept()
    const last = week === null ? lastEnded(kept) : kept.find(({ numbers }) => numbers.week === week)
    return { problem: answer, numbers: last?.numbers ?? null, read: last?.read ?? null }
  }
```

- Что делает: спрашивает сервер; свежую неделю кладёт на диск, а при отказе отдаёт прочитанную последней вместе с причиной и временем.
- Почему здесь: только main знает и ключ, и диск; окно получает числа и причину, но не ключ.
- Без него: без сети вид был бы пуст, а ответ, пришедший после «Remove», снова создал бы папку.
- Требование: [Что строить](../issues/12-вид-аналитики-в-worfy.md#что-строить)
- Риски и пробелы test-ов: «последняя неделя» на диске — та, что закончилась ко времени чтения: идущую тоже могли открыть.

## 4. Один запрос с ключом

Code: `src/main/insights/week/read.ts:19-41` · key lines: 24, 31, 37

```ts
export async function askWeek({ address, key, version, fetch: doFetch = fetch, timeoutMs = WEEK_TIMEOUT_MS }: Asking, week: string | null): Promise<Week | WeekProblem> {
  let status: number
  let text: string
  try {
    const response = await doFetch(endpoint(address, `/v1/week${week === null ? '' : `?week=${encodeURIComponent(week)}`}`), {
      redirect: 'error',
      headers: { 'user-agent': `worfy/${version}`, authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(timeoutMs),
    })
    status = response.status
    text = await response.text()
  } catch {
    return { kind: 'offline' }
  }
  if (status === 401) return { kind: 'refused' }
  if (status === 404 || status === 400) return { kind: 'no-week' }
  if (status !== 200) return { kind: 'answer', status }
  try {
    return weekSchema.parse(JSON.parse(text))
  } catch {
    return { kind: 'answer', status: null }
  }
}
```

- Что делает: делает `GET /v1/week` и переводит любой исход в одну из пяти причин; незнакомые поля схема пропускает.
- Почему здесь: единственное место, где ключ покидает компьютер, и поэтому отдельный файл.
- Без него: redirect унёс бы ключ на другой адрес, а сообщение об ошибке запроса могло бы процитировать заголовок в log-е.
- Требование: [Что строить](../issues/12-вид-аналитики-в-worfy.md#что-строить)
- Риски и пробелы test-ов: ошибка сети нарочно теряет подробности: «The server does not answer» — всё, что увидит владелец.

## 5. Закрыто для Assistant-а и не названо

Code: `src/main/assistant/calls/closed.ts:62-65` · key lines: 64

```ts
    reason: 'it belongs to the developer of worfy, and only their own window shows it',
    channels: ['insights.week.'],
    unnamed: true,
  },
```

- Что делает: закрывает все каналы `insights.week.` для Assistant-а и убирает их из ответов `worfy_find`.
- Почему здесь: `closed.ts` назван в Ticket-е; там же лежат остальные закрытые функции.
- Без него: Assistant друга не смог бы вызвать канал, но назвал бы его и рассказал о виде.
- Требование: [Что получает человек](../issues/12-вид-аналитики-в-worfy.md#что-получает-человек)
- Риски и пробелы test-ов: для Linked machine те же каналы закрывает `access: 'local'` в `src/shared/ipc/insights-week.ts`; проверено настоящим `LinkPeer`. Страницы `docs/features` тоже читает Assistant, поэтому вид описан в `insights-server/README.md`, а test ищет его по этим страницам и не находит.

## 6. Есть ключ — есть вид

Code: `src/renderer/insights/week/store.ts:48-66` · key lines: 49, 58, 60

```ts
export function followWeeks(): void {
  if (started || !hasPreloadBridge() || windowMachine() !== null) return
  started = true
  let heard = false
  subscribe('insights.week.changed', (has) => {
    heard = true
    latest += 1
    compared.clear()
    const { keys, chosen } = useWeeks.getState()
    // The view goes with the key, and every way back to it.
    offerView('week', has)
    // Of numbers read by the key that is gone nothing stays.
    useWeeks.setState(has ? { has, keys: keys + 1, reading: false, chosen } : { has, ...nothing })
  })
  void invoke('insights.week.has').then((result) => {
    if (!result.ok) console.error('insights.week.has failed:', result.error)
    else if (!heard) useWeeks.setState({ has: result.value })
  })
}
```

- Что делает: один раз спрашивает main, есть ли ключ, и слушает перемены; когда ключа не стало, закрывает вид и забывает числа.
- Почему здесь: кнопка, Command palette, Settings и сам вид читают один store, поэтому появляются и исчезают вместе.
- Без него: после «Remove» в открытом окне остались бы числа или пустой вид без кнопки, и Esc из другого вида вёл бы туда же.
- Требование: [Что строить](../issues/12-вид-аналитики-в-worfy.md#что-строить)
- Риски и пробелы test-ов: окно Project-а Linked machine не спрашивает вовсе: каналы локальные и показали бы числа не той Machine.

## 7. Команда, которую находит только полное имя

Code: `src/renderer/palette/commands.ts:879-882` · key lines: 881

```ts
export function forQuery(commands: readonly PaletteCommand[], query: string): readonly PaletteCommand[] {
  const typed = normalizeQuery(query)
  return commands.filter((command) => (command.wholeNameOnly === true ? typed === normalizeQuery(command.title) : typed !== '' || command.queryOnly !== true))
}
```

- Что делает: строку с `wholeNameOnly` показывает, только когда в поле стоит всё её название.
- Почему здесь: пустое поле и поиск Command palette уже проходят через эту функцию.
- Без него: друг, набрав «analytics», увидел бы команду, а владельцу неоткуда было бы вставить ключ в первый раз.
- Требование: [Что строить](../issues/12-вид-аналитики-в-worfy.md#что-строить)
- Риски и пробелы test-ов: кто знает полное имя, поле увидит; без ключа сервера оно ничего не даёт.

## 8. Нуль — не «никто»

Code: `src/renderer/insights/week/rows.tsx:175-190` · key lines: 176, 186

```tsx
  const back = features.used.filter(({ installs }) => installs > 0)
  const once = features.used.filter(({ installs }) => installs === 0)
  return {
    aside: 'installations, on two or more days',
    figures: [
      [num(back.length), 'used'],
      [num(once.length), 'one day'],
      [num(features.nobody.length), 'not used'],
    ],
    lists: [
      { rows: back.map(({ feature, installs }) => row(feature, installs)) },
      { title: 'Used on one day at most', rows: once.map(({ feature }) => row(feature, 0)) },
      { title: 'Nobody used', rows: features.nobody.map((feature) => row(feature, null)) },
    ],
  }
}
```

- Что делает: делит возможности на три списка: два дня и больше, не больше одного дня, никто.
- Почему здесь: сервер считает в `used` только тех, кто пользовался два дня, и нуль приходит в том же списке.
- Без него: возможность, которую кто-то открыл один раз, выглядела бы никому не нужной.
- Требование: [Что строить](../issues/12-вид-аналитики-в-worfy.md#что-строить)
- Риски и пробелы test-ов: сколько человек пользовались один день, сервер не говорит, поэтому в строке «1 day», а не число.

## 9. Неделя, выбранная последней

Code: `src/renderer/insights/week/store.ts:96-126` · key lines: 102, 103, 107

```ts
export async function readWeek(week: string | null): Promise<void> {
  latest += 1
  const turn = latest
  const { weeks, chosen, shown, newest } = useWeeks.getState()
  const known = weeks[week ?? newest ?? '']
  useWeeks.setState({ chosen: week, reading: true, failed: null, shown: known !== undefined ? { ...known, problem: null } : week === chosen ? shown : null })
  let result = await invoke('insights.week.read', week === newest ? null : week)
  if (turn !== latest) return
  if ((week === null || week === newest) && result.ok) {
    const { numbers, problem } = result.value
    if (numbers !== null && problem === null) useWeeks.setState({ newest: numbers.week, list: { running: numbers.running, weeks: numbers.weeks } })
    if (week !== null && numbers?.week !== week) {
      result = await invoke('insights.week.read', week)
      if (turn !== latest) return
    }
  }
  if (!result.ok) {
    useWeeks.setState({ reading: false, failed: readableReason(result.error) })
    return
  }
  const { numbers, read, problem } = result.value
  const now = useWeeks.getState()
  useWeeks.setState({
    reading: false,
    shown: result.value,
    ...(numbers === null || read === null ? {} : { weeks: { ...now.weeks, [numbers.week]: { numbers, read } } }),
    // Numbers of the disk may be weeks old: they know of fewer weeks than an answer of the server.
    ...(numbers === null || (problem !== null && now.list !== null) ? {} : { list: { running: numbers.running, weeks: numbers.weeks } }),
  })
  if (numbers !== null) void readBefore(numbers.week)
}
```

- Что делает: показывает то, что окно уже знает, читает заново и берёт только ответ на последний выбор. Самую новую неделю спрашивает без имени, чтобы узнать о следующей; если ответ о другой неделе, спрашивает нажатую по имени.
- Почему здесь: недели переключают быстрее, чем отвечает сервер; порядок знает только окно.
- Без него: медленный ответ о W06 встал бы поверх выбранной W07, а в понедельник утром кнопка W06 открывала бы W07.
- Требование: [Что получает человек](../issues/12-вид-аналитики-в-worfy.md#что-получает-человек)
- Риски и пробелы test-ов: числа с диска могут быть старыми, поэтому список недель из них берётся, только если другого нет.

## 10. Имя репозитория — только имя

Code: `src/shared/insights/week.ts:160-166` · key lines: 161, 166

```ts
/** A repository of GitHub, `owner/name`, in the characters GitHub allows. */
const repo = z.string().regex(/^[\w-]{1,39}\/(?!\.\.?$)[\w.-]{1,100}$/)

/** What `GET /v1/week` answers. */
export const weekSchema = digestSchema.extend({
  /** The private repository the issues are in, `owner/name`. Absent when the server has none, and anything that is no such name counts as absent. */
  repo: repo.optional().catch(undefined),
```

- Что делает: принимает `owner/name` из символов GitHub; всё остальное считает отсутствием поля.
- Почему здесь: схема общая у сервера и worfy: Ticket 08 положил её сюда.
- Без него: сервер мог бы подставить в ссылку чужой адрес, а его опечатка сломала бы чтение всей недели.
- Требование: [Что строить](../issues/12-вид-аналитики-в-worfy.md#что-строить)
- Риски и пробелы test-ов: поле — шаг вне списка файлов Ticket-а, согласован с Orchestrator-ом; сервер без `GITHUB_REPO` поля не даёт, и номер стоит без ссылки.

## 11. Что сознательно не меняли

- Layout View button-ов: кнопка «Analytics» в него не входит, настройки друзей её не называют.
- Сервер, кроме поля `repo`: счёт недели, предложения и ключ прежние.
- Адрес сервера в сборке пуст: до него вид говорит «The server is not set up yet».
- Графиков по месяцам, выгрузки и уведомлений нет: Ticket их исключает.

## 12. Как проверено

- `node scripts/vitest-electron.mjs test/contract/insights-week-read.test.ts` exit 0: ключ, недели и каналы над настоящим Worker-ом; с `--repeats 9` тоже exit 0.
- `node scripts/vitest-electron.mjs test/unit/insights-week-view.test.tsx` exit 0: кому виден вид, что он показывает и что говорит без свежих чисел; с `--repeats 9` тоже exit 0.
- 23 mutant-а, все красные; список — в «Итог» Ticket-а.
- `node scripts/vitest-electron.mjs test/contract/feature-pages-in-build.test.ts` exit 0: поиск Assistant-а по страницам сборки не находит вид.
- Снимки 900 и 1440 px в обеих темах: HTML настоящего `AppShell`, не снимок приложения. Место «Read again» измерено в Chrome на каждой ширине вида от 380 до 1300 px.

## Проверить себя

1. Владелец нажал «Remove», пока вид ждал ответа сервера. Появится ли папка `insights/week` снова?
   - Ответ: нет: `keys` вырос, и `read` отбрасывает ответ до записи.
   - Строки: `src/main/insights/week/weeks.ts:77-90`
2. Сервер ответил 401. Что видит владелец?
   - Ответ: «The key does not fit», числа, прочитанные последними, с их датой, и кнопку «Change the key»; вид остаётся.
   - Строки: `src/main/insights/week/read.ts:19-41`
3. Друг спросил своего Assistant-а, что умеет worfy. Узнает ли он о виде?
   - Ответ: нет: `worfy_find` пропускает группу с `unnamed`, настройки кнопку не называют, а на страницах `docs/features` вида нет.
   - Строки: `src/main/assistant/calls/closed.ts:62-65`
