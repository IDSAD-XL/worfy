# Code story — worfy-insights 05: Banner, switch и отправка Report

Kind: pr · Epic: worfy-insights · Ticket: 05 · PR: - · Language: ru

## 1. Что было не так

Report-ы (Ticket-ы 02 и 03) копились в `insights/outbox/`, а сервер (Ticket 04) ждал их и не получал: отправлять было нечем. Человеку никто не говорил, что
worfy считает, и выключить счёт было нельзя.

- Требование: [Что получает человек](../issues/05-banner-switch-и-отправка.md#что-получает-человек)

## 2. Что решает, считать ли и отправлять ли

Code: `src/main/insights/service.ts:219-221` · key lines: 220

```ts
  private runs(): boolean {
    return !this.ended && this.told() && this.isOn() && !this.stopped()
  }
```

- Что делает: счёт и отправка идут, только если worfy работает, человек предупреждён, switch включён (и отказа человека нет) и сервер не попросил эту сборку остановиться.
- Почему здесь: один и тот же ответ нужен и сборщику, и отправке; Ticket требует выход «до любой сети, регистрации тоже нет».
- Без него: регистрация ушла бы раньше предупреждения.
- Требование: [2. Отправка](../issues/05-banner-switch-и-отправка.md#2-отправка)
- Риски и пробелы test-ов: четвёртое условие, адрес, проверено раньше: без него этого объекта просто нет.

## 3. Отказ переживает файл настроек

Code: `src/main/insights/service.ts:238-248` · key lines: 239, 242, 244

```ts
  private refuse(): void {
    if (this.notice.refused === true && this.written) return
    const refusal: Notice = { v: 1, groups: this.notice.groups, refused: true }
    try {
      this.write(refusal)
    } catch (error) {
      this.notice = refusal
      this.written = false
      this.warn(`that the reports are off could not be written beside them: ${reasonOf(error)}`)
    }
  }
```

- Что делает: пишет отказ человека в `notice.json`, рядом с Report-ами; диск не принял — помнит до конца этого запуска.
- Почему здесь: настройка по умолчанию включена, поэтому потерянный `app-settings.json` выглядел бы как согласие.
- Без него: worfy молча начал бы снова считать и отправлять после того, как человек выключил switch.
- Требование: [4. Settings → Diagnostics](../issues/05-banner-switch-и-отправка.md#4-settings--diagnostics)
- Риски и пробелы test-ов: снимает отказ только `turn(true)`, то есть нажатый switch; Assistant-у этот канал закрыт. Если потеряны оба файла, notice покажут снова.

## 4. Предупреждение удаляет собранное до него

Code: `src/main/insights/service.ts:170-176` · key lines: 173, 174

```ts
  tell(): void {
    if (this.told() || !this.isOn()) return
    // First: what was counted before the notice never goes, however worfy ends here.
    this.forget()
    this.write({ v: 1, groups: [...NOTICE_GROUPS] })
    this.update()
  }
```

- Что делает: удаляет счёт дня, список влитых PR и `outbox/`, потом записывает имена групп данных, о которых сказано.
- Почему здесь: порядок нарочный: если worfy упадёт между двумя строками, предупреждение покажут ещё раз, а собранное раньше уже не уйдёт.
- Без него: в первый Report попал бы день, о счёте которого человек не знал.
- Требование: [3. Banner](../issues/05-banner-switch-и-отправка.md#3-banner)
- Риски и пробелы test-ов: эта сборка до предупреждения не считает ничего; удаление нужно для файлов прежних сборок.

## 5. Новое поле не проходит без своей фразы

Code: `src/shared/insights/notice.ts:16-31` · key lines: 16, 18

```ts
export type GroupsOf<T> = Readonly<Record<keyof T, NoticeGroup>>

export const REPORT_GROUPS: GroupsOf<Report> = {
  v: 'about',
  id: 'about',
  install: 'about',
  day: 'about',
  app: 'about',
  errors: 'errors',
  unlabelled: 'errors',
  usage: 'usage',
  code: 'code',
}

/** Which of Claude Code and Codex are here is told as the system is. */
export const APP_GROUPS: GroupsOf<Report['app']> = { build: 'about', version: 'about', platform: 'about', osMajor: 'about', arch: 'about', vendors: 'about' }
```

- Что делает: у каждого поля Report-а названа группа; тип требует строку на каждое поле, а таблица фраз — строку на каждую группу.
- Почему здесь: файл назван в Ticket-е: таблица «группа полей схемы → фраза».
- Без него: новое поле схемы уходило бы молча.
- Требование: [3. Banner](../issues/05-banner-switch-и-отправка.md#3-banner)
- Риски и пробелы test-ов: новое поле, приписанное к старой группе, предупреждение не вернёт. Поля внутри `code`, нового Feature и нового Vendor-а таблицы не видят: об этом сказано в комментарии файла.

## 6. Одно окно из нескольких

Code: `src/main/ipc/insights.ts:24-38` · key lines: 34

```ts
    defineHandler(insightsTell, (asks, { event }) => {
      const client = clientOf(event)
      if (!asks) {
        if (teller !== client) return false
        teller = null
        // One that came in front meanwhile asked too early.
        insights()?.announce()
        return false
      }
      if (client === undefined || insights()?.state().toTell !== true) return false
      if (teller !== null && teller !== client && !teller.isDestroyed()) return false
      follow(client)
      teller = client
      return true
    }),
```

- Что делает: первое окно на переднем плане, которое спросило, получает право показать notice; остальным отказано, пока оно живо и не отдало его, уйдя назад.
- Почему здесь: между окнами судит main: Ticket требует, чтобы из двух окон показывало одно.
- Без него: notice стоял бы в каждом окне.
- Требование: [3. Banner](../issues/05-banner-switch-и-отправка.md#3-banner)
- Риски и пробелы test-ов: если окно закрыли, другое получит notice, когда выйдет на передний план; если оно отдало notice само, остальные слышат об этом сразу.

## 7. Куда можно отправлять

Code: `src/main/insights/address.ts:23-29` · key lines: 27, 28

```ts
export function insightsAddress({ packaged, version }: InsightsBuild, text: string): URL | null {
  const address = URL.parse(text.trim())
  if (address === null || address.username !== '' || address.password !== '') return null
  const here = HERE.has(address.hostname)
  if (address.protocol !== 'https:' && !(address.protocol === 'http:' && here)) return null
  return here || (packaged && OF_A_COMMIT.test(version)) ? address : null
}
```

- Что делает: принимает `https:`, а `http:` — только для этого же компьютера; dev-запуск, сборка с незакоммиченными изменениями и сборка без commit-а в версии шлют только на него.
- Почему здесь: место и оба правила названы в Ticket-е.
- Без него: Report с опечаткой в адресе ушёл бы открытым текстом.
- Требование: [1. Адрес](../issues/05-banner-switch-и-отправка.md#1-адрес)
- Риски и пробелы test-ов: сама константа пустая; её заполнит отдельный PR.

## 8. Тексты чистятся ещё раз перед отправкой

Code: `src/main/insights/send.ts:160-192` · key lines: 178, 182, 185, 190

```ts
  private async read(file: string, day: string, cleaner: () => Promise<Cleaner>): Promise<{ report: OutboxReport; withoutTexts: boolean } | null> {
    let text: string
    let written: number
    try {
      text = readFileSync(file, 'utf8')
      written = statSync(file).mtimeMs
    } catch (error) {
      this.sayOnce(`the report of ${day} could not be read: ${reasonOf(error)}`)
      return null
    }
    let report: OutboxReport
    try {
      report = outboxReportSchema.parse(JSON.parse(text))
    } catch {
      this.options.warn(`the report of ${day} was deleted: it does not have the form the server takes`)
      removeFile(file)
      return null
    }
    if (!report.errors.some((group) => hasTexts(group))) return { report, withoutTexts: false }
    try {
      const cleaned = cleanedAgain(report, await cleaner())
      // The size comes last, for a tag may be longer than a name.
      return { report: fitted(this.options.withoutConnectors(cleaned)), withoutTexts: false }
    } catch (error) {
      // Either way of the clock: it may have been set back.
      if (Math.abs(this.options.now() - written) < TEXTS_WAIT_MS) {
        this.sayOnce(`the reports wait: ${reasonOf(error)}`)
        return null
      }
      this.sayOnce(`the report of ${day} goes without the texts of its errors: ${reasonOf(error)}`)
      return { report: { ...report, errors: report.errors.map(withoutTexts) }, withoutTexts: true }
    }
  }
```

- Что делает: чистит тексты именами, известными сейчас, прячет имена connector-ов и только потом укорачивает Report до предела сервера. Имена не прочитались — ждёт до суток, потом отдаёт Report без текстов.
- Почему здесь: файл мог ждать дни, а Project добавили вчера; в notice сказано, что имена убраны.
- Без него: имя, которое стало известно после подсчёта, ушло бы целиком; без срока один Project со сломанным git остановил бы все Report-ы навсегда.
- Требование: [2. Отправка](../issues/05-banner-switch-и-отправка.md#2-отправка)
- Риски и пробелы test-ов: имена connector-ов пока пусты: одну строку в `index.ts` меняет сборка пачки вместе с `worfy-polish/586`. Сутки считаются от времени записи файла, поэтому перезапуск их не продлевает.

## 9. Один Report: отправить, понять ответ, убрать файл

Code: `src/main/insights/send.ts:120-157` · key lines: 128, 122, 136, 149

```ts
  private async sendFile(file: string, day: string, cleaner: () => Promise<Cleaner>, signal: AbortSignal): Promise<boolean> {
    const ready = await this.read(file, day, cleaner)
    if (signal.aborted) return false
    if (ready === null) return true
    const { report, withoutTexts } = ready
    let install = readInstall(this.options.folder) ?? this.install ?? (await this.register(signal))
    if (install === null) return false
    let sent = await this.post('/v1/report', bodyOf(report, install), signal, install.token)
    if (sent?.status === 401 && !signal.aborted && !this.registeredToday()) {
      this.install = undefined
      removeFile(join(this.options.folder, INSTALL_FILE))
      install = await this.register(signal)
      if (install === null) return false
      sent = await this.post('/v1/report', bodyOf(report, install), signal, install.token)
    }
    if (signal.aborted) return false
    if (sent?.status === 400 || sent?.status === 413) {
      this.options.warn(`the server refused the report of ${day} with ${sent.status}: it was deleted, for sending it again would not help`)
      removeFile(file)
      this.note({ refused: { day, status: sent.status } })
      return true
    }
    const answer = sent?.status === 200 ? answerReadSchema.safeParse(sent.value) : undefined
    if (answer?.success !== true) {
      this.wait(sent)
      return false
    }
    const { folder, now, build } = this.options
    try {
      writePrivateText(join(folder, SENT_FOLDER), LAST_FILE, bodyOf(report, install))
      writePrivate(folder, ANSWERS_FILE, answersSchema, { v: 1, at: new Date(now()).toISOString(), build, answer: answer.data })
      if (this.refused() !== null || this.withoutTexts() !== withoutTexts) this.note({ refused: null, withoutTexts })
    } finally {
      // The server has it, whatever the disk says of the two files.
      removeFile(file)
    }
    return answer.data.stop !== true
  }
```

- Что делает: регистрируется, если ещё не зарегистрирован, отправляет файл и поступает по таблице ответов; принятое тело записывает байт в байт.
- Почему здесь: файл и таблица ответов названы в Ticket-е.
- Без него: файлы лежали бы в `outbox/` до своих 14 дней.
- Требование: [2. Отправка](../issues/05-banner-switch-и-отправка.md#2-отправка)
- Риски и пробелы test-ов: после обрыва не пишется ни одного файла, но если сервер успел принять запрос, Report у него уже есть.

## 10. Счёт с момента включения

Code: `src/main/insights/collect.ts:522-532` · key lines: 526

```ts
  private addProcessGone(day: CountedDay, log: string): void {
    for (const line of log.split(/\r?\n/)) {
      const gone = parseProcessGoneLine(line)
      const at = gone === null ? NaN : Date.parse(gone.time)
      if (gone === null || Number.isNaN(at) || at < day.since || dayOf(at) !== day.day || !WORD_OF_ELECTRON.test(gone.process) || !WORD_OF_ELECTRON.test(gone.reason)) continue
      const identity = processGone(gone.process, gone.reason)
      const build = gone.build === undefined ? day.lastBuild : numberOfBuild(gone.build)
      const example = `${gone.process}: ${gone.reason}, exit code ${gone.exitCode ?? 'unknown'}`
      if (identity !== null) this.add(day, identity, { count: 1, firstBuild: build, lastBuild: build, example })
    }
  }
```

- Что делает: пропускает записи log-а, сделанные до того, как начался счёт этого дня.
- Почему здесь: эти log-и пишутся всегда, а читаются при закрытии дня; в Ticket-е сказано «Включение начинает новый день».
- Без него: после включения в Report вошли бы ошибки того времени, когда switch был выключен.
- Требование: [4. Settings → Diagnostics](../issues/05-banner-switch-и-отправка.md#4-settings--diagnostics)
- Риски и пробелы test-ов: то же правило стоит у блокировок главного потока и у влитых PR. Строки log-а вокруг ошибки берутся только из записей этого запуска.

## 11. Что сознательно не меняли

- `INSIGHTS_URL` пустая: у друзей нет ни notice-а, ни счёта, ни отправки.
- В `src/main/insights/clean.ts` только два места: свой frame узнаётся и без папки, и начало имени отрезается с конца текста. Остальное там правит `worfy-polish/586`.
- Диагностики на машине и toast-а «Fixed» здесь нет: их Ticket-ы прочитают `answers.json`.

## 12. Как проверено

- `node scripts/vitest-electron.mjs test/contract/insights-send.test.ts` exit 0: клиент и сервер из `insights-server/` в одном процессе.
- `node scripts/vitest-electron.mjs test/contract/insights-notice.test.tsx` exit 0: несколько окон и First run над настоящим кодом main.
- `node scripts/vitest-electron.mjs test/unit/insights-start.test.ts` exit 0
- Mutant-ы: 21 до review, 36 после первого круга и 30 после второго, все красные; список — в «Итог» Ticket-а.

## Проверить себя

1. Почему `notice.json` хранит имена групп, а не номер набора?
   - Ответ: номер разработчик должен не забыть увеличить; новое имя код находит сам и возвращает notice.
   - Строки: `src/main/insights/service.ts:170-176`
2. Человек выключил switch, пока Report в пути. Что останется на диске?
   - Ответ: запрос оборван, после обрыва ничего не пишется, счёт и `outbox/` удалены; остаются ID установки и последний отправленный Report.
   - Строки: `src/main/insights/service.ts:184-199`
3. Почему 401 не ведёт к новой регистрации каждый час?
   - Ответ: `registeredToday()` пускает к ней раз в сутки; иначе сервер, который никого не узнаёт, получал бы новую установку каждый час.
   - Строки: `src/main/insights/send.ts:120-157`
