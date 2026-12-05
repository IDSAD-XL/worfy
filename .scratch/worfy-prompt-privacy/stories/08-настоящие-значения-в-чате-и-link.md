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
- Риски и пробелы test-ов: хранилище — общее `appMaskingStore()` Ticket-а 05; что Ticket 03 пишет в тот же экземпляр,
  проверит его test.

## 4. Подстановка после разбора markdown

Code: `src/renderer/session/transcript-view.ts:242-258` · key lines: 247, 250, 255

```ts
function substitute(node: HastNode, values: MaskedValues): void {
  if (node.children === undefined) return
  node.children = node.children.flatMap((child): HastNode[] => {
    if (child.type !== 'text' || child.value === undefined) {
      // A link keeps its placeholders: the address it shows is the address it opens (its href holds the placeholder).
      if (child.tagName !== 'a') substitute(child, values)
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
  `<span class="w-masked">` с настоящим значением и placeholder-ом в `title` и `data-placeholder`. Текст и код —
  одинаково; внутрь ссылки (`a`) не заходит.
- Почему здесь: `transcript-view.ts` назван в «Где в коде» для подстановки; подставлять после разбора — выбор этого
  Ticket-а: значение со `*` или `_` не превращается в разметку. Ссылку не трогать — находка раунда 1 review: `href`
  держит placeholder, и показанный адрес не совпал бы с открываемым.
- Без него: агент пишет markdown, и значение, вставленное в текст до разбора, могло бы сломать его вид; со входом в `a`
  ссылка показывала бы один адрес, а открывала другой.
- Требование: [Что строить](../issues/08-настоящие-значения-в-чате-и-link.md#что-строить)
- Риски и пробелы test-ов: строки tool call-ов не подставляются намеренно; prompt с комментариями к цитатам
  (`QuotedPrompt`) остаётся с placeholder-ами.

## 5. Когда чат спрашивает таблицу

Code: `src/renderer/session/transcript-view.ts:287-314` · key lines: 295, 299, 306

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

## 6. Цитата комментария — в тексте, который получила модель

Code: `src/renderer/session/quote-text.ts:23-35` · key lines: 29, 31

```ts
function pieces(element: HTMLElement): Piece[] {
  const walker = element.ownerDocument.createTreeWalker(element, 4 /* NodeFilter.SHOW_TEXT */)
  const out: Piece[] = []
  let lastSpan: HTMLElement | null = null
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    const text = node as Text
    const span = maskedSpan(text, element)
    if (span === null) out.push({ node: text, quoted: text.data, masked: false })
    else out.push({ node: text, quoted: span === lastSpan ? '' : (span.getAttribute(MASKED_PLACEHOLDER) ?? ''), masked: true })
    lastSpan = span
  }
  return out
}
```

- Что делает: текст сообщения для комментариев к цитатам собирается из текстовых узлов, и показанное скрытое значение
  идёт в него своим placeholder-ом. На этом тексте `QuoteComments.tsx` считает цитату, её смещения и подсветку
  (`quoteText`, `quoteOffset`, `quoteRange`).
- Почему здесь: находка раунда 1 review: цитата бралась из `textContent`, где после подстановки стоит настоящее
  значение, и черновик уходил в localStorage окна; spec — «Черновик хранит только placeholder-ы».
- Без него: черновик комментария хранит секрет в файлах Local Storage, а смещения после «As the model saw it» указывают
  не на те слова.
- Требование: [spec, Где маскируется](../spec.md#где-маскируется)
- Риски и пробелы test-ов: подсветку через CSS Custom Highlight API jsdom не рисует; test проверяет диапазоны, которые
  ей передаются.

## 7. Как проверено

- Новые test-ы до кода: `node scripts/vitest-electron.mjs test/contract/masking-link.test.ts test/unit/masking-chat.test.tsx`
  — exit 1, 12 красных; после — exit 0, 16 test-ов.
- Test-ы затронутых модулей (обработчики `agent`, Link, Markdown, Transcript, SessionView, read-only вид, комментарии к
  цитатам, хранилище Masking) — 59 файлов, exit 0. `pnpm typecheck` — exit 0; `pnpm lint` (с `check-personal`,
  `evidence-check`) — exit 0.
- Мутанты, все красные: обработчик без `isRemoteCall`, обработчик с Vendor-ом `claude` всегда, канал `project`/`read`
  вместо `local`, «As the model saw it» не убирает значения, окно на Linked machine спрашивает таблицу, без `asked`,
  подстановка пропускает `code`.
- Раунд 1 review: новые test-ы до правок — exit 1 (ссылка и черновик цитаты). Мутанты раунда, все красные: span
  значения считается обычным текстом, подстановка входит в `a`, `masking={null}` в `SessionView.tsx` и в
  `ExternalSessionPanel.tsx`, ключ — живой id вместо id у Vendor-а, prompt и ответ Product Session без подстановки;
  мутант «начало внутри значения не берёт его целиком» сначала выжил — test усилен.

## Проверить себя

1. Почему настоящее значение не доходит до Linked machine, даже если адаптер Link однажды зарегистрирует этот канал?
   - Ответ: обработчик сам отказывает вызову клиента без окна (`isRemoteCall`), а клиент Link — именно такой.
   - Строки: `src/main/ipc/agent.ts:360-365`
2. Почему окно, которое показывает Linked machine, не спрашивает таблицу, хотя ответ всё равно был бы пустым?
   - Ответ: канал `local` из такого окна идёт в main своей машины, а не той, где идёт Session; чат там оставляет
     placeholder-ы и не делает лишний вызов.
   - Строки: `src/renderer/session/transcript-view.ts:298-299`
3. Почему подстановка идёт после разбора markdown, а не заменой в тексте?
   - Ответ: значение со знаками разметки, вставленное до разбора, стало бы разметкой; в дереве оно — просто текст узла.
   - Строки: `src/renderer/session/transcript-view.ts:242-258`

## 8. Что нашёл review и что осталось

> VERIFIED
>
> Narrow round 3 of worfy-prompt-privacy 08 (real values in the chat through a `local` channel, a Linked machine sees only placeholders), head d58575038, one reviewer (tests lens), delta after round 2 plus the rebase onto main with #2634.
>
> - The round-2 med is fixed: the mutant `{ vendor: 'claude' as const, … }` at src/renderer/session/ExternalSessionPanel.tsx:154 is now red — the new case «of a Codex Node asks with Codex and the thread id» in test/unit/masking-session-views.test.tsx fails (exit 1); reverted.
> - One Masking store instance: `git diff origin/main d58575038 -- src/main/masking/store.ts` is empty, `sharedMaskingStore()` is gone, the `agent.maskingTable` handler takes `appMaskingStore` by default (src/main/ipc/agent.ts:255), and no other `new MaskingStore(` exists in src/.
> - Round 1 and 2 fixes (quote text over placeholders, links keep the placeholder, Session views and Product Session chat covered) stand as verified in round 2.
>
> Noted (low, not blocking): no test pins that the agent.maskingTable handler defaults to appMaskingStore (src/main/ipc/agent.ts:255); test/unit/masking-link.test.ts:183–202 cannot go red on a mutant of this diff.
>
> Commands (reviewer, head d58575038): pnpm install --frozen-lockfile exit 0; masking-session-views, masking-link, masking-chat, masking-quote-comments exit 0 (26 tests); masking-store (unit and contract), masking-settings, main-ipc-wiring exit 0 (39 tests); pnpm typecheck exit 0. Implementer: 60 touched test files exit 0, pnpm typecheck 0, pnpm lint 0, story-check 0.
>
> Review depth: medium — ticket «Кто:» line
> Review tokens: 132421

Code: `src/renderer/session/ExternalSessionPanel.tsx:154-154` · key lines: 154

```tsx
  const masking = isVendorId(maskedVendor) ? { vendor: maskedVendor, id: sessionId } : null
```

Code: `src/main/ipc/agent.ts:255-255` · key lines: 255

```ts
  masking: () => MaskingStore = appMaskingStore,
```
