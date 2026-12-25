# Code story — worfy-polish 455: Limits и Work track видят новый аккаунт сразу и считают долю по одному аккаунту

Kind: pr · Epic: worfy-polish · Ticket: 455 · PR: - · Language: ru

## 1. Что было не так

Индекс transcript-ов узнавал папки Claude Code один раз при старте, и Session нового аккаунта не попадали в Work track, Limits ledger и Run history до перезапуска worfy. Доля недели делила процент одного аккаунта на вес ответов со всех. Потеря cache в первом ответе периода не находилась, если разговор начался раньше.

- Требование: [Что происходит и что делаем](../issues/455-limits-read-a-new-account-and-count-one-account.md#что-происходит-и-что-делаем)

## 2. Список папок — перед каждым вопросом

Code: `src/main/usage/transcript-index/app-index.ts:56-70` · key lines: 59, 61, 65, 67, 68

```ts
  const foldersKnown = async (): Promise<void> => {
    let homes: string[]
    try {
      homes = await claudeHomes()
    } catch (error) {
      if (known) return
      throw error
    }
    known = true
    if (homes.join('\n') === start.homes?.join('\n')) return
    start.homes = homes
    running?.postMessage({ id: -1, method: 'homes', homes } satisfies IndexRequest)
    if (local !== null) setHomes(local, homes)
  }
  shared = askedAfter(foldersKnown, withFallback(worker.port, () => inThread((local = startIndex(start, tellTranscriptChange)))))
```

- Что делает: спрашивает список папок. Изменился — говорит его работающему worker-у или индексу в этом же thread-е и хранит для следующего старта worker-а.
- Почему здесь: файл назван в ticket-е: здесь список брали один раз.
- Без него: новый аккаунт был виден только после перезапуска worfy.
- Требование: [Что происходит и что делаем](../issues/455-limits-read-a-new-account-and-count-one-account.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: test идёт через настоящий worker и без него, с созданными папками. Настоящий второй аккаунт не подключался.

## 3. Новый список не стирает разобранное

Code: `src/main/usage/transcript-index/index.ts:130-138` · key lines: 131, 132, 134

```ts
  setHomes(homes: readonly string[]): void {
    if (homes.length === this.folders.length && homes.every((home, index) => home === this.folders[index])) return
    this.folders = [...homes]
    for (const [home, watcher] of [...this.watchers]) {
      if (homes.includes(home)) continue
      this.watchers.delete(home)
      watcher.close()
    }
  }
```

- Что делает: меняет список и закрывает watch ушедших папок. То, что известно о файлах, не трогает.
- Почему здесь: ticket называет эту папку и просит не перечитывать всё заново.
- Без него: пришлось бы создавать индекс заново: 405 разборов вместо 5 на созданном дереве в 300 Session.
- Требование: [Что происходит и что делаем](../issues/455-limits-read-a-new-account-and-count-one-account.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: разобранное из ушедшей папки остаётся в памяти до перезапуска worfy.

## 4. Законченный Run при новом списке

Code: `src/main/usage/run-reads.ts:246-255` · key lines: 248, 250, 251, 254

```ts
  private async overOthers(known: KeptAnswer, homes: readonly string[], source: RunSource, platform: NodeJS.Platform): Promise<RunTranscripts> {
    const before = await known.answer.catch(() => null)
    if (before === null || before.lost.length > 0) return this.compute(source, platform)
    const { root, waves } = source.run
    const sessions = new Set([...waves, ...before.turns].flatMap(({ session }) => session ?? []))
    const added = homes.filter((home) => known.homes?.includes(home) !== true)
    this.fs.begin?.()
    const copies = await Promise.all(added.flatMap((home) => [...sessions].map((session) => this.fs.stat(join(home, 'projects', projectDirName(root), `${session}.jsonl`)))))
    return copies.some((stamp) => stamp !== null) ? this.compute(source, platform) : before
  }
```

- Что делает: читает Run заново, если у какой-то Wave не было transcript-а или в новой папке есть копия Session этого Run-а. Иначе прежний ответ остаётся.
- Почему здесь: ответ о законченном Run-е хранится в этом файле, а Wave с подписью «transcript deleted» названа в ticket-е. Проверка копии нужна из-за ADR-0124, пункт 3 (ticket 453): Session читается из новейшего файла.
- Без него: Run, прочитанный до добавления аккаунта, оставался бы без transcript-а своей Wave или со старой копией.
- Требование: [Что происходит и что делаем](../issues/455-limits-read-a-new-account-and-count-one-account.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: Run, чей transcript удалён на самом деле, читается ещё раз при каждой смене списка. Старая копия в новой папке тоже даёт одно лишнее чтение.

## 5. Вес окна — из папок одного аккаунта

Code: `src/main/usage/ledger-view.ts:241-244` · key lines: 242

```ts
  const [windowRead, others] = await Promise.all([
    since === null ? Promise.resolve(null) : projectRead(question, { kind: 'month', start: iso(since) }, transcripts, null, question.homes),
    since === null ? Promise.resolve({ usage: [], unreadable: 0 }) : transcripts.others({ root, since: iso(since), exclude: question.exclude, ...(question.homes === undefined ? {} : { homes: question.homes }) }),
  ])
```

- Что делает: читает transcript-ы самого Project-а с начала окна только из папок `homes`, как и чужие.
- Почему здесь: файл и строка названы в ticket-е.
- Без него: ответы на прежнем аккаунте увеличивали вес, и доля каждой строки выходила меньше.
- Требование: [Что происходит и что делаем](../issues/455-limits-read-a-new-account-and-count-one-account.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: список потраченного показывает работу на всех аккаунтах, и сумма долей может быть больше процента аккаунта; это записано на странице.

## 6. Что было до периода

Code: `src/shared/usage/cache-loss.ts:95-104` · key lines: 97, 100, 101, 103

```ts
export function beforePeriod(records: Iterable<UsageRecord>, start: number): UsageRecord[] {
  const last = new Map<string, { previous: UsageRecord; writer: UsageRecord | undefined; refusal: UsageRecord | undefined }>()
  for (const record of inOrder([...records].filter((each) => each.ts < start))) {
    const key = conversationOf(record)
    const known = last.get(key)
    if (!record.limitsRefused) last.set(key, { previous: record, writer: wrote(record) ? record : known?.writer, refusal: undefined })
    else if (known !== undefined) known.refusal = record
  }
  return [...last.values()].flatMap(({ previous, writer, refusal }) => [...(writer === undefined || writer === previous ? [] : [writer]), previous, ...(refusal === undefined ? [] : [refusal])])
}
```

- Что делает: отдаёт по каждому разговору последний ответ до начала, последний ответ с записью в cache и отказ Limits после них.
- Почему здесь: правило потерь живёт в этом файле, и он назван в ticket-е. Одна функция служит периоду, Run-у и живым ответам Codex.
- Без него: первый ответ периода не с чем сравнить, и полная перезапись cache утром не считалась потерей.
- Требование: [Что происходит и что делаем](../issues/455-limits-read-a-new-account-and-count-one-account.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: разговор виден, только если его файл прочитан: файл без изменений в периоде ответов периода и не содержит.

## 7. Потеря ищется с ними, но в сумму они не входят

Code: `src/main/usage/ledger-view.ts:305-305` · key lines: 305

```ts
  let losses = lossesOf([...earlier, ...responses], marksFor).filter((loss) => loss.record.ts >= bounds.start && loss.record.ts < bounds.end)
```

- Что делает: ищет потери по прежним ответам и ответам периода вместе, потом оставляет потери внутри периода.
- Почему здесь: файл назван в ticket-е.
- Без него: прежние ответы не дошли бы до поиска.
- Требование: [Что происходит и что делаем](../issues/455-limits-read-a-new-account-and-count-one-account.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: `earlier` идёт отдельным полем и не попадает в `responses`, из которых считаются суммы; test-ы сверяют сумму дня и сумму Run-а.

## 8. Что сознательно не меняли

Работа Project-а на прежнем аккаунте остаётся в списке потраченного. Список папок для уборки таблиц Masking по-прежнему берётся один раз при старте.

- Требование: [Что происходит и что делаем](../issues/455-limits-read-a-new-account-and-count-one-account.md#что-происходит-и-что-делаем)

## 9. Как проверено

- `node scripts/vitest-electron.mjs` на изменённых test-ах и соседних файлах модулей: exit 0, 248 test-ов; 7 test-ов трёх пунктов красные без исправления.
- `pnpm typecheck`: exit 0; eslint на изменённых файлах: exit 0. 29 mutant-ов красные, после review ещё 7.
- Созданное дерево, 300 Session: первый вопрос 1367 мс, после новой папки 186 мс и 5 разборов.

- Требование: [Готово, когда](../issues/455-limits-read-a-new-account-and-count-one-account.md#готово-когда)

## Проверить себя

### 1. Чтение списка папок упало, когда индекс уже работает. Что получит вопрос?
Ответ: ответ по прежнему списку. Ошибкой закончится только вопрос, до которого список не прочитался ни разу.
Строки: `src/main/usage/transcript-index/app-index.ts:58-63`

### 2. Почему законченный Run не читается заново при каждой смене списка папок?
Ответ: если transcript нашёлся у каждой Wave и в новой папке нет копии Session этого Run-а, она ничего в ответе не меняет.
Строки: `src/main/usage/run-reads.ts:247-254`

### 3. Почему, кроме последнего ответа до периода, нужен ещё и последний ответ с записью в cache?
Ответ: срок жизни cache известен по записи. Если последний ответ только читал cache, без записи раньше него срок не узнать.
Строки: `src/shared/usage/cache-loss.ts:97-103`
