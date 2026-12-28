# Code story — worfy-polish 518: Needs you и Allow card: список не пропадает из-за чужого файла, кнопки подписаны, ранний запрос виден

Kind: pr · Epic: worfy-polish · Ticket: 518 · PR: - · Language: ru

## 1. Что было не так

Один нечитаемый journal Autopilot-а прятал весь Needs you, и у всех Project-ов сразу. Когда список наконец собирался, окно его не получало. На Linked machine все кнопки Allow card могли
читаться одинаково: «Not shown here…». Окно, перезагруженное между двумя запросами, показывало только поздний. Отказ main на вопрос об открытых запросах терялся молча.

- Требование: [Что получает человек](../issues/518-needs-you-and-allow-card.md#что-получает-человек)

## 2. Нечитаемый journal пропускается

Code: `src/main/autopilot/journal.ts:294-306` · key lines: 300, 301

```ts
async function readListed(file: string, { strict, onRefused }: ReadRunsOptions): Promise<string | undefined> {
  try {
    const text = await readIfPresent(file)
    refusedFiles.delete(file)
    return text
  } catch (error) {
    if (strict === true) throw error
    if (!refusedFiles.has(file)) console.warn(`[autopilot] ${basename(file)} could not be read and is left out of the runs`, error)
    refusedFiles.add(file)
    onRefused?.(basename(file, '.jsonl'))
    return undefined
  }
}
```

- Что делает: для списка run-ов читает один journal. Файл, который система не даёт прочитать, пропускается, как удалённый, и один раз попадает в log. Со `strict` отказ бросается дальше.
- Почему здесь: Ticket называет этот файл и просит пропускать нечитаемый файл со строкой в log. Причина для `strict` записана в комментарии к `ReadRunsOptions`: Autopilot принял бы более старый run за самый новый.
- Без него: папка общая для всех Project-ов, поэтому один файл прячет run-ы каждого из них.
- Требование: [Что делаем](../issues/518-needs-you-and-allow-card.md#что-делаем)
- Риски и пробелы test-ов: пока файл не читается, Needs you может показать более старый неудачный run как самый новый.

## 3. Отказ одного источника не роняет сборку

Code: `src/main/asks/sources.ts:249-256` · key lines: 253, 254

```ts
  const orElse = async <T,>(what: string, read: () => T | Promise<T>, otherwise: T): Promise<T> => {
    try {
      return await read()
    } catch (error) {
      log(`[asks] ${what} could not be read`, error)
      return otherwise
    }
  }
```

- Что делает: читает один источник Ask-ов. При отказе пишет причину в log и отдаёт пустое значение; остальные источники дают свои Ask-и.
- Почему здесь: Ticket называет этот файл и просит проверить каждый источник списка так же, как journal.
- Без него: отказ любого из источников роняет общий `Promise.all`, и списка нет совсем.
- Требование: [Что делаем](../issues/518-needs-you-and-allow-card.md#что-делаем)
- Риски и пробелы test-ов: в самом окне не видно, что источник отказал: об этом говорит только log.

## 4. Неполный ответ показан, но не запоминается

Code: `src/main/asks/sources.ts:352-369` · key lines: 355, 360, 363

```ts
  const lastRun = async (projectId: string): Promise<AskSourceRun | null> => {
    if (!runs.has(projectId)) {
      const refused: true[] = []
      const events = await parts.journal.newest(projectId, () => refused.push(true))
      // A line heard while the file was read is newer than what the file said.
      if (!runs.has(projectId)) {
        const run = events === null ? null : runOf(events)
        if (refused.length > 0) {
          readJournalAgain(projectId)
          return run
        }
        runs.set(projectId, run)
      }
      clearTimeout(journalAgain.get(projectId))
      journalAgain.delete(projectId)
    }
    return runs.get(projectId) ?? null
  }
```

- Что делает: самый новый run Project-а читается один раз и дальше хранится. Если journal новее него прочитать не дали, найденный run показан, но не хранится: следующая сборка читает снова. Одну такую сборку worfy назначает само через 5 секунд.
- Почему здесь: первый review: без этого ответ, неполный из-за одного отказа, оставался до перезапуска worfy. Почему назначается одна сборка, а не повтор без конца, записано в комментарии: файл, который не читается никогда, не повод для опроса.
- Без него: файл не читался секунду, а Needs you до перезапуска показывает старый неудачный run другого Epic-а.
- Требование: [Что делаем](../issues/518-needs-you-and-allow-card.md#что-делаем)
- Риски и пробелы test-ов: пока чужой новый journal не читается, каждая сборка читает папку заново. После назначенной попытки список обновится только со следующим изменением Project-а.

## 5. Первый удачный список доходит до окна

Code: `src/main/asks/hub.ts:297-301` · key lines: 297, 301

```ts
      const awaited = kept.list !== null || kept.refused
      kept.refused = false
      kept.key = key
      kept.list = { projectId, revision: Math.max((kept.list?.revision ?? 0) + 1, Math.floor(now)), asks }
      if (awaited) this.send(kept.list, made)
```

- Что делает: первый список Project-а по-прежнему не рассылается, кроме одного случая: кто-то уже спросил и получил отказ.
- Почему здесь: Ticket называет это место; в шапке файла записано, почему первый список обычно молчит: кому он нужен, тот спросит сам.
- Без него: источник починился, а окно остаётся без списка, пока что-нибудь ещё не изменится.
- Требование: [Что делаем](../issues/518-needs-you-and-allow-card.md#что-делаем)
- Риски и пробелы test-ов: не известны.

## 6. Подпись кнопки на Linked machine

Code: `src/main/agent/client-events.ts:282-285` · key lines: 283, 284

```ts
function labelForLinked({ label, kind }: PermissionOption, masked: string): string {
  if (OWN_OPTION_LABELS.has(label)) return label
  return masked === NOT_SHOWN ? LABEL_OF_KIND[kind] : masked
}
```

- Что делает: слова, которые worfy написал целиком, проходят как есть. Подпись с чужим словом маскируется, а когда Masking её закрыть не может, говорит `Allow`, `Always allow` или `Deny`.
- Почему здесь: Ticket называет этот файл и просит брать подпись по `kind`. Список целых подписей добавлен потому, что у Codex два варианта одного `kind`: `Decline` и `Decline and stop the turn`.
- Без него: на карточке стоят три кнопки «Not shown here…», и человек не знает, какая из них Deny.
- Требование: [Что делаем](../issues/518-needs-you-and-allow-card.md#что-делаем)
- Риски и пробелы test-ов: новую подпись нужно дописать в `OWN_OPTION_LABELS`; забытая маскируется как обычный текст. Настоящая Linked machine не проверялась.

## 7. main спрашивают, пока он не ответит

Code: `src/renderer/session/open-requests.ts:65-81` · key lines: 70, 71, 72

```ts
export function askOpenRequests(sessionId: string, wait: number, told: (answered: boolean) => void): () => void {
  let live = true
  let timer: ReturnType<typeof setTimeout> | undefined
  const ask = (refusals: number): void => {
    void loadOpenRequests(sessionId).then((answered) => {
      if (!live) return
      if (!answered) timer = setTimeout(() => ask(refusals + 1), ASK_AGAIN_AFTER_MS[Math.min(refusals, ASK_AGAIN_AFTER_MS.length - 1)])
      told(answered)
    })
  }
  if (wait === 0) ask(0)
  else timer = setTimeout(() => ask(0), wait)
  return () => {
    live = false
    clearTimeout(timer)
  }
}
```

- Что делает: спрашивает main об открытых запросах Session. После отказа спрашивает снова через 1, 2, 5 секунд, дальше каждые 10, и каждый раз сообщает виду, ответил ли main.
- Почему здесь: Ticket называет этот файл в пункте об отказе `agent.requests`. Почему именно такие паузы: не записано.
- Без него: окно один раз получает отказ и пишет, что запрос показать нельзя, хотя через секунду main бы ответил.
- Требование: [Что делаем](../issues/518-needs-you-and-allow-card.md#что-делаем)
- Риски и пробелы test-ов: паузы проверены на ненастоящих таймерах; обрыв настоящей связи не проверялся.

## 8. Окно спрашивает при каждом открытии

Code: `src/renderer/session/open-requests.ts:91-125` · key lines: 102, 116, 124

```ts
export function useWaitingRequests(sessionId: string | null, state: string | null): WaitingRequests {
  const requests = useOpenRequests(sessionId)
  const missing = sessionId !== null && state === 'needs_permission' && requests.permissions === 0 && requests.questions.length === 0
  // Whether main answered in this stretch; null before it did or refused.
  const [answered, setAnswered] = useState<boolean | null>(null)
  /** The ask on opening is under way: a stretch it meets waits for that one. */
  const opening = useRef(false)
  const inStretch = useRef(false)
  // A closed Session has no live requests, and main refuses to be asked about it.
  const asks = sessionId !== null && state !== 'closed'
  useEffect(() => {
    if (sessionId === null || !asks) return
    opening.current = true
    const stop = askOpenRequests(sessionId, ASK_OPEN_REQUESTS_AFTER_MS, (did) => {
      opening.current = !did
      if (inStretch.current) setAnswered(did)
    })
    return () => {
      opening.current = false
      stop()
    }
  }, [sessionId, asks])
  useEffect(() => {
    if (sessionId === null || !missing) return
    inStretch.current = true
    const stop = opening.current ? null : askOpenRequests(sessionId, ASK_OPEN_REQUESTS_AFTER_MS, setAnswered)
    return () => {
      inStretch.current = false
      stop?.()
      // The stretch is over: the next one is not unseen until main has answered again.
      setAnswered(null)
    }
  }, [sessionId, missing])
  return { ...requests, unseen: missing && answered === true, unread: missing && answered === false }
}
```

- Что делает: первый effect спрашивает main при открытии любой незакрытой Session, что бы у окна уже ни было. Второй спрашивает ещё раз, когда Session ждёт ответа, а карточки нет, и не дублирует вопрос, который уже идёт. `unseen` значит, что main ответил и запроса нет, `unread`, что main не ответил.
- Почему здесь: Ticket просит спрашивать один раз при каждом открытии и называет эти строки.
- Без него: окно, загруженное между двумя запросами, видит только поздний, и ранний ждёт вечно.
- Требование: [Что делаем](../issues/518-needs-you-and-allow-card.md#что-делаем)
- Риски и пробелы test-ов: на каждое открытие Session приходится один вызов main, даже когда открытых запросов нет.

## 9. Ключи, одинаковые после Masking

Code: `src/main/agent/session/masking.ts:423-429` · key lines: 426

```ts
    const used = new Set<string>()
    const alone = (key: string): string => {
      let name = key
      for (let count = 2; used.has(name); count++) name = `${key} (${count})`
      used.add(name)
      return name
    }
```

- Что делает: когда два ключа объекта после Masking читаются одинаково, второй получает ` (2)`. Карточка вопроса находит ответ по тексту, а если текст не один, по порядку.
- Почему здесь: Ticket называет этот случай среди подозрений: два вопроса делят один ключ ответа.
- Без него: второй ответ встаёт на место первого, и карточка показывает один и тот же ответ у обоих вопросов.
- Требование: [Что делаем](../issues/518-needs-you-and-allow-card.md#что-делаем)
- Риски и пробелы test-ов: варианты одного вопроса, одинаковые после Masking, по-прежнему не различить: выбор отклоняется, как раньше.

## 10. Скрытые символы в строке Needs you

Code: `src/shared/asks/asks.ts:374-378` · key lines: 377

```ts
function requestWords({ type, text, tool, words }: AskSourceRequest): Exclude<Draft['text'], string> {
  if (words !== undefined) return words
  if (type === 'question') return (mask) => mask(text)
  return (mask) => `${tool === undefined ? '' : `${visible(mask(tool))}: `}${visibleLines(mask(text))}`
}
```

- Что делает: сначала Masking, потом запись скрытых символов в виде `\u202E`. Вопрос остаётся текстом, как в своей карточке.
- Почему здесь: Ticket называет это место и форму из `src/main/notify.ts`. Порядок объяснён в комментарии: Masking знает значение таким, каким оно пришло.
- Без него: команда с U+202E читается в строке задом наперёд, а рядом, в карточке, она записана верно.
- Требование: [Что делаем](../issues/518-needs-you-and-allow-card.md#что-делаем)
- Риски и пробелы test-ов: не известны.

## 11. Что сознательно не меняли

- Autopilot не продолжает более старый Run, когда самый новый journal не читается: он читает строго, как и раньше.
- Варианты ответа, одинаковые после Masking, по-прежнему отклоняются.

## 12. Как проверено

- Все строки, кроме двух последних, о первом раунде.
- `types.sh` (все проекты TypeScript) и eslint на изменённых файлах: exit 0.
- 267 файлов test-ов, где назван изменённый файл или читается весь репозиторий: exit 1, 10489 прошли, 2 упали под нагрузкой (timeout 60 s в `e2e-no-spawn-on-load` и закрытие связи в `link-connections`). Оба файла отдельно: exit 0.
- Изменённые test-ы по десять раз: exit 0. Файл `permission-card.test.tsx` целиком десять раз не помещается в память worker-а, и с кодом main тоже; новые test-ы из него повторены по имени.
- `src` из main с новыми test-ами: 28 красных.
- 26 mutant-ов, все красные; для одного выжившего дописан test.
- Новая строка в Needs you и в чате просмотрена на картинках в обеих темах.
- Gate fast целиком не запускался. Собранное приложение, e2e и настоящая Linked machine не проверялись.
- После первого review: 100 файлов test-ов про Asks, journal и Autopilot и семь test-ов, читающих весь репозиторий: exit 0, 4101 прошли. Новый и изменённый файлы по десять раз, `types.sh` и eslint на изменённых файлах: exit 0.
- Ещё 10 mutant-ов на строках второго раунда, все красные; для одного выжившего дописана проверка.

## Проверить себя

### 1. Почему Autopilot читает journal-ы строго, а Needs you нет?
Ответ: Needs you только показывает, и без одного файла список полезнее, чем без всего. Autopilot действует: без самого нового journal-а он продолжил бы более старый Run.
Строки: `src/main/autopilot/journal.ts:294-306`

### 2. Почему подпись по `kind` не годится для всех кнопок?
Ответ: у Codex два варианта с одним `kind`, `Decline` и `Decline and stop the turn`. По `kind` обе кнопки стали бы `Deny`, а делают они разное. Поэтому целые слова worfy проходят как есть, а `kind` нужен только подписи с чужим словом.
Строки: `src/main/agent/client-events.ts:282-285`

### 3. Чем для человека отличаются `unseen` и `unread`?
Ответ: `unseen`: main ответил, но запроса у него нет, помогает только Interrupt. `unread`: main не ответил, окно спрашивает снова, и карточка ещё может появиться.
Строки: `src/renderer/session/open-requests.ts:91-125`
