# Code story — worfy-polish 247: Обновление Subagent-ов Session не держит main thread

Kind: pr · Epic: worfy-polish · Ticket: 247 · PR: - · Language: ru

## 1. Что было не так

В `main-thread.log` владельца — очереди блоков main по 1,15–1,3 s с меткой `claudeHome.watchSubagents`, пока у долгой
Session-Orchestrator-а с сотнями Subagent-ов работают Subagent-ы; окно в это время не принимает ввод. Замер на
сгенерированной Session (300 Subagent-ов) показал: обновление для окна этой Machine уже стоит 1–5 ms и не растёт
(ticket 216 сделал его по одному файлу). Растёт с числом Subagent-ов чтение той же подписки для Linked machine: на
каждое изменение одного файла оно маскировало каждый текст каждого Subagent-а и писало весь ответ в JSON, чтобы узнать
его размер, — 161–184 ms при 300 Subagent-ах, 56 ms при 100. Метка у обоих путей одна.

- Требование: [Что происходит](../issues/247-subagents-не-держат-main-thread.md#что-происходит)

## 2. Замаскированный Subagent хранится по объекту и по basis маскера

Code: `src/main/ipc/claude-home.ts:504-519` · key lines: 510, 514, 515

```ts
function maskEach<T extends object>(masker: HistoryMasker, basis: string, items: readonly T[], shape: HistoryShape, grown: { yes: boolean }): T[] {
  let ofShape = maskings.get(shape)
  if (ofShape === undefined) maskings.set(shape, (ofShape = new WeakMap()))
  const kept = ofShape
  return items.map((item) => {
    const before = grown.yes ? undefined : kept.get(item)
    if (before !== undefined && before.basis === basis) return before.masked as T
    const masked = masker.masked(item, shape)
    if (!grown.yes) {
      // A safety margin, no output tells it apart today: a masker replaces only the values its table had when it was made.
      if (masker.grew()) grown.yes = true
      else kept.set(item, { basis, masked })
    }
    return masked
  })
}
```

- Что делает: маскирует signals и files ответа по одному, в том же порядке, что `masker.masked` маскировал массив.
  Signal или file, который reader отдал тем же объектом, а маскер того же basis уже маскировал, берётся из `WeakMap`.
  Как только детекторы пополнили таблицу посреди чтения, всё дальше маскируется заново и не сохраняется. Этот сброс —
  запас: сегодня ни один ответ его не выдаёт, потому что маскер заменяет только значения своей таблицы на момент
  создания; от новых значений кэш защищает `basis` со следующего чтения.
- Почему здесь: Ticket называет `maskedSubagents` в `src/main/ipc/claude-home.ts` в «Где в коде»; рядом уже стоит
  `cutEach` — такой же кэш по объекту для окна (ticket 216), и reader отдаёт неизменившегося Subagent-а тем же объектом.
- Без него: чтение для Linked machine маскирует все тексты всех Subagent-ов на каждое изменение одного файла — около
  150 ms при 300 Subagent-ах на fixture, на ответе долгой Session в десятки MB — порядок секунды.
- Требование: [Что делаем, пункты 2 и 4](../issues/247-subagents-не-держат-main-thread.md#что-делаем)
- Риски и пробелы test-ов: `WeakMap` держит по одной записи на объект и форму; запись другого basis заменяется, а не
  копится. `tree` Codex-Session-а маскируется целиком, как раньше: он строится в main заново на каждое чтение.

## 3. Basis и grew — что маскер может сказать о себе

Code: `src/main/agent/session/masking.ts:397-404` · key lines: 398, 403

```ts
  get basis(): string {
    return JSON.stringify([this.before, this.settings, [...this.keep]])
  }

  /** Whether the detectors added to the table since the masker was made: a text masked now may differ from before. */
  grew(): boolean {
    return JSON.stringify(this.table.snapshot()) !== this.before
  }
```

- Что делает: `basis` — всё, от чего кроме текста зависит маскирование: таблица Session-а на момент создания маскера,
  настройки детекторов, путь Project-а. `grew()` — пополнилась ли таблица с тех пор; `save()` теперь зовёт её же.
- Почему здесь: таблица и настройки — private поля `HistoryMasker`; без этих двух членов `claude-home.ts` не может
  знать, когда сохранённое маскирование устарело. Файла `masking.ts` нет в «Где в коде» Ticket-а; причина правки — эта.
- Без него: кэш отдавал бы текст, замаскированный по старой таблице: значение, которое Session замаскировала вручную
  после прошлого чтения, ушло бы на Linked machine открытым.
- Требование: [Что делаем, пункт 4](../issues/247-subagents-не-держат-main-thread.md#что-делаем)
- Риски и пробелы test-ов: `basis` считает JSON таблицы на каждое чтение, `grew()` — на каждый Subagent, которого нет в
  кэше; таблицы малы (десятки значений), это доли миллисекунды.

## 4. Размер ответа для link-а — по Subagent-ам, а не по всему JSON

Code: `src/main/ipc/claude-home.ts:275-292` · key lines: 276, 279, 291

```ts
function listBytes(items: readonly object[]): number {
  let bytes = items.length === 0 ? 0 : items.length - 1
  for (const item of items) {
    let each = itemBytes.get(item)
    if (each === undefined) itemBytes.set(item, (each = Buffer.byteLength(JSON.stringify(item))))
    bytes += each
  }
  return bytes
}

/**
 * The UTF-8 bytes of the JSON of `answer`, as Buffer.byteLength(JSON.stringify(answer)) counts them: the rest of the
 * answer with empty lists, and the bytes of each list's items in their place (worfy-polish ticket 247).
 */
function bytesOf(answer: SubagentsAnswer): number {
  const { signals, files, ...rest } = answer
  return Buffer.byteLength(JSON.stringify({ ...rest, signals: [], files: [] })) + listBytes(signals) + listBytes(files)
}
```

- Что делает: считает ровно те же байты, что `Buffer.byteLength(JSON.stringify(answer))`: остальная часть ответа с
  пустыми списками, плюс размер каждого signal и file, плюс запятые между ними. Размер каждого объекта кэшируется.
  Урезанные копии для ответа больше 16 MiB тоже берутся из кэша (`cutOnce`), так что и их размер считается один раз.
- Почему здесь: `fitSubagentsAnswer` в том же файле решает, влезает ли ответ в link-соединение; до правки он писал весь
  ответ в JSON на каждое чтение (5–6 ms при 300 Subagent-ах).
- Без него: каждое обновление для Linked machine строило JSON всего ответа только ради его длины.
- Требование: [Что делаем, пункт 2](../issues/247-subagents-не-держат-main-thread.md#что-делаем)
- Риски и пробелы test-ов: точность держит test, который сравнивает с `Buffer.byteLength(JSON.stringify(...))` на
  границе `maxBytes` и `maxBytes - 1`, с двухбайтовыми и четырёхбайтовыми символами. Кэш предполагает, что signal и file
  не меняются на месте; reader и маскер всегда делают новые объекты.

## 5. Что сознательно не меняли

- Scheduler (`src/main/push/scheduler.ts`): изменения во время идущего чтения уже сливаются в одно следующее чтение —
  `nextOf` даёт `Infinity`, пока чтение идёт. Новый test в `test/unit/push-scheduler.test.ts` закрепляет это.
- JSON всего ответа, который link-соединение шлёт Linked machine (`src/main/link/connection.ts`), — 11 ms при 300
  Subagent-ах: patch-ей у link-а нет (ticket 216).
- `claudeHome.close` 11,2 s и блоки `unknown` 250–300 ms — только разбор в «Итог» Ticket-а.

## 6. Как проверено

- `node scripts/vitest-electron.mjs test/contract/subagents-update-per-file.test.ts` — до правки exit 1 (на втором
  чтении маскер получил 307 текстов чужих Subagent-ов), после — exit 0.
- `node scripts/vitest-electron.mjs` на 26 файлах test-ов, импортирующих `src/main/ipc/claude-home`,
  `src/main/agent/session/masking` или `src/main/push/scheduler`, — exit 0; `main-thread-budget.test.ts` — exit 0.
- `WORFY_MEASURE_SUBAGENTS=1 node scripts/vitest-electron.mjs test/contract/subagents-update-cost.test.ts` — exit 0:
  замер по запросу, самый долгий блок обновления меньше 50 ms и для окна, и для Linked machine, при 100 и 300
  Subagent-ах. Путь Linked machine всё ещё растёт на JSON всего ответа в link-соединении (вне ticket-а, см. «Итог»).
- `pnpm lint`, `pnpm typecheck` — exit 0. Gate fast не запускался: в брифе он запрещён на этом Mac.
- Мутанты: без сравнения basis, без сохранения в кэш, с лишней запятой в `listBytes`, scheduler, читающий ключ во время
  чтения, — каждый даёт красный test.

## Проверить себя

1. Почему при чтении для Linked machine Subagent, которого не трогали, после того как Session вручную замаскировала
   новое слово, маскируется заново, а не берётся из кэша?
   - Строки: `src/main/agent/session/masking.ts:397-399`
   - Ответ: новое слово — в сохранённой таблице, новый маскер видит её в `before`, значит у него другой `basis`, и запись
     кэша с прежним basis не подходит.
2. Детекторы нашли ключ в изменившемся файле посреди чтения. Когда неизменившийся Subagent с тем же ключом, вклеенным
   в слово, получит placeholder?
   - Строки: `src/main/agent/session/masking.ts:397-399`
   - Ответ: со следующего чтения: в этом маскер заменяет только значения таблицы на момент своего создания (как и
     прежний код), а следующий маскер видит пополненную таблицу, у него другой `basis`, и кэш не подходит.
3. Почему окно этой Machine правка не затрагивает?
   - Строки: `src/main/ipc/claude-home.ts:527-533`
   - Ответ: у окна `maskers` равен null, и ответ только режется через `cutEach`; кэш по объекту там уже был с ticket 216.
