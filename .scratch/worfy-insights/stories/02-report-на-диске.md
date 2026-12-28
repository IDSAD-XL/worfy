# Code story — worfy-insights 02: Report на диске: схема, fingerprint, очистка, outbox

Kind: pr · Epic: worfy-insights · Ticket: 02 · PR: - · Language: ru

## 1. Что было не так

worfy пишет свои ошибки в `app.log` (Ticket 01), но собрать из них то, что можно показать разработчику, было нечем: в log-е лежат пути, имена Project-ов и
иногда слова человека. Теперь за день складывается один файл Report, и всё чужое убирается до записи на диск. По сети ничего не уходит.

- Требование: [Что получает человек](../issues/02-report-на-диске.md#что-получает-человек)

## 2. Когда сбор вообще включён

Code: `src/main/insights/index.ts:36-40` · key lines: 38, 39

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

Code: `src/main/insights/collect.ts:229-243` · key lines: 234, 236, 238, 242

```ts
  private count({ record, count, firstBuild }: Waiting, names: PrivateNames, cleaner = this.cleaner(names, dayOf(record.at))): void {
    let shown: ErrorIdentity
    let keyed: ErrorIdentity
    let example: string
    try {
      const { text, key } = cleaner.clean(record.text)
      shown = logError(record.label, text)
      keyed = key === text ? shown : logError(record.label, key)
      example = text.split('\n', 1)[0] ?? ''
    } catch {
      this.sayOnce('an error was left out of the report: its text could not be cleaned')
      return
    }
    this.add(this.today(record.at), shown, { count, firstBuild, lastBuild: numberOfBuild(record.build), at: record.at, example }, fingerprintOf(keyed, sha256))
  }
```

- Что делает: чистит запись и считает её; то, что очистить не удалось, пропускает и говорит об этом в log без текста.
- Почему здесь: это единственное место, где текст строки log-а попадает в счёт дня, а счёт дня пишется на диск.
- Без него: сбой очистки записал бы на диск сырой текст.
- Требование: [4. Очистка](../issues/02-report-на-диске.md#4-очистка)
- Риски и пробелы test-ов: сбой показан подменой `clean`: настоящего текста, на котором очистка падает, не нашлось.

## 4. Что убирает очистка

Code: `src/main/insights/clean.ts:375-405` · key lines: 381, 386, 390, 396, 403, 404

```ts
  clean(text: string): Cleaned {
    const places: string[] = []
    const visible = text
      .normalize('NFC')
      .replace(ESCAPE_CODES, '')
      .replace(INVISIBLE, '')
      .replace(this.ownCode, (whole, place: string) => {
        if (place.includes('..') || places.length === PLACES_MAX) return whole
        return String.fromCharCode(PLACE + places.push(place.replaceAll('\\', '/')) - 1)
      })
      .replace(LINKED_MACHINE, '$1(<machine>)')
    const masked = maskText(hideEscapedQuotes(visible), { ...exactlyCategories(CATEGORIES), ownWords: this.known.ownWords }, this.table).text
    let own = masked
      .replace(PEM, '<secret>')
      .replace(CREDENTIAL, '$1 <secret>')
      .replace(NAMED_SECRET, '$1<secret>')
      .replace(KEY_START, '<secret>')
      .replace(URL_, '<url>')
      .replace(EMAIL, '<email>')
      .replace(IP_OF_COLONS, '<ip>')
    // One word in place of a folder with spaces in it: the rest of the path is found from there.
    if (this.folders !== null) own = own.replace(this.folders, '/_')
    // Thousands of branches: only the names that stand in the text at all make a pattern.
    const plain = plainName(own)
    const found = this.names.filter((name) => plain.includes(name.plain))
    const inside = this.hideNames(own, found, true)
    const whole = this.hideNames(own, found, false)
    const back = (cleaned: string): string => cleaned.replace(PLACES, (place) => places[place.charCodeAt(0) - PLACE] ?? '')
    const cleaned = back(hideRest(inside))
    return { text: cleaned, key: whole === inside ? cleaned : back(hideRest(whole)) }
  }
```

- Что делает: по порядку: оставляет места в коде worfy, закрывает известное Masking, затем обрезанные секреты и адреса, папки человека, имена, пути, цитаты и слова не латиницей. Возвращает два текста: для Report-а и для fingerprint-а.
- Почему здесь: файл и порядок названы в Ticket-е. Свои места в коде вынуты до Masking, потому что после замены папки путь уже не узнать.
- Без него: в Report ушли бы имя клиента, ветка или начало ключа, который обрезал предел записи.
- Требование: [4. Очистка](../issues/02-report-на-диске.md#4-очистка)
- Риски и пробелы test-ов: английские слова человека без кавычек, не совпавшие ни с одним именем, останутся; это сказано в «Итог» и в ADR-0130.

## 5. Имена, которые не удалось узнать

Code: `src/main/insights/names.ts:77-80` · key lines: 78, 80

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

Code: `src/shared/insights/fingerprint.ts:143-151` · key lines: 147, 150

```ts
export function logError(label: string, text: string): ErrorIdentity {
  const said = text.startsWith(`[${label}]`) ? text.slice(label.length + 2).trimStart() : text
  const template = templateOf(said)
  const functions = worfyFunctions(said)
  if (functions.length === 0) return { kind: 'log', label, template, functions, key: [label, template] }
  const lines = said.split('\n')
  const head = lines.slice(0, lines.findIndex((line) => ANY_FRAME.test(line))).join('\n')
  return { kind: 'exception', label, template, functions, key: [label, ERROR_TYPE.exec(head)?.[1] ?? 'Error', ...functions] }
}
```

- Что делает: для исключения берёт метку, тип и функции worfy, для строки — метку и шаблон.
- Почему здесь: правила перечислены в Ticket-е таблицей; файл общий с сервером, поэтому без `node:crypto`.
- Без него: одна ошибка у двух людей выглядела бы как две, и сервер не увидел бы, что она общая.
- Требование: [2. Fingerprint](../issues/02-report-на-диске.md#2-fingerprint)
- Риски и пробелы test-ов: имена функций держатся на выключенном `minify`: test смотрит конфигурацию сборки, а не готовый файл.

## 7. Конец дня

Code: `src/main/insights/collect.ts:281-290` · key lines: 286, 287, 288

```ts
    const yesterday = dayOf(this.now() - 24 * 60 * WRITE_EVERY_MS)
    for (const day of over) {
      if (this.stopped) return
      // Errors of that day still wait for the names: it stays open for one more day at most.
      const wait = [...this.waiting].filter(([, { record }]) => dayOf(record.at) === day.day)
      if (wait.length > 0 && day.day >= yesterday) continue
      for (const [key] of wait) this.waiting.delete(key)
      await this.close(day, names, wanted)
    }
    if (!this.stopped) this.save()
```

- Что делает: закрывает прошедшие дни. День, чьи записи ждут имён, остаётся открытым ещё на сутки, потом эти записи отбрасываются.
- Почему здесь: закрытие при первой проверке после полуночи UTC или при старте требует Ticket.
- Без него: или записи терялись бы при первом сбое git, или Report ждал бы их без срока.
- Требование: [3. Сборщик](../issues/02-report-на-диске.md#3-сборщик)
- Риски и пробелы test-ов: смена часов назад в test-ах не проверена.

## 8. Report больше 64 KB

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

## 9. Что сознательно не меняли

- `src/main/autopilot/journal.ts`: подписка на его строки уже была.
- `usage` и `code` в Report-е пустые: их наполняет Ticket 03.
- Имя Machine и сертификат Link не читаются; имя Linked machine скрывается по месту в строке.

## 10. Как проверено

- 197 test-ов пяти новых файлов — exit 0; проверка типов и eslint изменённых файлов — exit 0; 102 mutant-а, все красные, из них 50 в очистке.
- Не запускались: полный `pnpm test`, e2e, Windows и настоящее приложение с адресом.

## Проверить себя

1. Почему очистка возвращает два текста, а не один?
   - Ответ: в Report имя заменяется и внутри слова, а для fingerprint-а — только целиком; иначе короткое имя человека меняло бы обычные слова, и та же ошибка получала бы у него другой fingerprint.
   - Строки: `src/main/insights/clean.ts:375-405`
2. Что будет со строками log-а, если git не назвал ветки одного Project-а?
   - Ответ: они ждут в памяти имён, но не дольше следующего дня, и потом отбрасываются; на диск их текст не попадает.
   - Строки: `src/main/insights/collect.ts:281-290`
3. Почему при сбое очистки запись пропускается, а не записывается с пометкой?
   - Ответ: если очистка упала, неизвестно, что в тексте осталось чужого; сырой текст на диске показали бы и отправили бы вместе с Report-ом.
   - Строки: `src/main/insights/collect.ts:229-243`
