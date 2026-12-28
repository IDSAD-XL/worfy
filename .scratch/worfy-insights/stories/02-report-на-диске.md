# Code story — worfy-insights 02: Report на диске: схема, fingerprint, очистка, outbox

Kind: pr · Epic: worfy-insights · Ticket: 02 · PR: - · Language: ru

## 1. Что было не так

worfy пишет свои ошибки в `app.log` (Ticket 01), но собрать из них то, что можно показать разработчику, было нечем: в log-е лежат пути, имена Project-ов и
иногда слова человека. Теперь за день складывается один файл Report, и всё чужое убирается до записи на диск. По сети ничего не уходит.

- Требование: [Что получает человек](../issues/02-report-на-диске.md#что-получает-человек)

## 2. Когда сбор вообще включён

Code: `src/main/insights/index.ts:37-41` · key lines: 39, 40

```ts
export function insightsEnabled({ packaged, version }: InsightsBuild, env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  const address = URL.parse(env.WORFY_INSIGHTS_URL?.trim() ?? '')
  if (address === null || !/^https?:$/.test(address.protocol)) return false
  return (packaged && !isDirtyBuild(version)) || ['localhost', '127.0.0.1', '[::1]'].includes(address.hostname)
}
```

- Что делает: разрешает сбор только при адресе `http` или `https`; dev-запуску и сборке с незакоммиченными правками — только при адресе этого же компьютера.
- Почему здесь: функция `insightsEnabled()` названа в Ticket-е; Ticket 05 положит сюда адрес из кода.
- Без него: сбор шёл бы у всех, хотя отправлять пока некуда, а ошибки недописанного кода попадали бы в общий счёт.
- Требование: [6. Запуск](../issues/02-report-на-диске.md#6-запуск)
- Риски и пробелы test-ов: в настоящем приложении с адресом сбор не запускали; test подменяет Electron.

## 3. Одна запись log-а: сначала очистка, потом счёт

Code: `src/main/insights/collect.ts:250-263` · key lines: 254, 255, 257, 261

```ts
  private count({ record, count, firstBuild }: Waiting, cleaner: Cleaner): void {
    let error: ErrorIdentity
    let example: string
    try {
      const { text, key } = cleaner.clean(behindLabel(record))
      error = logError(record.label, text, key)
      example = `[${record.label}] ${text.split('\n', 1)[0] ?? ''}`
    } catch {
      this.sayOnce('an error was left out of the report: its text could not be cleaned')
      return
    }
    this.add(this.today(record.at), error, { count, firstBuild, lastBuild: numberOfBuild(record.build), at: record.at, example })
  }

```

- Что делает: чистит запись и считает её; то, что очистить не удалось, пропускает и говорит об этом в log без текста.
- Почему здесь: это единственное место, где текст строки log-а попадает в счёт дня, а счёт дня пишется на диск.
- Без него: сбой очистки записал бы на диск сырой текст.
- Требование: [4. Очистка](../issues/02-report-на-диске.md#4-очистка)
- Риски и пробелы test-ов: сбой показан подменой `clean`: настоящего текста, на котором очистка падает, не нашлось.

## 4. Что убирает очистка

Code: `src/main/insights/clean.ts:386-393` · key lines: 387, 389, 390, 391, 392

```ts
  private hidden(text: string, job: Job): string {
    const quotes = quoted(text, job)
    const rest = without(text, quotes)
    const names = byName(rest, this.names, job)
    const hiding = job === 'text' ? names : names.filter(({ start, end }) => !WORFY_WORDS.has(rest.slice(start, end).toLowerCase()))
    const values = [...quotes, ...hiding, ...byMasking(rest), ...byPattern(rest), ...byPath(rest, this.folder, names), ...byHash(rest, names)]
    return replaced(text, united(values), ({ tag }) => tag)
  }
```

- Что делает: собирает места, которые нашли цитаты, имена, Masking, образцы секретов и адресов и пути, и заменяет их одним разом. Вызывается дважды: `text` — то, что увидит разработчик, `key` — то, из чего считается fingerprint; в `key` имя из слов самого worfy остаётся.
- Почему здесь: файл назван в Ticket-е. Каждое правило смотрит в исходный текст, поэтому одно не режет значение другого: своё слово «Voigt» не отрезает начало ветки `voigt-payroll-export`.
- Без него: в Report ушли бы имя клиента, ветка или начало ключа, который обрезал предел записи.
- Требование: [4. Очистка](../issues/02-report-на-диске.md#4-очистка)
- Риски и пробелы test-ов: английские слова человека без кавычек, не совпавшие ни с одним именем, останутся; это сказано в «Итог» и в ADR-0130.

## 5. Имена, которые не удалось узнать

Code: `src/main/insights/names.ts:86-89` · key lines: 87, 89

```ts
    const refs = yield { folder, args: ['for-each-ref', '--format=%(refname)', 'refs/heads', 'refs/remotes'] }
    if (refs.code === 128 && /not a git repository/i.test(refs.stderr)) return false
    // The error names no Project: it goes to the log, and the log is read here again.
    if (refs.code !== 0) throw new Error('git did not name the branches of a Project')
```

- Что делает: спрашивает у git ветки; папка без репозитория — не ошибка, любой другой отказ прерывает чтение имён.
- Почему здесь: ветки есть только в git, а Ticket требует их скрыть.
- Без него: при сбое git список веток был бы пустым, и их имена прошли бы в Report как обычные слова.
- Требование: [4. Очистка](../issues/02-report-на-диске.md#4-очистка)
- Риски и пробелы test-ов: если git не отвечает по одному Project-у долго, строк log-а в Report-ах не будет вовсе; остановки, процессы и блоки main thread считаются.

## 6. Одна ошибка на двух компьютерах

Code: `src/shared/insights/fingerprint.ts:138-145` · key lines: 140, 141, 144

```ts
export function logError(label: string, text: string, key = text): ErrorIdentity {
  const template = templateOf(text)
  const functions = worfyFunctions(key)
  if (functions.length === 0) return { kind: 'log', label, template, functions, key: [label, keyWords(key)] }
  const lines = key.split('\n')
  const head = lines.slice(0, lines.findIndex((line) => ANY_FRAME.test(line))).join('\n')
  return { kind: 'exception', label, template, functions, key: [label, ERROR_TYPE.exec(head)?.[1] ?? 'Error', ...functions] }
}
```

- Что делает: для исключения берёт метку, тип и функции worfy без номера, который дописал bundler, для строки — метку и слова самого worfy; любое чужое значение — один знак `*`.
- Почему здесь: правила перечислены в Ticket-е таблицей; файл общий с сервером, поэтому без `node:crypto`.
- Без него: одна ошибка у двух людей выглядела бы как две, и сервер не увидел бы, что она общая.
- Требование: [2. Fingerprint](../issues/02-report-на-диске.md#2-fingerprint)
- Риски и пробелы test-ов: имена функций держатся на выключенном `minify`: test смотрит конфигурацию сборки, а не готовый файл.

## 7. Конец дня

Code: `src/main/insights/collect.ts:302-311` · key lines: 307, 308, 309

```ts
    const yesterday = dayOf(this.now() - DAY_MS)
    for (const day of over) {
      if (this.stopped) return
      // Errors of that day still wait for the names: it stays open for one more day at most.
      const wait = [...this.waiting].filter(([, { record }]) => dayOf(record.at) === day.day)
      if (wait.length > 0 && day.day >= yesterday) continue
      for (const [key] of wait) this.waiting.delete(key)
      await this.close(day, cleaner, wanted)
    }
    if (!this.stopped) this.save()
```

- Что делает: закрывает прошедшие дни. День, чьи записи ждут имён, остаётся открытым ещё на сутки, потом эти записи отбрасываются.
- Почему здесь: закрытие при первой проверке после полуночи UTC или при старте требует Ticket.
- Без него: или записи терялись бы при первом сбое git, или Report ждал бы их без срока.
- Требование: [3. Сборщик](../issues/02-report-на-диске.md#3-сборщик)
- Риски и пробелы test-ов: часы, ушедшие назад больше чем на день, проверены только до следующей записи.

## 8. Выход из worfy

Code: `src/main/insights/collect.ts:174-194` · key lines: 179, 182, 183, 186, 194

```ts
  stop(): void {
    if (this.stopped) return
    this.stopped = true
    clearTimeout(this.timer)
    // What is counted already, before git is asked: the system may end worfy while it answers.
    this.save()
    if (this.waiting.size === 0) return
    try {
      const cleaner = this.cleaner(this.options.namesNow())
      const until = performance.now() + CLEAN_AT_QUIT_MS
      for (const waits of this.waiting.values()) {
        if (performance.now() > until) {
          this.sayOnce('some errors of the last minute are not in the report: there was no time to clean them')
          break
        }
        this.count(waits, cleaner)
      }
    } catch (error) {
      this.sayOnce(`errors of the last minute are not in the report: ${reasonOf(error)}`)
    }
    this.save()
```

- Что делает: пишет то, что уже посчитано, спрашивает у git имена, даёт очистке секунду и пишет ещё раз. Что не успело, не попадает в счёт, и об этом есть строка в log-е.
- Почему здесь: запись при `will-quit` требует Ticket; секунда идёт после ответа git, иначе медленный git съедал бы её целиком.
- Без него: последняя минута терялась бы молча, а если система убила worfy раньше ответа git — и весь счёт с последней записи.
- Требование: [3. Сборщик](../issues/02-report-на-диске.md#3-сборщик)
- Риски и пробелы test-ов: время в test-е двигает сам test; настоящий выход приложения не запускали.

## 9. Report больше 64 KB

Code: `src/main/insights/outbox.ts:37-48` · key lines: 42, 45, 46

```ts
export function fitted(report: OutboxReport, max = REPORT_BYTES_MAX): OutboxReport {
  let errors = [...report.errors].sort((a, b) => b.count - a.count)
  const size = (): number => bytesOf({ ...report, errors })
  for (let index = errors.length - 1; index >= 0 && size() > max; index -= 1) {
    const group = { ...errors[index]! }
    delete group.context
    errors[index] = group
  }
  for (let index = errors.length - 1; index >= 0 && size() > max; index -= 1) errors[index] = { ...errors[index]!, examples: [] }
  while (errors.length > 0 && size() > max) errors = errors.slice(0, -1)
  return { ...report, errors }
}
```

- Что делает: убирает сначала строки log-а, затем примеры, затем целые группы, каждый раз начиная с самой редкой ошибки.
- Почему здесь: порядок назван в Ticket-е.
- Без него: сервер отказал бы слишком большому файлу, и пропал бы весь день.
- Требование: [5. outbox/](../issues/02-report-на-диске.md#5-outbox)
- Риски и пробелы test-ов: место под `install` — 64 байта с запасом; саму отправку пишет Ticket 05.

## 10. Что сознательно не меняли

- `src/main/autopilot/journal.ts`: подписка на его строки уже была.
- `usage` и `code` в Report-е пустые: их наполняет Ticket 03.
- Имя этой Machine в Link и его сертификат не читаются; имена и адреса Linked machines берутся как имена, которые надо скрыть.
- Не прочитанный workflow не считается отказом: worfy читает его только у открытых Project-ов. Вместо него берутся имена папок `.scratch/`.

## 11. Как проверено

- 250 test-ов пяти новых файлов — exit 0, и ещё раз с `--repeats 9`; проверка типов и `pnpm lint` — exit 0; 152 mutant-а, из них 66 в очистке: красные все, кроме одного равнозначного.
- Не запускались: полный `pnpm test`, e2e, Windows и настоящее приложение с адресом.

## Проверить себя

1. Почему очистка возвращает два текста, а не один?
   - Ответ: в тексте при сомнении скрывается больше, имя — и внутри слова; ключ должен совпасть у всех, поэтому Project с именем `session` не меняет в нём слов самого worfy. Один текст не может и то и другое.
   - Строки: `src/main/insights/clean.ts:386-393`
2. Что будет со строками log-а, если git не назвал ветки одного Project-а?
   - Ответ: они ждут в памяти имён, но не дольше следующего дня, и потом отбрасываются; на диск их текст не попадает.
   - Строки: `src/main/insights/collect.ts:302-311`
3. Почему при сбое очистки запись пропускается, а не записывается с пометкой?
   - Ответ: если очистка упала, неизвестно, что в тексте осталось чужого; сырой текст на диске показали бы и отправили бы вместе с Report-ом.
   - Строки: `src/main/insights/collect.ts:250-263`
