# Code story — worfy-insights 05: Banner, switch и отправка Report

Kind: pr · Epic: worfy-insights · Ticket: 05 · PR: - · Language: ru

## 1. Что было не так

Report-ы (Ticket-ы 02 и 03) копились в `insights/outbox/`, а сервер (Ticket 04) ждал их и не получал: отправлять было нечем. Человеку никто не говорил, что
worfy считает, и выключить счёт было нельзя.

- Требование: [Что получает человек](../issues/05-banner-switch-и-отправка.md#что-получает-человек)

## 2. Что решает, считать ли и отправлять ли

Code: `src/main/insights/service.ts:154-156` · key lines: 155

```ts
  private runs(): boolean {
    return !this.ended && this.told && this.options.isOn() && !this.stopped()
  }
```

- Что делает: счёт и отправка идут, только если worfy работает, человек предупреждён, switch включён и сервер не попросил эту сборку остановиться.
- Почему здесь: один и тот же ответ нужен и сборщику, и отправке; Ticket требует выход «до любой сети, регистрации тоже нет».
- Без него: регистрация ушла бы раньше предупреждения.
- Требование: [2. Отправка](../issues/05-banner-switch-и-отправка.md#2-отправка)
- Риски и пробелы test-ов: четвёртое условие, адрес, проверено раньше: без него этого объекта просто нет.

## 3. Предупреждение удаляет собранное до него

Code: `src/main/insights/service.ts:107-114` · key lines: 110, 111

```ts
  tell(): void {
    if (this.told || !this.options.isOn()) return
    // First: what was counted before the notice never goes, however worfy ends here.
    this.forget()
    writePrivate(this.options.folder, NOTICE_FILE, noticeSchema, { v: 1, groups: [...NOTICE_GROUPS] })
    this.told = true
    this.update()
  }
```

- Что делает: удаляет счёт дня, список влитых PR и `outbox/`, потом записывает имена групп данных, о которых сказано.
- Почему здесь: порядок нарочный: если worfy упадёт между двумя строками, предупреждение покажут ещё раз, а собранное раньше уже не уйдёт.
- Без него: в первый Report попал бы день, о счёте которого человек не знал.
- Требование: [3. Banner](../issues/05-banner-switch-и-отправка.md#3-banner)
- Риски и пробелы test-ов: эта сборка до предупреждения не считает ничего; удаление нужно для файлов прежних сборок.

## 4. Новое поле не проходит без своей фразы

Code: `src/shared/insights/notice.ts:10-25` · key lines: 10, 13

```ts
export type GroupsOf<T> = Readonly<Record<keyof T, NoticeGroup>>

/** Whose errors they are and of which build goes with the errors. */
export const REPORT_GROUPS: GroupsOf<Report> = {
  v: 'errors',
  id: 'errors',
  install: 'errors',
  day: 'errors',
  app: 'errors',
  errors: 'errors',
  unlabelled: 'errors',
  usage: 'usage',
  code: 'code',
}

export const APP_GROUPS: GroupsOf<Report['app']> = { build: 'errors', version: 'errors', platform: 'errors', osMajor: 'errors', arch: 'errors', vendors: 'errors' }
```

- Что делает: у каждого поля Report-а названа группа; тип требует строку на каждое поле, а таблица фраз — строку на каждую группу.
- Почему здесь: файл назван в Ticket-е: таблица «группа полей схемы → фраза».
- Без него: новое поле схемы уходило бы молча.
- Требование: [3. Banner](../issues/05-banner-switch-и-отправка.md#3-banner)
- Риски и пробелы test-ов: новое поле, приписанное к старой группе, предупреждение не вернёт: это решает тот, кто пишет поле.

## 5. Одно окно из нескольких

Code: `src/main/ipc/insights.ts:23-30` · key lines: 26

```ts
    defineHandler(insightsTell, (_input, { event }) => {
      const client = clientOf(event)
      if (client === undefined || insights()?.state().toTell !== true) return false
      if (teller !== null && teller !== client && !teller.isDestroyed()) return false
      follow(client)
      teller = client
      return true
    }),
```

- Что делает: первое окно на переднем плане, которое спросило, получает право показать notice; остальным отказано, пока оно живо.
- Почему здесь: между окнами судит main: Ticket требует, чтобы из двух окон показывало одно.
- Без него: notice стоял бы в каждом окне.
- Требование: [3. Banner](../issues/05-banner-switch-и-отправка.md#3-banner)
- Риски и пробелы test-ов: если окно закрыли, другое получит notice, когда выйдет на передний план, а не само.

## 6. Куда можно отправлять

Code: `src/main/insights/address.ts:21-27` · key lines: 25, 26

```ts
export function insightsAddress({ packaged, version }: InsightsBuild, text: string): URL | null {
  const address = URL.parse(text.trim())
  if (address === null || address.username !== '' || address.password !== '') return null
  const here = HERE.has(address.hostname)
  if (address.protocol !== 'https:' && !(address.protocol === 'http:' && here)) return null
  return here || (packaged && !isDirtyBuild(version)) ? address : null
}
```

- Что делает: принимает `https:`, а `http:` — только для этого же компьютера; dev-запуск и сборка с незакоммиченными изменениями шлют только на него.
- Почему здесь: место и оба правила названы в Ticket-е.
- Без него: Report с опечаткой в адресе ушёл бы открытым текстом.
- Требование: [1. Адрес](../issues/05-banner-switch-и-отправка.md#1-адрес)
- Риски и пробелы test-ов: сама константа пустая; её заполнит отдельный PR.

## 7. Один Report: отправить, понять ответ, убрать файл

Code: `src/main/insights/send.ts:83-115` · key lines: 89, 95, 96, 108

```ts
  private async sendFile(file: string, day: string, signal: AbortSignal): Promise<boolean> {
    const report = this.read(file, day)
    if (report === null) return true
    let install = readInstall(this.options.folder) ?? (await this.register(signal))
    if (install === null) return false
    let sent = await this.post('/v1/report', bodyOf(report, install), signal, install.token)
    if (sent?.status === 401 && !signal.aborted && !this.registeredToday()) {
      removeFile(join(this.options.folder, INSTALL_FILE))
      install = await this.register(signal)
      if (install === null) return false
      sent = await this.post('/v1/report', bodyOf(report, install), signal, install.token)
    }
    if (signal.aborted) return false
    if (sent?.status === 400 || sent?.status === 413) {
      this.options.warn(`the server refused the report of ${day} with ${sent.status}: it was deleted, for sending it again would not help`)
      removeFile(file)
      return true
    }
    const answer = sent?.status === 200 ? answerSchema.safeParse(sent.value) : undefined
    if (answer?.success !== true) {
      this.wait(sent)
      return false
    }
    const { folder, now, build } = this.options
    try {
      writePrivateText(join(folder, SENT_FOLDER), LAST_FILE, bodyOf(report, install))
      writePrivate(folder, ANSWERS_FILE, answersSchema, { v: 1, at: new Date(now()).toISOString(), build, answer: answer.data })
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

## 8. Счёт с момента включения

Code: `src/main/insights/collect.ts:479-489` · key lines: 483

```ts
  private addProcessGone(day: CountedDay, log: string): void {
    for (const line of log.split(/\r?\n/)) {
      const gone = parseProcessGoneLine(line)
      const at = gone === null ? NaN : Date.parse(gone.time)
      if (gone === null || Number.isNaN(at) || at < day.since || dayOf(at) !== day.day || !WORD_OF_ELECTRON.test(gone.process) || !WORD_OF_ELECTRON.test(gone.reason)) continue
      const identity = processGone(gone.process, gone.reason)
      const build = gone.build === undefined ? day.lastBuild : numberOfBuild(gone.build)
      const example = `${gone.process}: ${gone.reason}, exit code ${gone.exitCode ?? 'unknown'}`
      if (identity !== null) this.add(day, identity, { count: 1, firstBuild: build, lastBuild: build, at, example })
    }
  }
```

- Что делает: пропускает записи log-а, сделанные до того, как начался счёт этого дня.
- Почему здесь: эти log-и пишутся всегда, а читаются при закрытии дня; в Ticket-е сказано «Включение начинает новый день».
- Без него: после включения в Report вошли бы ошибки того времени, когда switch был выключен.
- Требование: [4. Settings → Diagnostics](../issues/05-banner-switch-и-отправка.md#4-settings--diagnostics)
- Риски и пробелы test-ов: то же правило стоит у блокировок главного потока, у строк log-а вокруг ошибки и у влитых PR.

## 9. Что сознательно не меняли

- `INSIGHTS_URL` пустая: у друзей нет ни notice-а, ни счёта, ни отправки.
- `src/main/insights/clean.ts` правит другой Ticket той же Wave.
- Диагностики на машине и toast-а «Fixed» здесь нет: их Ticket-ы прочитают `answers.json`.

## 10. Как проверено

- `node scripts/vitest-electron.mjs test/contract/insights-send.test.ts` exit 0: клиент и сервер из `insights-server/` в одном процессе.
- `node scripts/vitest-electron.mjs test/contract/insights-notice.test.tsx` exit 0: несколько окон и First run над настоящим кодом main.
- `node scripts/vitest-electron.mjs test/unit/insights-start.test.ts` exit 0
- 20 mutant-ов, все красные; список — в «Итог» Ticket-а.

## Проверить себя

1. Почему `notice.json` хранит имена групп, а не номер набора?
   - Ответ: номер разработчик должен не забыть увеличить; новое имя код находит сам и возвращает notice.
   - Строки: `src/main/insights/service.ts:107-114`
2. Человек выключил switch, пока Report в пути. Что останется на диске?
   - Ответ: запрос оборван, после обрыва ничего не пишется, счёт и `outbox/` удалены; остаются ID установки и последний отправленный Report.
   - Строки: `src/main/insights/service.ts:117-134`
3. Почему 401 не ведёт к новой регистрации каждый час?
   - Ответ: `registeredToday()` пускает к ней раз в сутки; иначе сервер, который никого не узнаёт, получал бы новую установку каждый час.
   - Строки: `src/main/insights/send.ts:83-115`
