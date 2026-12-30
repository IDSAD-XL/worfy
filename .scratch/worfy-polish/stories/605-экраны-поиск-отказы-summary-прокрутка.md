# Code story — worfy-polish 605: Экраны: поиск, причины отказов, Summary и прокрутка

Kind: pr · Epic: worfy-polish · Ticket: 605 · PR: - · Language: ru

## 1. Что было не так

Десять остатков прежних review. Девять подтвердились test-ом и исправлены, десятый оказался неверен. Поиск на Canvas молчал о Session,
текста которых нет в окне. Summary звал человека к окну Limits, которое сбросится само. «Could not…» висело и после удачного повтора, а в
причине стояли имя канала и путь домашней папки. Review mode занижал число новых commit-ов, если в PR влили main. Чат Assistant-а терял
своё место, когда рос. Опрос из Needs you открывался в старой копии чата, а его строка пропадала от позднего ответа на прошлый раунд.
Ссылка `notes.md:42` не открывалась.

- Требование: [Что строить](../issues/605-экраны-поиск-отказы-summary-прокрутка.md#что-строить)

## 2. Поиск говорит, где не искал, и читает это по нажатию

Code: `src/renderer/find/unread-sessions.ts:54-66` · key lines: 55, 60, 65

```ts
function hasWhole(log: SessionLog | undefined, read: Read | undefined, entry: HistorySession | undefined): boolean {
  if ((log?.first ?? 0) > (read?.upTo ?? 0)) return false
  const heard = log?.events.at(-1)?.at ?? 0
  const own = windowMachine() === null
  if (read === undefined) {
    const begins = log?.events[0]?.at
    if (!own || begins === undefined || entry?.firstAt === undefined || !(Date.parse(entry.firstAt) >= begins)) return false
  }
  const state = log?.events.findLast((event) => event.type === 'state')?.state
  const runs = state !== undefined && state !== 'closed' && state !== 'error'
  if (runs || entry?.lastAt === undefined || entry.lastAt === read?.lastAt) return true
  return own ? Date.parse(entry.lastAt) <= Math.max(heard, read?.at ?? 0) + LATE_MS : heard > (read?.at ?? 0)
}
```

- Что делает: решает, есть ли в окне весь текст Session. Без чтения файла — только если файл начался не раньше, чем окно стало её слушать, и кончается не позже. После нажатия «Search them too» — если с тех пор ничего не потеряно и файл не вырос без событий в окне. Не известно — значит, не искали.
- Почему здесь: ticket просит искать и там, если это недорого, а иначе — строку с числом и кнопку. Замер на 30 выдуманных файлах по 4 MB: 4,2 с, 115 MB через IPC, поэтому поиск читает только по нажатию. Число не может быть меньше настоящего: так решено после review.
- Без него: Session считалась найденной целиком, как только от неё пришло одно событие, например после Resume. Поиск отвечал «No matches» и молчал о том, где не искал.
- Требование: [Что строить](../issues/605-экраны-поиск-отказы-summary-прокрутка.md#что-строить)
- Риски и пробелы test-ов: на Linked machine другие часы, поэтому там текст считается целым только после чтения. У Codex история не говорит, когда thread начался, и его Session тоже посчитана до чтения. Пока Session работает в worfy, позднее время её файла ничего не значит: его двигают Subagents и hooks. Новая Session посчитана, пока история её не назвала; при открытии поля история для этого читается ещё раз.

## 3. Прочитанное и новое ищутся вместе

Code: `src/renderer/find/search-index.ts:327-339` · key lines: 338

```ts
function withRead(read: readonly string[], heard: number, events: readonly TranscriptEvent[]): string {
  const known = readCache.get(read) ?? read.reduce((counts, text) => counts.set(text, (counts.get(text) ?? 0) + 1), new Map<string, number>())
  readCache.set(read, known)
  const parts = transcriptParts(events)
  const before = events.slice(0, heard).filter(({ type, text }) => (type === 'text' || type === 'notice') && typeof text === 'string').length
  const met = new Map<string, number>()
  const isNew = (part: string, at: number): boolean => {
    if (at >= before) return true
    met.set(part, (met.get(part) ?? 0) + 1)
    return met.get(part)! > (known.get(part) ?? 0)
  }
  return [...read, ...parts.filter(isNew)].join('\n')
}
```

- Что делает: к текстам файла добавляет то, что окно услышало сверх них. Слышанное до конца чтения сверяет с файлом по числу повторов, слышанное позже считает новым.
- Почему здесь: `findDocs` считает каждое вхождение, а не Session, поэтому один отрывок не должен стоять дважды.
- Без него: Session продолжила разговор — и слово, только что найденное в прочитанном, пропадало: новые события вставали на место всего текста.
- Требование: [Что строить](../issues/605-экраны-поиск-отказы-summary-прокрутка.md#что-строить)
- Риски и пробелы test-ов: если слова повторились, пока файл читался, и повтора в прочитанном нет, он может быть посчитан один раз. Session при этом находится.

## 4. Окно Limits ничего не просит

Code: `src/shared/assistant/attention.ts:203-207` · key lines: 204

```ts
export function asksNothing(item: Pick<AttentionItem, 'source' | 'kind' | 'stopReason'>): boolean {
  if (item.source === 'limits') return true
  if (item.source === 'workflow') return item.kind === 'blocked'
  return item.source === 'autopilot' && (item.kind === 'run-finished' || USER_STOP_REASONS.has(item.stopReason ?? ''))
}
```

- Что делает: относит всё, что говорят Limits, к пунктам, которые ничего не просят от человека.
- Почему здесь: это правило worfy-polish 589 уже решало, что в Summary ждёт. По нему считаются и текст, и плитка «wait for you», и What to take first.
- Без него: предупреждение о Limits уходило модели как «waits for the person», и Summary звал человека, хотя делать нечего.
- Требование: [Что строить](../issues/605-экраны-поиск-отказы-summary-прокрутка.md#что-строить)
- Риски и пробелы test-ов: вкладка Waits по-прежнему показывает этот пункт. Ответ настоящей модели не проверялся: проверено только то, что ей уходит.

## 5. Отказ снимает только удачный повтор того же

Code: `src/renderer/toast/toasts.ts:164-166` · key lines: 165

```ts
export function settleToast(key: string, about: string): void {
  if (toasts.getState().toasts.some((toast) => toast.id === key && toast.about === about)) dismissToast(key)
}
```

- Что делает: закрывает toast, если он говорит о том же действии, которое сейчас удалось.
- Почему здесь: ключ toast-а один на весь Project, а действий много. Что считать тем же действием на Canvas, решает `gestureOf` (`src/renderer/canvas/said-refusal.ts:42`): операция, Node и, если менялись его данные, их поля.
- Без него: «Could not move the Node» стояло, пока человек не закроет его сам, хотя Node уже передвинут.
- Требование: [Что строить](../issues/605-экраны-поиск-отказы-summary-прокрутка.md#что-строить)
- Риски и пробелы test-ов: у нескольких других мест, где говорят об отказе, та же ошибка; ticket их не называет, они перечислены в «Итоге».

## 6. Причина без имени канала и без домашней папки

Code: `src/shared/ipc/channels.ts:213-218` · key lines: 216, 217

```ts
export function shownReason(channel: string, error: string): string {
  const said = failureReason(channel, error)
  const prefix = `${channel}: `
  const words = (said.startsWith(prefix) ? said.slice(prefix.length) : said).replace(MACHINE_ID, (_id, at: number) => (at === 0 ? 'The Machine' : 'the Machine'))
  return HOME_FOLDERS.reduce((text, home) => text.replace(home, '~'), words)
}
```

- Что делает: убирает имя канала и id Machine, а домашнюю папку macOS, Linux и Windows заменяет на `~`.
- Почему здесь: ticket называет `channels.ts` и просит провести причины History и Results через `shownReason`: до этого они показывали текст мимо неё.
- Без него: человек видел «sessions.resume failed: EACCES…» и полный путь со своим именем.
- Требование: [Что строить](../issues/605-экраны-поиск-отказы-summary-прокрутка.md#что-строить)
- Риски и пробелы test-ов: папка узнаётся по виду пути. Дом в другом месте (`/root`, `/srv/home`) останется как есть. Имя с пробелом или апострофом узнаётся только на Windows. После метода HTTP (`GET /home/…`) путь не трогается: это адрес.

## 7. Новые commit-ы считает main

Code: `src/main/ipc/changes.ts:217-228` · key lines: 220, 223

```ts
    defineHandler(changesCommits, async ({ projectId, subject, repo, since }) => {
      if (subject.kind === 'pr') {
        samePrRepo(subject, repo)
        const source = await prSource(deps, projectId, subject, since === undefined ? undefined : { kind: 'compare', repo, ref: since })
        const [listed, count] = await Promise.all([
          source.kind === 'git' ? listCommits(source.context) : diffs.commits(source.reader, subject).then((commits) => ({ base: githubBase(subject), commits })),
          since === undefined ? undefined : (source.kind === 'git' ? countSince(source.context, since) : diffs.since(source.reader, subject, since).then(({ commits }) => commits)).catch(() => null),
        ])
        return { ...listed, ...(count === undefined ? {} : { since: count }) }
      }
      return listCommits(await contextOf(deps, projectId, ticketOf(subject), repo))
    }),
```

- Что делает: вместе со списком отдаёт число commit-ов после данного: из git или из ответа GitHub на compare. Не посчиталось — `null`, и список всё равно приходит.
- Почему здесь: список commit-ов PR не содержит влитые из main, а сервер и git их видят. Ticket просит `rev-list --count`, но ADR-0110 перечисляет разрешённые Changes команды git, и её там нет. `git log` в `src/main/changes/scopes.ts:508` даёт то же число, test сравнивает их.
- Без него: «N new commits since you started» было местом в списке: 2 вместо 14, если в PR влили main.
- Требование: [Что строить](../issues/605-экраны-поиск-отказы-summary-прокрутка.md#что-строить)
- Риски и пробелы test-ов: старая сборка на Linked machine числа не шлёт, и берётся место в списке, как раньше. `ahead_by` проверен на ответе-образце, не на настоящем GitHub.

## 8. Чат Assistant-а держит своё место, когда растёт

Code: `src/renderer/assistant/AssistantPanel.tsx:545-563` · key lines: 548, 559

```tsx
    const settle = (): void => {
      const { row, height } = held.current ?? { row: null, height: 0 }
      held.current = null
      if (row !== null && row.offsetHeight > height && !isNear()) atEnd.current = false
    }
    const onPress = ({ target }: Event): void => {
      if (!(target instanceof Element)) return
      const control = target.closest(PRESSED)
      const row = control === null ? null : ([...chat.children].find((each): each is HTMLElement => each instanceof HTMLElement && each.contains(control)) ?? null)
      if (held.current === null || held.current.row !== row) {
        settle()
        held.current = { row, height: row?.offsetHeight ?? 0 }
      }
      clearTimeout(timer)
      timer = setTimeout(() => {
        settle()
        follow()
      }, HOLD_MS)
    }
```

- Что делает: после нажатия или клавиши в чате он секунду стоит на месте. Выросла сама нажатая строка — человек читает то, что открыл, и чат за концом больше не идёт. Выросло что-то другое — через секунду он снова внизу. Своё сообщение снимает эту секунду сразу.
- Почему здесь: ticket называет `atEnd` в этом файле; раньше его меняло только событие scroll. Чат растёт и без нажатий, за этим следит `ResizeObserver`.
- Без него: рост уводил конец чата вниз, а нажатие «Change» или «Open again» в опросе уводило вопрос из-под мыши.
- Требование: [Что строить](../issues/605-экраны-поиск-отказы-summary-прокрутка.md#что-строить)
- Риски и пробелы test-ов: в test-ах размеры заданы руками, то же измерено в настоящем Chrome без приложения. Если открытое дочитывается дольше секунды, а первая его часть ниже 24 px, чат уйдёт к концу.

## 9. Нажатие в Needs you ждёт этого визита

Code: `src/renderer/polls/poll-jump.ts:51-53` · key lines: 51

```ts
  const isAsked = ask !== null && polls !== null && past.kept !== true && ask.sessionId === polls.sessionId && ask.seq !== mine?.ask
  // The agent may have written much since it asked: read on until a poll comes. The last one is the only one that may be open.
  const readsOn = isAsked && polls.polls.size === 0 && earlier?.loading === false
```

- Что делает: не прыгает к опросу, пока чат показывает копию прошлого визита. Копию помечает `src/renderer/claude-home/useClaudeHome.ts:809`, первое чтение файла пометку снимает.
- Почему здесь: ticket называет `poll-jump.ts`.
- Без него: в старой копии последним стоял уже отвеченный опрос, и чат прыгал к нему.
- Требование: [Что строить](../issues/605-экраны-поиск-отказы-summary-прокрутка.md#что-строить)
- Риски и пробелы test-ов: если файл в этом визите не прочитался, прыжка не будет до удачного чтения. Файл трогает и worfy-live-blocks 07, поэтому правка — одно условие.

## 10. Поздний ответ не снимает новый раунд

Code: `src/main/asks/session-polls.ts:283-286` · key lines: 285

```ts
    const said = event.type === 'prompt' ? saidInPrompt(event) : null
    // Words settle every round there is; an answer may be to one before the last, so the transcript is still to tell.
    if (said !== null && isAnswer(said)) this.see(sessionId, false)
    else if (said !== null) this.looked.add(sessionId)
```

- Что делает: услышав ответ на опрос раньше, чем прочитан transcript, читает transcript, а не считает всё решённым.
- Почему здесь: ticket называет `session-polls.ts`; здесь решается, какой раунд ещё ждёт.
- Без него: ответ на прошлый раунд убирал из Needs you строку о новом, и опрос ждал молча.
- Требование: [Что строить](../issues/605-экраны-поиск-отказы-summary-прокрутка.md#что-строить)
- Риски и пробелы test-ов: обычные слова человека по-прежнему закрывают все раунды. Файл общий с worfy-live-blocks 07.

## 11. Место в файле — не часть имени

Code: `src/shared/workflow/epic-materials.ts:133-139` · key lines: 137, 138

```ts
export function cleanTarget(raw: string): string {
  const bare = raw.startsWith('<') && raw.endsWith('>') ? raw.slice(1, -1) : raw
  const cut = bare.search(/[#?]/u)
  const target = decoded((cut === -1 ? bare : bare.slice(0, cut)).trim())
  const file = target.replace(PLACE, '')
  return FILE_NAME.test(file) && !SCHEME.test(file) ? file : target
}
```

- Что делает: убирает из цели ссылки `:42`, `:42:7` и `:42-50`, если перед ними имя файла, а не адрес с портом.
- Почему здесь: этой же функцией main собирает материалы Epic-а. Копия её в `spec-text.ts` удалена, чтобы имена с двух сторон совпадали.
- Без него: `notes.md:42` не совпадало ни с одним материалом, и ссылка оставалась просто словами.
- Требование: [Что строить](../issues/605-экраны-поиск-отказы-summary-прокрутка.md#что-строить)
- Риски и пробелы test-ов: файл открывается сначала, а не на строке 42.

## 12. Что сознательно не меняли

- Пункт 10, «длинная причина в поле обрезана»: неверен. Поле растёт вместе с подсказкой с worfy-polish 584; в Chrome при ширине 240 и 420 px причина видна вся.
- Пункт о Limits на вкладке Waits остаётся: это список всего открытого, а не того, что ждёт ответа.
- ADR-0110: команда git в него не добавлена.

- Требование: [Что строить](../issues/605-экраны-поиск-отказы-summary-прокрутка.md#что-строить)

## 13. Как проверено

- Каждое правило убрано по одному, и его test краснеет: 25 mutant-ов и ещё 37 после review, список — в «Итоге» ticket-а.
- Новые и изменённые test-ы — по десять раз, test-ы тронутых модулей, `pnpm lint` и проверка типов: exit 0.
- Картинки поиска и поля Assistant-а в обеих темах, широкие и узкие, просмотрены.
- В окне приложения, на Windows, на второй Machine и на настоящем GitHub не проверялось.

- Требование: [Готово, когда](../issues/605-экраны-поиск-отказы-summary-прокрутка.md#готово-когда)

## Проверить себя

1. Почему поиск сам не читает закрытые Session, а показывает число и кнопку?
   - Ответ: main разбирает каждый файл целиком, и на десятках Session это секунды работы и сотни MB через IPC. Человек решает сам, а прочитанное уходит, когда поиск закрыт.
   - Строки: `src/renderer/find/unread-sessions.ts:114-123`
2. Почему toast закрывается по ключу и по действию, а не по одному ключу?
   - Ответ: ключ один на Project. По нему одному удачный сдвиг одного Node убрал бы отказ о другом.
   - Строки: `src/renderer/toast/toasts.ts:164-166`
3. Почему через секунду после нажатия чат иногда идёт за концом, а иногда нет?
   - Ответ: смотря что выросло. Если нажатая строка — человек открыл её сам и читает. Если другая — это пишется ответ, и человек по-прежнему в конце чата.
   - Строки: `src/renderer/assistant/AssistantPanel.tsx:545-549`
