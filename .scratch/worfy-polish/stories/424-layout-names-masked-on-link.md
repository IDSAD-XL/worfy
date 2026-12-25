# Code story — worfy-polish 424: Linked machine получает имя внешней Session в Layout через Masking

Kind: pr · Epic: worfy-polish · Ticket: 424 · PR: - · Language: ru

## 1. Что было не так

Node внешней Session хранит её имя, а оно часто взято из первого сообщения. Список Session прятал в имени то, что прячет Masking, а Layout отдавал Linked machine то же имя как есть.

- Требование: [Что происходит](../issues/424-layout-names-masked-on-link.md#что-происходит)

## 2. Изменение Layout: окну как есть, Linked machine через Masking

Code: `src/main/ipc/layout.ts:34-41` · key lines: 38, 39, 40

```ts
store.onChange(({ projectId, layout, revision, op, screen }) => {
  const change = { projectId, layout, revision, op, screen }
  let linked: LayoutChangeEvent | undefined
  toEveryWindow((client) => {
    if (!isRemoteCall({ sender: client })) return emit(client, layoutChanged, change)
    linked ??= linkedLayouts.change(change)
    emit(client, layoutChanged, readOnlyClient(client) ? changeWithoutUrls(linked) : linked)
  })
```

- Что делает: окну своей Machine посылает изменение без правок. Для Linked machine делает одну замаскированную копию на всех; у машины с доступом только на чтение из неё убирается ещё и адрес Browser-а.
- Почему здесь: файл назван в ticket-е. Ответы `layout.get`, `layout.apply` и `layout.restoreBatch` идут через `shownTo` в этом же файле.
- Без него: каждое перетаскивание посылало бы Linked machine имена всех внешних Session открытым текстом.
- Требование: [Что делаем](../issues/424-layout-names-masked-on-link.md#что-делаем)
- Риски и пробелы test-ов: две настоящие машины не проверялись, в test-е Linked machine — клиент без сети.

## 3. Имя маскируется один раз

Code: `src/main/layout/linked.ts:105-116` · key lines: 110, 114, 116

```ts
      for (const { id, name } of named) {
        const key = keyOf(id, name)
        if (now.has(key)) continue
        const basis = basisOf(id)
        const kept = before?.get(key)
        if (kept !== undefined && basis !== null && kept.basis === basis) {
          now.set(key, kept)
          continue
        }
        const text = textsOf({ id, cwd })((mask) => mask(withoutCutWord(name)))
        now.set(key, { text, basis: text === NOT_SHOWN ? null : basis })
        if (text !== name) this.sent.set(keyOf(projectId, id, text), name)
```

- Что делает: берёт прежний результат, если не сменились ни имя, ни настройки Masking, ни таблица Session. Иначе маскирует через `linkedAnswer` и запоминает, какое имя стоит за посланным.
- Почему здесь: ticket просит не маскировать заново то, что не изменилось: `layout.changed` идёт часто.
- Без него: каждое изменение маскировало бы все имена заново. Первый проход по 200 внешним Session занял 44 мс, следующие, с памятью, — 3 мс.
- Требование: [Что делаем](../issues/424-layout-names-masked-on-link.md#что-делаем)
- Риски и пробелы test-ов: таблица каждой Session читается при каждом изменении, чтобы заметить новое значение; время измерено один раз и test-ом не держится.

## 4. Node, который вернулся с Linked machine

Code: `src/main/layout/linked.ts:83-91` · key lines: 86, 87, 88

```ts
  fromLinked(projectId: string, op: LayoutOp): LayoutOp {
    const named = op.op === 'create' ? nameIn(op.node) : null
    if (op.op !== 'create' || named === null) return op
    const name = this.sent.get(keyOf(projectId, named.id, named.name))
    if (name !== undefined) return { ...op, node: { ...op.node, data: { ...op.node.data, name } } }
    if (named.name !== NOT_SHOWN && named.name.match(PLACEHOLDER) === null) return op
    const data = { ...op.node.data }
    delete data.name
    return { ...op, node: { ...op.node, data } }
```

- Что делает: в операции `create` с Linked machine меняет посланное имя на настоящее. Имя с placeholder-ом, которого main не посылал, убирает.
- Почему здесь: ticket требует не записать placeholder вместо имени. Он предлагает взять имя из Layout, но после Remove этого Node там уже нет.
- Без него: ⌘Z на Linked machine записал бы в Layout «Call ‹WORD_1› back», и так его увидела бы и своя Machine.
- Требование: [Что делаем](../issues/424-layout-names-masked-on-link.md#что-делаем)
- Риски и пробелы test-ов: память живёт до перезапуска worfy; после него имя с placeholder-ом убирается, и Node показывает имя из истории Session.

## 5. Что сознательно не меняли

Текст заметки и название Card уходят как есть: их человек положил на Canvas сам. Имена, записанные с placeholder-ами до этого исправления, не чинятся.

- Требование: [Что делаем](../issues/424-layout-names-masked-on-link.md#что-делаем)

## 6. Как проверено

- `node scripts/vitest-electron.mjs` на новом файле test-ов с `--repeats 9`: exit 0; 17 из 22 test-ов красные без исправления.
- `node scripts/vitest-electron.mjs` на 190 файлах test-ов Layout, Trash, Masking и связи: exit 0; 2 из них пропускают себя сами.
- `pnpm typecheck`: exit 0; `pnpm lint`: exit 0. 29 mutant-ов красные.

- Требование: [Готово, когда](../issues/424-layout-names-masked-on-link.md#готово-когда)

## Проверить себя

### 1. Почему настоящее имя берётся из памяти о посланном, а не из Layout?
Ответ: ⌘Z приходит после Remove, и этого Node в Layout уже нет.
Строки: `src/main/layout/linked.ts:86-87`

### 2. Человек добавил слово в список Project-а и подвинул Node. Что увидит Linked machine?
Ответ: имя со спрятанным словом: настройки сменились, и прежний результат не подходит.
Строки: `src/main/layout/linked.ts:108-114`

### 3. Почему имя, которое не удалось замаскировать, не запоминается как готовое?
Ответ: чтобы следующее изменение попробовало снова, а не посылало «Not shown here» до перезапуска.
Строки: `src/main/layout/linked.ts:114-115`
