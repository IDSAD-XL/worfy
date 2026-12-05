# Code story — worfy-results 01: ADR — Results, Library, времена результатов, Evidence из commit-а; термины глоссария

Kind: pr · Epic: worfy-results · Ticket: 01 · PR: - · Language: ru

## 1. Что было не так

Решения Epic-а жили только в spec-е. Общего списка того, что сделала работа Project-а, нет, а строки Evidence worfy
читает из commit-а main, файлы же — с диска. Ticket-ы 03–10 строят список результатов, Results, Library и чтение
Evidence из git objects, и им нужно одно записанное решение, а не толкование spec-а.

- Требование: [Что происходит](../issues/01-adr-results-library-и-термины.md#что-происходит)

## 2. Что считается результатом и что становится плиткой

Code: `docs/adr/0120-results-and-library.md:30-38` · key lines: 32, 34, 36

```md
1. **Что считается результатом; плитки — только с картинкой** (Q56; spec, «Решение», 1, и «Решения по реализации»,
   «Контракт результата»).
   - Result — одно из четырёх: Card; HTML-прототип темы Product Session (`.html` в папке темы); скриншот или клип
     Evidence Ticket-а; Code story (PR story, Epic story и story по кнопке).
   - **Плитка** — результат с картинкой: Card, прототип, скриншот, клип. Code story плиткой не бывает никогда: в Results —
     одной строкой под плитками, в Library — строками по дням.
   - У результата, по смыслу: id; вид (Card, prototype, screenshot, clip, story); название; время (пункт 3);
     происхождение (пункт 4); ключ картинки или причина, почему её нет; чем он открывается. Список собирает и считает
     main, один на весь worfy; модель в Results и Library ничего не решает и не вызывается.
```

- Что делает: задаёт четыре вида результата, отделяет плитки от строки Code stories и перечисляет поля контракта.
- Почему здесь: файл — новый ADR, который называет тикет; правило «плитки только с картинкой» — решение владельца Q56,
  контракт — раздел spec-а «Решения по реализации».
- Без него: Ticket 03 мог бы собрать список, где 158 Code stories за 8 дней вытесняют две Card-ы и два прототипа.
- Требование: [Решение](../spec.md#решение)
- Риски и пробелы test-ов: PR — только документы; выбор плиток проверят unit-test-ы Seam 1 в Ticket-ах 03 и 05.

## 3. Время результата — по виду, `git log` вне main thread

Code: `docs/adr/0120-results-and-library.md:71-77` · key lines: 71, 72, 75

```md
   - Время из commit-а даёт `git log` (на этом репозитории 0,07–0,3 с). Он идёт отдельным процессом, не в main thread, и
     только когда main-ветка сдвинулась, а список кому-то нужен — его запросило окно. Список держит бюджет main
     thread [ADR-0116](0116-main-thread-budget.md) (p99 не больше 50 ms, ни одной остановки дольше 200 ms) со своим
     сценарием.
   - Список пересобирается по событиям источников — файлы Card-ов, папки тем, движение main-ветки, сохранённая story по
     кнопке; не чаще раза в секунду на Project, и одинаковый список второй раз окну не отправляется (spec, «Решения по
     реализации», «Модули»).
```

- Что делает: говорит, когда и где считать время из git и как часто пересобирать список.
- Почему здесь: замер 0,07–0,3 с и правило «отдельным процессом, только когда main сдвинулся» — из spec-а, «Время
  результата»; бюджет — ADR-0116.
- Без него: `git log` на каждый запрос окна шёл бы в main thread и мог бы нарушить бюджет ADR-0116.
- Требование: [Решено советником](../spec.md#решено-советником)
- Риски и пробелы test-ов: сценарий бюджета — contract test Seam 2 Ticket-а 03; здесь он не проверяется.

## 4. Файл Evidence из того же commit-а, что и его строка

Code: `docs/adr/0120-results-and-library.md:92-100` · key lines: 92, 95, 98

```md
   - Адрес файла Evidence несёт commit, из которого прочитана строка Evidence; байты файла берутся из git objects этого
     commit-а, отдельным процессом git, а не с диска. Папка Project-а, которая отстаёт от main, больше не даёт «File not
     found» у строки, которая есть в main.
   - Где worfy и сейчас читает рабочее дерево по ADR-0107 — Silent mode, корень Ticket-ов вне git, main-ветка, которая не
     разрешается, `local-green` с папкой на main или на ветке Ticket-а, корень над несколькими repository, — файл
     берётся с диска, как сейчас.
   - Перемотка клипа остаётся (spec, «Модули»). Какие файлы отдаёт store Evidence, не меняется: те же имена
     (`EVIDENCE_FILE_PATTERN`) и тот же предел 8 MB — меняется только, откуда берутся байты. Ticket 04 полезен
     Acceptance и матрице Evidence и без Results.
```

- Что делает: переносит чтение байтов Evidence с диска на git objects commit-а строки и оставляет диск там, где ADR-0107
  и так читает рабочее дерево.
- Почему здесь: решение владельца Q48; перечень случаев с диском — пункты 1, 4 и «Последствия» ADR-0107. Что имена файлов и
  предел 8 MB store Evidence остаются, решил Ticket: spec об этом молчит.
- Без него: у папки, отставшей от main, новая строка Evidence показывала бы «File not found».
- Требование: [Что строить](../issues/01-adr-results-library-и-термины.md#что-строить)
- Риски и пробелы test-ов: contract test «папка отстаёт от main, а скриншот открывается» — Ticket 04.

## 5. Amendment ADR-0107 — пункт 2 доходит до файлов Evidence

Code: `docs/adr/0107-workflow-read-from-main-branch.md:108-115` · key lines: 108, 112, 113

```md
- **2026-12-04 — пункт 2: файлы Evidence — из того же commit-а, что и их строки** (Epic `worfy-results`, Ticket 01;
  [ADR-0120](0120-results-and-library.md), пункт 5; решение владельца Q48). До этого строки Evidence Ticket-а читались из
  commit-а main-ветки, а сами скриншоты и клипы — с диска, из корня Ticket-ов (`evidenceImageStore`,
  `src/main/images/stores.ts`): у отставшей папки новая строка давала «File not found». Теперь адрес файла Evidence
  несёт commit, из которого прочитана строка, и байты берутся из git objects этого commit-а, отдельным процессом git.
  Где пункты 1, 4 и «Последствия» оставляют рабочее дерево — Silent mode, корень Ticket-ов вне git, main-ветка, которая не
  разрешается, `local-green` с папкой на main или на ветке Ticket-а, корень над несколькими repository, — файл
  по-прежнему с диска. Имена файлов store Evidence, предел 8 MB и перемотка клипа не меняются; код — Ticket 04 Epic-а.
```

- Что делает: дописывает к ADR-0107 датированную поправку: «всё видимое — из одного commit-а» теперь включает файлы
  Evidence.
- Почему здесь: файл назван в тикете; принятый текст ADR не переписывается, меняет его датированный Amendment (правило
  ADR проекта).
- Без него: ADR-0107 по-прежнему разрешал бы читать файлы Evidence с диска, и Ticket 04 противоречил бы ему.
- Требование: [Что строить](../issues/01-adr-results-library-и-термины.md#что-строить)
- Риски и пробелы test-ов: not recorded.

## 6. Amendment ADR-0005 — Pinned Card и картинки в папке данных Project-а

Code: `docs/adr/0005-worfy-own-state-inventory.md:230-239` · key lines: 230, 234, 237

```md
- 2026-12-04 — Epic `worfy-results`, Ticket 01 ([ADR-0120](0120-results-and-library.md), пункты 6 и 7): ещё две записи в
  `<Project data folder>` в `WORFY_DATA_DIR`. Имена файлов и код записи — за Ticket-ами 07, 08 (картинки) и 09 (Pinned
  Card); как снимается картинка, решает ADR spike-а, Ticket 02.
  - **Pinned Card** — одна на Project: какая Card закреплена вкладкой Project panel. Пишет только main, по Pin в деталях
    Card-а или «+» → Pin a Card; Node-ы Card-а на Canvas не меняются. Из окна Linked machine закрепить Card нельзя
    ни при каком уровне доступа: Pin — канал `project`, handler которого отказывает с причиной каждому вызову через
    Link (`isRemoteCall`), и Linked machine с Full access этот файл тоже не пишет.
  - **Картинки Card-ов и прототипов** — снимки для плиток Results и Library. Пишет только main, после снимка; лежат
    рядом с данными Card-а и уходят вместе с Card-ой и с Project-ом. Отдаются только своей Machine: Linked machine
    вместо них видит плитку «Preview on the other Machine».
```

- Что делает: вносит две новые записи в инвентарь собственного состояния worfy.
- Почему здесь: файл назван в тикете; «Закреплённая Card и картинки — папка данных Project-а» — spec, «Где живёт
  состояние». Имена файлов не названы: их выберут Ticket-ы 07–09 вместе с кодом записи. Pin — канал `project`,
  handler которого отказывает каждому вызову через Link: spec говорит и «Закрепить Card из окна Linked machine нельзя»,
  и «Закрепить Card — запись», а `write` ADR-0066 отказывает только при Read only; выбрано прямое «нельзя» (ревью r1).
  Канал `local` не подошёл: окно Linked machine шлёт его в main своей Machine (`routeOf`, `src/renderer/ipc.ts:60-62`),
  и Pin прошёл бы не на той Machine (ревью r2).
- Без него: Ticket-ы 07–09 писали бы файлы, которых нет в инвентаре ADR-0005, а Linked machine с Full access могла бы
  закрепить Card.
- Требование: [Решения по реализации](../spec.md#решения-по-реализации)
- Риски и пробелы test-ов: что ничего не пишется в репозиторий, проверят test-ы Ticket-ов 07–09.

## 7. Термин Result

Code: `CONTEXT.md:390-392` · key lines: 391

```md
**Result**:
То, что сделала работа Project-а и что можно открыть: Card, HTML-прототип темы Product Session, скриншот или клип Evidence Ticket-а, Code story. У Result-а есть время, своё у каждого вида (у Card-а — последнее изменение её файлов, у скриншота, клипа и Code story из файла — commit, который добавил файл на main), и происхождение — Ticket, PR, Session или тема. Result с картинкой — плитка: Card, прототип, скриншот, клип; Code story плиткой не бывает, её показывают строкой. Плитки показывает раздел Results вкладки Work в Project panel, между Needs you и In work, все Result-ы — Library. Список считает main из первичных источников; модель его не решает ([ADR-0120](docs/adr/0120-results-and-library.md)).
_Avoid_: артефакт, результат (как имя в интерфейсе и коде), output, deliverable, превью (это картинка плитки, а не сам Result)
```

- Что делает: даёт Epic-у одно слово для результата и отделяет его от картинки плитки.
- Почему здесь: файл назван в тикете; раздел App — рядом с Project panel и Ask, потому что Results — часть панели; почему
  именно App, иначе не записано.
- Без него: Ticket-ы и код называли бы результат «артефактом», «превью» и «результатом» вперемешку.
- Требование: [Что строить](../issues/01-adr-results-library-и-термины.md#что-строить)
- Риски и пробелы test-ов: test-а на глоссарий нет.

## 8. Что сознательно не меняли

Способ снимка картинки Card-а и прототипа и права страницы на время снимка — второй ADR Epic-а, его пишет spike (Ticket
02). ADR-0119 и ADR-0066 не меняются. Feature pages не тронуты: поведение пока прежнее, страницы — Ticket 10. Кода нет.

- Требование: [Где в коде](../issues/01-adr-results-library-и-термины.md#где-в-коде)

## 9. Как проверено

`pnpm lint` — exit 0 (в нём `check-feature-docs`, `check-personal` и `evidence-check --changed`); `pnpm typecheck` — exit
0; `node scripts/vitest-electron.mjs test/unit/docs-adr-order.test.ts test/unit/docs-remote-links.test.ts
test/contract/docs.test.ts test/unit/adr-section.test.tsx test/unit/check-feature-docs.test.ts` — exit 0. Gate fast
не запускался: так велит бриф, полный набор test-ов идёт в CI.

- Требование: [Готово, когда](../issues/01-adr-results-library-и-термины.md#готово-когда)

## Проверить себя

1. Папка Project-а отстала от main, а в main появилась новая строка Evidence со скриншотом. Откуда worfy возьмёт байты
   скриншота в Full mode и откуда — в Silent mode?
   - Ответ: в Full mode — из git objects того commit-а, из которого прочитана строка; в Silent mode — с диска, как сейчас
   - Строки: `docs/adr/0120-results-and-library.md:92-97`
2. Почему за неделю с 158 Code stories плитки Results не заполнятся ими?
   - Ответ: плитки — только результаты с картинкой; Code stories идут одной строкой под плитками
   - Строки: `docs/adr/0120-results-and-library.md:34-35`
3. Когда worfy запускает `git log` за временем результатов?
   - Ответ: отдельным процессом и только когда main-ветка сдвинулась, а окно запросило список
   - Строки: `docs/adr/0120-results-and-library.md:71-72`

## 10. Что нашёл review и что осталось

> VERIFIED
>
> Narrow round 3 of worfy-results 01 (ADR-0120 «Results and Library»), head 5d9236345, spec lens (the round-2 finding was this lens's; the correctness lens gave VERIFIED in round 2 on the same decision).
>
> Round-2 med fixed: the Pin refusal now matches the code. A `project` call from a Linked machine window goes to the Project's Machine (src/renderer/ipc.ts:60-62), arrives through src/main/link/ipc-adapter.ts:243-273 with a sender id `link:<machineId>/<n>` (:101), so `isRemoteCall` (src/main/link/caller.ts:20-25) is true; such a refusal already exists (src/main/ipc/projects.ts:334); at Read only the adapter refuses earlier with a reason (:261). So a Linked machine gets a refusal with a reason at every access level. The mechanism reads the same in ADR-0120 :108-115 and :132-133, the ADR-0005 Amendment :234-236, CONTEXT.md:399 and «Итог». It matches the spec («a Card cannot be pinned from a Linked machine window») and ticket 09 item 5; the spec's «pinning is a write» is named as the contradiction resolved.
>
> Low (not blocking, for ticket 09): ADR-0120:114 «the Linked machine window does not offer Pin» vs ticket 09's component test (line 41) «cannot pin, the reason is visible» — better: Pin is disabled and shows the reason.
>
> Ran: node scripts/check-feature-docs.mjs exit 0; node scripts/vitest-electron.mjs test/unit/docs-adr-order.test.ts test/contract/docs.test.ts 36/36 exit 0.
>
> Review depth: medium — ticket «Кто:» line
> Review tokens: 122567

Code: `src/renderer/ipc.ts:60-62` · key lines: 60

```ts
export function routeOf(channel: string): Route {
  const access = accessOf(channel)
  return access === 'project' || access === 'desktop' ? 'window-machine' : 'this-machine'
```

Code: `src/main/link/ipc-adapter.ts:243-273` · key lines: 243

```ts
  async call(peer: LinkPeer, channel: string, input: unknown, machineName: string): Promise<IpcResult<unknown>> {
    const registered = this.listeners.get(IPC_CHANNEL_PREFIX + channel)
    // A name declared again with another mark since it was registered counts as closed (channels.ts).
    const entry = registered !== undefined && accessOf(channel) === registered.access ? registered : undefined
    let sender: LinkSender | null
    if (entry?.access === 'link') {
      sender = peer.link
    } else {
      sender = peer.projectClient
      if (sender === null) {
        peer.refused(channel, 'access is off')
        return { ok: false, error: accessOffRefusal(machineName) }
      }
      if (entry?.access !== 'project') {
        peer.refused(channel, 'not open to Linked machines')
        return { ok: false, error: notOpenRefusal(channel) }
      }
      // The level of the client the call came in on: one already running finishes by its own.
      if (sender.readOnly && entry.use !== 'read') {
        peer.refused(channel, 'access is read-only')
        return { ok: false, error: readOnlyRefusal(machineName) }
      }
    }
    // A Project local to this Machine does not exist for a Linked machine (caller.ts): a call that
    // names it is refused before its input is parsed, and no handler runs.
    const local = localProjectIn(channel, input)
    if (local !== null) {
      peer.refused(channel, 'a Project local to this Machine')
      return { ok: false, error: localProjectRefusal(local.name) }
    }
    const event = { senderFrame: { url: linkFrameUrl(peer.machineId) }, sender } as unknown as IpcMainInvokeEvent
```

Code: `src/main/link/caller.ts:20-25` · key lines: 20

```ts
export function isRemoteCall(event: { readonly sender?: unknown }): boolean {
  const sender = event.sender
  if (typeof sender !== 'object' || sender === null) return false
  // A client of a link connection, like any client without a window, has a string id.
  return typeof (sender as { id?: unknown }).id === 'string'
}
```

Code: `src/main/ipc/projects.ts:334-334` · key lines: 334

```ts
  if (stored?.localOnly === true && isRemoteCall(event)) throw new Error(localProjectRefusal(stored.name))
```

Code: `CONTEXT.md:399-399` · key lines: 399

```md
Card, закреплённая вкладкой Project panel, чтобы работать с ней рядом с разговором Orchestrator-а; одна на Project. Это та же Card, с тем же мостом и теми же правами, что на Canvas, а не копия: её Node-ы на Canvas не меняются. Закрепляют её Pin в деталях Card-а или «+» → Pin a Card; запись — в папке данных Project-а, в репозиторий не попадает; из окна Linked machine закрепить Card нельзя ни при каком уровне доступа, даже Full access: окно Linked machine Pin не предлагает, а Machine Project-а отказывает с причиной каждому Pin, пришедшему через Link ([ADR-0120](docs/adr/0120-results-and-library.md), Amendment [ADR-0005](docs/adr/0005-worfy-own-state-inventory.md) от 2026-12-04).
```
