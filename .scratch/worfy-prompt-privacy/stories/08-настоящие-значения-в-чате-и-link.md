# Code story — worfy-prompt-privacy 08: Чат: настоящие значения через канал `local`; Link видит только placeholder-ы

Kind: pr · Epic: worfy-prompt-privacy · Ticket: 08 · PR: - · Language: ru

## 1. Что было не так

События Session несут только placeholder-ы (`‹API_KEY_1›`), а таблица «placeholder → значение» лежит в хранилище
Ticket-а 04. Чату worfy неоткуда было взять настоящие значения: человек видел бы то же, что модель. Брать их через
событие или канал `project` нельзя: их слышит и Linked machine.

- Требование: [Что происходит](../issues/08-настоящие-значения-в-чате-и-link.md#что-происходит)

## 2. Канал таблицы с меткой `local`

Code: `src/shared/ipc/agent.ts:272-277` · key lines: 274, 276

```ts
export const agentMaskingTable = invokeChannel(
  'agent.maskingTable',
  z.object({ vendor: vendorIdSchema, id: sessionId }),
  z.object({ values: z.record(z.string(), z.string()) }),
  'local',
)
```

- Что делает: канал отдаёт таблицу Session по Vendor-у и id Session у Vendor-а — тому же ключу, что у `MaskingStore`.
  Метка `local`: адаптер Link регистрирует только каналы `link` и `project`, поэтому этот канал Linked machine закрыт.
- Почему здесь: файл и метка `local` названы в «Где в коде» и в «Что строить», пункт 1; закрытый для Linked machine
  канал — решение советника 5 и третий раунд решений владельца в spec.
- Без него: настоящие значения пришлось бы класть в события или канал `project`, и они дошли бы до Linked machine.
- Требование: [Что строить](../issues/08-настоящие-значения-в-чате-и-link.md#что-строить)
- Риски и пробелы test-ов: вход — id у Vendor-а; пока Session не получила его (`pending-…`), чат таблицу не спрашивает.

## 3. Обработчик читает таблицу из хранилища и отказывает клиенту без окна

Code: `src/main/ipc/agent.ts:360-365` · key lines: 363, 364

```ts
    // `local`: the link adapter never registers it. The check here keeps the values in, should a client without a
    // window ever reach the handler another way.
    defineHandler(agentMaskingTable, ({ vendor, id }, { event }) => {
      if (isRemoteCall(event)) throw new Error('the real values of a Session stay on this Machine')
      return { values: masking().table({ vendor, id }).snapshot().values }
    }),
```

- Что делает: отдаёт значения таблицы Session из `MaskingStore` — из файла, поэтому после перезапуска worfy ответ тот же.
  Вызов клиента без окна (а клиент Link — такой) отказан, даже если бы канал однажды открыли.
- Почему здесь: обработчики каналов `src/shared/ipc/agent.ts` живут в `src/main/ipc/agent.ts`; файла нет в «Где в
  коде», без него у канала нет обработчика. Вторая проверка поверх метки — выбор этого Ticket-а, в spec не записан.
- Без него: канал есть, но ответить нечем; без `isRemoteCall` ошибка в метке канала сразу открыла бы значения Link.
- Требование: [Готово, когда](../issues/08-настоящие-значения-в-чате-и-link.md#готово-когда)
- Риски и пробелы test-ов: хранилище — общее `sharedMaskingStore()`; что Ticket 03 пишет в тот же экземпляр, проверит
  его test.

## 4. Подстановка после разбора markdown

Code: `src/renderer/session/transcript-view.ts:240-255` · key lines: 244, 247, 252

```ts
function substitute(node: HastNode, values: MaskedValues): void {
  if (node.children === undefined) return
  node.children = node.children.flatMap((child): HastNode[] => {
    if (child.type !== 'text' || child.value === undefined) {
      substitute(child, values)
      return [child]
    }
    const parts = maskedParts(child.value, values)
    if (parts.length === 1 && typeof parts[0] === 'string') return [child]
    return parts.map((part) =>
      typeof part === 'string'
        ? { type: 'text', value: part }
        : { type: 'element', tagName: 'span', properties: { className: [MASKED_CLASS], title: part.placeholder, dataPlaceholder: part.placeholder, dataTestid: MASKED_TEST_ID }, children: [{ type: 'text', value: part.value }] },
    )
  })
}
```

- Что делает: rehype-plugin проходит по уже разобранному дереву сообщения и меняет каждый известный placeholder на
  `<span class="w-masked">` с настоящим значением и placeholder-ом в `title`. Текст и код — одинаково.
- Почему здесь: `transcript-view.ts` назван в «Где в коде» для подстановки; подставлять после разбора — выбор этого
  Ticket-а: значение со `*` или `_` не превращается в разметку.
- Без него: агент пишет markdown, и значение, вставленное в текст до разбора, могло бы сломать его вид.
- Требование: [Что строить](../issues/08-настоящие-значения-в-чате-и-link.md#что-строить)
- Риски и пробелы test-ов: строки tool call-ов не подставляются намеренно; prompt с комментариями к цитатам
  (`QuotedPrompt`) остаётся с placeholder-ами.

## 5. Когда чат спрашивает таблицу

Code: `src/renderer/session/transcript-view.ts:284-311` · key lines: 292, 296, 303

```ts
export function useMaskedValues(session: MaskedSessionRef | null, placeholders: ReadonlySet<string>): MaskedValues {
  const vendor = session?.vendor ?? null
  const id = session?.id ?? null
  const key = vendor === null || id === null ? null : `${vendor}:${id}`
  const [got, setGot] = useState<{ key: string; values: MaskedValues; asked: ReadonlySet<string> } | null>(null)
  const current = got !== null && got.key === key ? got : null
  const values = current?.values ?? NO_VALUES
  const missing = [...placeholders]
    .filter((placeholder) => !values.has(placeholder) && current?.asked.has(placeholder) !== true)
    .sort()
    .join(' ')
  useEffect(() => {
    if (vendor === null || id === null || key === null || missing === '' || windowMachine() !== null || !hasPreloadBridge()) return
    let live = true
    void invoke('agent.maskingTable', { vendor, id }).then((result) => {
      if (!live || !result.ok) return
      setGot((before) => ({
        key,
        values: new Map(Object.entries(result.value.values)),
        asked: new Set([...(before?.key === key ? before.asked : []), ...missing.split(' ')]),
      }))
    })
    return () => {
      live = false
    }
  }, [vendor, id, key, missing])
  return values
}
```

- Что делает: чат спрашивает таблицу, когда в тексте есть placeholder, которого нет ни в прошлом ответе, ни среди
  уже спрошенных. Окно на Linked machine (`windowMachine()`) не спрашивает вовсе.
- Почему здесь: `transcript-view.ts` назван в «Где в коде». Окно на Linked machine отправило бы канал `local` в main
  своей машины, где этой таблицы нет; не спрашивать — выбор этого Ticket-а.
- Без него: без `asked` каждый чужой placeholder (цитата из другой Session) вызывал бы новый запрос на каждое
  событие; без проверки окна — лишний вызов не на ту машину.
- Требование: [Что строить](../issues/08-настоящие-значения-в-чате-и-link.md#что-строить)
- Риски и пробелы test-ов: запроса по таймеру нет; значение, добавленное в таблицу без нового placeholder-а в тексте,
  не нужно — чат показывает только то, что в тексте.

## 6. Как проверено

- Новые test-ы до кода: `node scripts/vitest-electron.mjs test/contract/masking-link.test.ts test/unit/masking-chat.test.tsx`
  — exit 1, 12 красных; после — exit 0, 16 test-ов.
- Test-ы затронутых модулей (обработчики `agent`, Link, Markdown, Transcript, SessionView, read-only вид, хранилище
  Masking) — 55 файлов, exit 0. `pnpm typecheck` — exit 0; `pnpm lint` (с `check-personal`, `evidence-check`) — exit 0.
- Мутанты, все красные: обработчик без `isRemoteCall`, обработчик с Vendor-ом `claude` всегда, канал `project`/`read`
  вместо `local`, «As the model saw it» не убирает значения, окно на Linked machine спрашивает таблицу, без `asked`,
  подстановка пропускает `code`.

## Проверить себя

1. Почему настоящее значение не доходит до Linked machine, даже если адаптер Link однажды зарегистрирует этот канал?
   - Ответ: обработчик сам отказывает вызову клиента без окна (`isRemoteCall`), а клиент Link — именно такой.
   - Строки: `src/main/ipc/agent.ts:360-365`
2. Почему окно, которое показывает Linked machine, не спрашивает таблицу, хотя ответ всё равно был бы пустым?
   - Ответ: канал `local` из такого окна идёт в main своей машины, а не той, где идёт Session; чат там оставляет
     placeholder-ы и не делает лишний вызов.
   - Строки: `src/renderer/session/transcript-view.ts:295-296`
3. Почему подстановка идёт после разбора markdown, а не заменой в тексте?
   - Ответ: значение со знаками разметки, вставленное до разбора, стало бы разметкой; в дереве оно — просто текст узла.
   - Строки: `src/renderer/session/transcript-view.ts:240-255`
