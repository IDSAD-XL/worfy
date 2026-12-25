# Code story — worfy-polish 453: Session из двух папок Claude Code открывается по новой копии; неудавшаяся просьба сохранить файлы Product Session видна

Kind: pr · Epic: worfy-polish · Ticket: 453 · PR: - · Language: ru

## 1. Что было не так

Человек скопировал папку Claude Code и продолжил Session в копии. Список показывал новое время и новый заголовок, а разговор, Subagent-ы, ход и поиск читали старый файл: он лежит в первой папке списка. И второе: Close или Archive Product Session просит Orchestrator сохранить файлы, но, когда просьба не ушла, ответ отбрасывался, и человек ничего не видел.

- Требование: [Что происходит и что делаем](../issues/453-newest-transcript-copy-and-product-save-said.md#что-происходит-и-что-делаем)

## 2. Одно правило: новейшая копия

Code: `src/main/claude-home/newest-copy.ts:12-19` · key lines: 16, 17, 18

```ts
export async function newestFirst(
  paths: readonly string[],
  statOf: (path: string) => Promise<{ mtimeMs: number } | null> = (path) => stat(path).catch(missing),
): Promise<string[]> {
  if (paths.length < 2) return [...paths]
  const found = await Promise.all(paths.map(async (path) => ({ path, at: (await statOf(path))?.mtimeMs ?? null })))
  return found.flatMap(({ path, at }) => (at === null ? [] : [{ path, at }])).sort((a, b) => b.at - a.at).map(({ path }) => path)
}
```

- Что делает: из путей одной Session оставляет те, где файл есть, и ставит первым записанный последним. При равном времени порядок остаётся прежним. Один путь возвращает сразу, не спрашивая диск.
- Почему здесь: ADR-0124, пункт 3, обещает чтение из самого нового файла, а ticket просит одно правило для registry и поиска. Отдельный файл без Electron нужен потому, что его берёт и worker индекса.
- Без него: каждый читатель выбирал бы копию сам, и список расходился бы с разговором.
- Требование: [Что происходит и что делаем](../issues/453-newest-transcript-copy-and-product-save-said.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: «новейшая» — по mtime. Если копию записали позже, но в ней меньше сообщений, прочитается она; так же ведёт себя список.

## 3. Registry отдаёт путь новейшей копии

Code: `src/main/claude-home/registry.ts:1372-1377` · key lines: 1372, 1373, 1376

```ts
    const asked = await Promise.allSettled(folders.map((folder) => folder.transcriptPaths(projectRoot, sessionId, folders.length > 1)))
    const [newest] = await newestFirst(asked.flatMap((one) => (one.status === 'fulfilled' ? one.value : [])))
    if (newest !== undefined) return newest
    const failed = asked.find((one) => one.status === 'rejected')
    if (failed !== undefined) throw failed.reason
    return null
```

- Что делает: спрашивает пути у каждой папки списка и отдаёт новейший. Папка, которую нельзя прочитать, пропускается, если файл нашёлся в другой; если не нашёлся нигде, отдаётся её ошибка.
- Почему здесь: файл назван в ticket-е. Через этот метод идут разговор, Subagent-ы, ход, Bindings и «Fork from here».
- Без него: открывалась бы копия из первой папки, и разговор кончался бы на моменте копирования.
- Требование: [Что происходит и что делаем](../issues/453-newest-transcript-copy-and-product-save-said.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: отказ в чтении папки в test-е подставной, настоящие права не менялись. О пропущенной папке в log не пишется.

## 4. Открытое окно переходит на другую копию

Code: `src/main/push/transcripts.ts:72-83` · key lines: 73, 75

```ts
    async path(root, fresh) {
      const before = writtenAt
      if (known !== null) writtenAt = await fileTime(known)
      if (fresh || writtenAt === null || (writtenAt === before && (await several()))) {
        known = await find(root)
        writtenAt = known === null ? null : await fileTime(known)
      }
      if (writtenAt !== null) empty = 0
      else if (fresh) empty += 1
      if (fresh && known !== null) refreshTranscript(known)
      return known
    },
```

- Что делает: держит найденный путь, пока файл на месте. Если Session изменилась, а время её файла нет, и папок несколько, ищет заново: значит, писали в другую копию.
- Почему здесь: ticket просит, чтобы открытый разговор перечитывался с копии, которая стала новейшей, и чтобы при одной папке лишнего чтения не было.
- Без него: Subagent-ы и ход обновились бы только на safety tick, у Session в покое — через 5 минут.
- Требование: [Что происходит и что делаем](../issues/453-newest-transcript-copy-and-product-save-said.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: Subagent пишет в фоне, а главный файл молчит — тогда при нескольких папках путь ищется при каждом изменении. Цена этого не измерена.

## 5. Flight Recorder читает ту же копию

Code: `src/main/flight-recorder/transcripts.ts:476-477` · key lines: 477

```ts
  const dirsWith = async (session: string): Promise<string[]> =>
    dirs.length < 2 ? dirs : (await newestFirst(dirs.map((dir) => join(dir, `${session}.jsonl`)), options.stat)).map((file) => dirname(file))
```

- Что делает: даёт папки, из которых читать Session Run-а, начиная с новейшего файла. По нему же выбираются времена prompt-а Wave.
- Почему здесь: ticket просит проверить остальные места, которые ищут файл по sessionId в нескольких папках; это место брало первую папку.
- Без него: Run, который продолжили в копии, терял бы часть usage и Wave, отправленные после копирования.
- Требование: [Что происходит и что делаем](../issues/453-newest-transcript-copy-and-product-save-said.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: проверено на fixture-ах, живой Run на настоящих папках не запускался.

## 6. Ответ просьбы о сохранении доходит до человека

Code: `src/main/agent/app-node-sessions.ts:93-100` · key lines: 94, 95, 99

```ts
async function saveOfEnded(projectId: string): Promise<void> {
  const answer = unsentAnswer(await appSaveSignal().signal(projectId))
  if (answer === null) return
  console.warn(`[product] a Product Session of ${projectId} ended, and its files may not be saved: ${answer}`)
  // The reason may quote git or the Harness: a Linked machine gets it masked by the settings of the Project.
  const linked = (): string => textForLinked(sharedRegistry(), { id: null, cwd: projectStore().find(projectId)?.path ?? null }, (mask) => maskedQuote(mask, answer))
  sendToClients(toEveryWindow, productNotSaved, { projectId, answer }, () => ({ projectId, answer: linked() }))
}
```

- Что делает: ждёт ответа сигнала. Если ничего не ушло, а файлы могут ждать сохранения, пишет причину в log и посылает её окнам. Linked machine получает её через Masking.
- Почему здесь: файл назван в ticket-е, именно здесь ответ отбрасывался.
- Без него: файлы оставались бы незакоммиченными, и никто бы об этом не узнал.
- Требование: [Что происходит и что делаем](../issues/453-newest-transcript-copy-and-product-save-said.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: повторной попытки нет. Чтобы попросить снова, надо продолжить Session и сказать «save».

## 7. Toast в окне

Code: `src/renderer/product/not-saved-toast.ts:12-21` · key lines: 14, 15

```ts
export function installNotSavedToasts(): () => void {
  try {
    return subscribe('product.notSaved', ({ projectId, answer }) =>
      showToast({ kind: 'error', key: `product-not-saved:${projectId}`, projectId, testId: NOT_SAVED_TEST_ID, text: `The Product Session ended, and its files may not be saved. ${answer}` }),
    )
  } catch (error) {
    showSubscribeError('product.notSaved', error)
    return () => undefined
  }
}
```

- Что делает: показывает один error toast на Project. Он стоит, пока его не закроют; вторая причина заменяет первую.
- Почему здесь: Node после Archive уже не на Canvas, поэтому подписка живёт в окне, а не в Node-е. Почему выбран именно toast — not recorded.
- Без него: событие уходило бы в окно, где его никто не слушает.
- Требование: [Что происходит и что делаем](../issues/453-newest-transcript-copy-and-product-save-said.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: вид в окне приложения не смотрели. E2e `session-archive` ждёт этот toast, но локально не запускался.

## 8. Что сознательно не меняли

Session в двух каталогах одной папки Claude Code, когда эта папка в списке единственная: открывается первый по имени каталог, как раньше. Ticket просит при одной папке ничего не менять. У Codex менять нечего: разговор отдаёт один app-server, а архив уже берёт самое позднее время thread-а.

- Требование: [Что происходит и что делаем](../issues/453-newest-transcript-copy-and-product-save-said.md#что-происходит-и-что-делаем)

## 9. Как проверено

- Новые test-ы на коде до исправления: 9 из 12 красные для копий, 3 из 6 для Product Session.
- `node scripts/vitest-electron.mjs --repeats 9` по изменённым test-файлам: exit 0; 108 test-файлов затронутых модулей: exit 0.
- `pnpm typecheck`: exit 0; eslint изменённых файлов: exit 0. 22 mutant-а красные, после review ещё 9.

- Требование: [Готово, когда](../issues/453-newest-transcript-copy-and-product-save-said.md#готово-когда)

## Проверить себя

### 1. Почему при одной папке в списке открытие Session не стало дороже?
Ответ: единственный путь возвращается сразу, время файла не спрашивается.
Строки: `src/main/claude-home/newest-copy.ts:16-16`

### 2. По какому признаку открытое окно понимает, что писали в другую копию?
Ответ: Session изменилась, а время файла, который окно держит, осталось прежним, и папок несколько.
Строки: `src/main/push/transcripts.ts:73-75`

### 3. Почему после Close, когда просьба ушла, человек ничего не видит?
Ответ: для такого ответа `unsentAnswer` даёт null, и функция выходит раньше log-а и события.
Строки: `src/main/agent/app-node-sessions.ts:94-95`
