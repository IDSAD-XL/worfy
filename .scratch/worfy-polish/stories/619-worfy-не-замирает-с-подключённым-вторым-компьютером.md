# Code story — worfy-polish 619: worfy не замирает, когда подключён второй компьютер, и индекс истории не перезапускается по кругу

Kind: pr · Epic: worfy-polish · Ticket: 619 · PR: - · Language: ru

## 1. Что было не так

Две неисправности, друг от друга не зависят. С подключённой Linked machine окно стояло по 15 секунд: дерево из тысяч Subagent-ов целиком проходило Masking в главном
потоке, и так при каждом перезапуске индекса. А индекс перезапускался по кругу: один вопрос не укладывался в 30 секунд, worker останавливали, и следующий начинал с загрузки.

- Требование: [Что сейчас](../issues/619-worfy-не-замирает-с-подключённым-вторым-компьютером.md#что-сейчас)

## 2. Ответ находит своё место без прохода по всем Subagent-ам

Code: `src/shared/usage/ledger.ts:336-345` · key lines: 340, 343

```ts
  const rejectedAt = new Map<string, number>()
  const track: TrackIndex = { byId: new Map(facts.map((fact) => [fact.id, fact])), subagents, turns: lookups, orchestrators, rejectedAt, bindings: bound }
  for (const fact of facts) {
    if (fact.kind !== 'subagent' || fact.outcome !== 'rejected' || fact.end === null) continue
    const ticket = rejectedTicket(track, fact)
    const end = ms(fact.end)
    // An end that does not parse is before no response.
    if (ticket !== null && end < (rejectedAt.get(ticket) ?? Infinity)) rejectedAt.set(ticket, end)
  }
  return track
```

- Что делает: один раз записывает для каждого Ticket-а, когда у него впервые кончился Subagent с вердиктом REJECTED. Binding-и так же разложены по своему ключу строкой выше.
- Почему здесь: ticket просит найти, на что `ledgerView` тратит больше 30 секунд. Замер показал это место: на каждый ответ перебирались все отклонённые Subagent-ы, а для каждого из них — все Binding-и.
- Без него: на 3000 Subagent-ов с Binding-ами вопрос не кончился и за 10 минут. С ним — 2,2 секунды.
- Требование: [Что делаем](../issues/619-worfy-не-замирает-с-подключённым-вторым-компьютером.md#что-делаем)
- Риски и пробелы test-ов: test считает обращения к Binding-ам, а не время. Работа Run-ов разложена по ключу тем же способом.

## 3. Останавливают только worker, который молчит

Code: `src/main/usage/transcript-index/client.ts:173-197` · key lines: 176, 183, 184, 191

```ts
  private judge(id: number, late: number): void {
    const asked = this.waiting.get(id)
    if (asked === undefined) return
    if (late > this.graceMs) {
      asked.at += late
      asked.timer = this.look(id, this.graceMs)
      return
    }
    const { worker, method, at, reject } = asked
    const now = performance.now()
    const silence = this.deadlineMs - (now - Math.max(at, this.heardAt.get(worker) ?? -Infinity))
    if (silence <= 0) {
      // It is stopped, its questions fail, and the next one starts another.
      this.fail(worker, Object.assign(new Error(`The transcript index did not answer ${method} within ${this.deadlineMs} ms`), { [STOPPED]: true }))
      void this.stop(worker)
      return
    }
    const left = this.longestMs - (now - at)
    if (left <= 0) {
      this.waiting.delete(id)
      reject(Object.assign(new Error(`The transcript index did not answer ${method} within ${this.longestMs} ms, though it works on`), { [TOO_LONG]: true }))
      return
    }
    asked.timer = this.look(id, Math.min(silence, left))
  }
```

- Что делает: отличает зависший worker от занятого. Занятый говорит о себе раз в секунду; молчал 30 секунд — остановлен. Вопрос к занятому ждёт до 5 минут и кончается ошибкой один. Таймер, опоздавший больше чем на 3 секунды, значит, что компьютер спал: эта пауза не считается, и у worker-а есть 3 секунды, чтобы отозваться.
- Почему здесь: файл назван в ticket-е. Судит функция не сразу по таймеру, а после того, как прочитаны уже пришедшие сообщения: так пауза самого главного потока не делает ответ опоздавшим.
- Без него: один долгий вопрос отменяет все остальные, и новый worker загружает весь индекс снова.
- Требование: [Что делаем](../issues/619-worfy-не-замирает-с-подключённым-вторым-компьютером.md#что-делаем)
- Риски и пробелы test-ов: сроки в test-ах — одна секунда вместо тридцати, а сон компьютера изображают два остановленных потока. Worker, занятый одним долгим куском без единого шага, по-прежнему считается зависшим через 30 секунд.

## 4. Файл, загрузку которого остановили мы, остаётся

Code: `src/main/usage/transcript-index/store.ts:291-302` · key lines: 293, 298, 302

```ts
    const cutOff = this.cutOff()
    // Loaded again after one stop only: a file that holds the load itself would have every worker after it stopped.
    const spared = this.stopped && cutOff?.again === false ? cutOff.file : null
    const loading = this.markLoading()
    for (const file of names) {
      const path = join(this.files, file)
      stepDone()
      if (file === cutOff?.file && file !== spared) {
        this.setAside(path, cutOff.again ? 'its last two loads did not end' : 'its last load did not end')
        continue
      }
      loading.at(file, file === spared)
```

- Что делает: файл, на котором загрузка оборвалась, загружает снова, если прошлый worker остановила сама worfy. Умер worker сам или остановлен на том же файле второй раз — файл откладывается.
- Почему здесь: ticket просит откладывать только тот файл, на котором worker умер сам. Второй раз подряд добавлен к этому: иначе файл, на котором worker зависает, останавливал бы каждый следующий.
- Без него: целые файлы уходят в `set-aside/`, и транскрипт в 1,1 GB читается заново.
- Требование: [Что делаем](../issues/619-worfy-не-замирает-с-подключённым-вторым-компьютером.md#что-делаем)
- Риски и пробелы test-ов: выход из приложения стирает отметку о загрузке; test зовёт этот путь напрямую, настоящего выхода из приложения здесь не было.

## 5. Ответ маскируется порциями и отдаётся целиком

Code: `src/main/agent/session/masked-records.ts:138-159` · key lines: 142, 148, 150, 159

```ts
    for (let at = 0; ; at++) {
      if (at === all.length) {
        // The settings may have changed meanwhile too: the own word list, by «Always mask».
        const same = !waited || make().goesOnFrom(kept.table) || renew()
        if (same && (done.every(({ count }) => count === masker.count) || ++looks > MOST_LOOKS)) break
        at = 0
      }
      if (step.over()) {
        held = masker.hold() || held
        kept.found = masker.markNow
        await step.turn()
        waited = true
        if (masker.outdated() && !renew()) at = 0
      }
      const { record, shape } = all[at]!
      done[at] = this.recordOf(kept, record, shape, masker)
    }
    masker.save(held)
    kept.found = masker.markNow
    kept.byContent = new Map(done.map((each) => [each.key, each]))
    let from = 0
    return lists.map(({ records }) => done.slice(from, (from += records.length)).map(({ masked }) => masked))
```

- Что делает: каждые 10 миллисекунд отдаёт ход главному потоку. Если таблица за это время выросла, идёт дальше, а в конце просматривает готовые записи на новые значения, пока новых не останется, но не больше пяти раз. Из-за настроек или таблицы, которая изменилась иначе, начинает снова. Наружу ответ уходит только из последней строки.
- Почему здесь: порции оставлены в главном потоке, а не в worker-е: иначе таблица с настоящими значениями жила бы в двух местах. Причина записана в ADR-0116.
- Без него: главный поток стоит 13–15 секунд на том же ответе. С ним самый долгий кусок работы — 79 миллисекунд; по часам на занятом компьютере пауза бывает и дольше.
- Требование: [Что делаем](../issues/619-worfy-не-замирает-с-подключённым-вторым-компьютером.md#что-делаем)
- Риски и пробелы test-ов: одна запись не делится. Текст в 80 000 символов при 2000 значений в таблице занимает до 95 миллисекунд одним куском. Значение, которое пришло после начала пятого просмотра, скроет только следующий ответ: так же ответил бы один проход, начатый тогда же.

## 6. Снова маскируется только то, где может стоять новое значение

Code: `src/main/agent/session/masking.ts:1093-1108` · key lines: 1095, 1100, 1102

```ts
  meets(value: unknown, shape: HistoryShape, count: number): boolean {
    let values = this.later.get(count)
    if (values === undefined) this.later.set(count, (values = this.known.filter(({ at }) => at >= count)))
    const looked = values
    if (looked.length === 0) return false
    let met = false
    shaped(value, shape, (text) => {
      met ||= looked.some(lookingIn(text))
      if (!met) {
        const plain = decoded(text)
        met = plain !== null && looked.some(lookingIn(plain.text))
      }
      return text
    })
    return met
  }
```

- Что делает: отвечает, может ли в записи стоять значение, которое попало в таблицу после того, как запись замаскировали. Смотрит во всех написаниях, в каких Masking его ищет, и в тексте с экранированными знаками тоже.
- Почему здесь: файл назван в ticket-е. Правило, по которому значение ищется в тексте, живёт в этом классе, и второй копии у него нет.
- Без него: либо при каждой новой находке маскируется вся история, либо значение, найденное позже, остаётся видно в записи, замаскированной раньше.
- Требование: [Что делаем](../issues/619-worfy-не-замирает-с-подключённым-вторым-компьютером.md#что-делаем)
- Риски и пробелы test-ов: равенство с одним проходом проверено на случайных текстах и таблицах с постоянным seed-ом: 150 раундов в test-е, 4000 один раз вручную. Это не доказательство для любого текста.

## 7. Что сознательно не меняли

Срок в 30 секунд прежний: исправлено то, что стоило дорого. Сигналы Binding-ов для Linked machine по-прежнему маскируются одним куском: они короткие.
Чат на телефоне и `src/main/home/` не тронуты: там идёт другая работа.

## 8. Как проверено

- Сценарий в `test/contract/main-thread-budget.test.ts` (3000 Subagent-ов, 25 000 сигналов, 60 MB текста): на прежнем коде exit 1, пауза 13–15 секунд; после правки exit 0. В десяти повторах 29 пауз из 30 короче 200 миллисекунд, одна 221: Mac был занят. По времени процессора самый долгий ход — 79.
- Worker, остановка и отложенные файлы: девять test-ов красные до правки, зелёные после.
- Ледгер: test на число обращений — 11 701 000 до правки, не больше 1200 после.
- Тринадцать поломок, внесённых нарочно, и ещё шестнадцать после review — все пойманы; списки в «Итог» ticket-а.
- Собранное приложение, e2e, Windows и настоящая вторая машина здесь не запускались.

## Проверить себя

1. Почему worker, который не ответил за 30 секунд, теперь могут и не остановить?
   - Ответ: останавливают за молчание, а не за долгий вопрос. Занятый worker говорит о себе раз в секунду, и срок отсчитывается от последнего его слова.
   - Строки: `src/main/usage/transcript-index/client.ts:181-189`
2. Чат Session нашёл новый секрет, пока половина ответа уже замаскирована. Что увидит Linked machine?
   - Ответ: ничего до конца. Маскирование идёт дальше, потом готовые записи просматриваются на новое значение, и те, где оно может стоять, маскируются заново.
   - Строки: `src/main/agent/session/masked-records.ts:139-151`
3. Зачем файл откладывать, если на нём остановили две загрузки подряд, хотя остановили их мы?
   - Ответ: возможно, worker зависает именно на нём. Без этого правила каждый следующий worker зависал бы там же, и индекса не было бы вовсе.
   - Строки: `src/main/usage/transcript-index/store.ts:292-300`
