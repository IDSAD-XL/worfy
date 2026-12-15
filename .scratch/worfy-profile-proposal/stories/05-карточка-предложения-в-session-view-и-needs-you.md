# Code story — worfy-profile-proposal 05: Карточка предложения: поле, текущее и новое значение, причина, Accept и Decline

Kind: pr · Epic: worfy-profile-proposal · Ticket: 05 · PR: - · Language: ru

## 1. Что было не так

После Ticket-ов 02 и 03 предложение `profile_propose` приходит обычным запросом permission, и `PermissionCard` рисовала
его как любой запрос: заголовок «Permission request», subject `worfy:profile-change` и `input` как JSON. Владелец
читал поле, текущее и новое значение из JSON-а, а подпись после ответа была «Allowed» или «Denied», хотя кнопки
называются Accept и Decline.

- Требование: [Что происходит](../issues/05-карточка-предложения-в-session-view-и-needs-you.md#что-происходит)

## 2. Карточка узнаёт предложение только по точной форме

Code: `src/renderer/session/PermissionCard.tsx:107-123` · key lines: 114, 116, 118, 123

```tsx
const PROPOSAL_KEYS = ['current', 'field', 'proposed', 'reason']

/**
 * The proposal a request carries: profile_propose's request whose input has exactly the four keys, each of its
 * type; null for any other request, which the card draws as JSON.
 */
function proposalOf(request: PermissionRequestEvent): ProfileProposal | null {
  if (request.toolName !== PROFILE_PROPOSE || request.subject !== PROFILE_CHANGE_SUBJECT) return null
  const record = fields(request.input)
  if (record === null || Object.keys(record).sort().join() !== PROPOSAL_KEYS.join()) return null
  const { field, current, proposed, reason } = record
  if (typeof field !== 'string' || typeof reason !== 'string' || (proposed !== null && typeof proposed !== 'string')) return null
  return { field, current, proposed, reason }
}

/** A Profile value as the card shows it: JSON, so "" and null differ. */
const jsonValue = (value: unknown): string => JSON.stringify(value) ?? String(value)
```

- Что делает: признаёт предложением только запрос с `toolName` `profile_propose`, subject `worfy:profile-change` и
  `input` ровно из четырёх ключей нужных типов — ту форму, которую кладёт asker main
  (`src/main/agent/profile-change.ts`). `jsonValue` показывает Now и Proposed JSON-ом.
- Почему здесь: Ticket называет `PermissionCard.tsx` в «Где в коде»; правило «другая форма — JSON-ом» — п. 2 «Что
  делаем»; JSON-вид значений — п. 1. Проверка subject и «ровно четыре ключа» — решение этого PR: лишний ключ иначе
  спрятался бы за строками карточки.
- Без него: любая форма `input` с `toolName` `profile_propose` получила бы вид предложения, и лишние ключи или
  неверные типы скрылись бы; `"ci-ok"` и `ci-ok`, `""` и `null` выглядели бы одинаково.
- Требование: [Что делаем, п. 1–2](../issues/05-карточка-предложения-в-session-view-и-needs-you.md#что-делаем)
- Риски и пробелы test-ов: имя tool-а и subject записаны в renderer строками; если main их переименует, карточка
  молча вернётся к JSON-у. Тип `CanvasToolName` держит только имя tool-а, subject не держит ничто.

## 3. Строки Field, Now, Proposed, Reason и свёрнутая причина

Code: `src/renderer/session/PermissionCard.tsx:133-160` · key lines: 141, 144, 151, 155

```tsx
function ProposalReason({ reason }: { reason: string }) {
  const ref = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const [clamped, setClamped] = useState(false)
  // Measured again whenever its size changes: a card drawn in a hidden view has no height until it shows.
  useLayoutEffect(() => {
    const element = ref.current
    if (element === null || open) return
    const measure = () => setClamped(element.scrollHeight > element.clientHeight + 1)
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [reason, open])
  return (
    <>
      <div ref={ref} style={open ? undefined : REASON_FOLDED}>
        {reason}
      </div>
      {clamped || open ? (
        <button type="button" className="w-link" aria-expanded={open} onClick={() => setOpen((was) => !was)}>
          {open ? 'Show less' : 'Show all'}
        </button>
      ) : null}
    </>
  )
}
```

- Что делает: причина агента — текстовый узел React, без разметки и ссылок, свёрнута до четырёх строк; «Show all»
  есть, только когда строки что-то прячут. `ResizeObserver` меряет снова, когда у карточки появляется высота.
- Почему здесь: п. 1 «Что делаем» (причина — обычный текст, «Show all»); spec, «Безопасность» и «Риски» («Агент
  торопит владельца»). Образец свёртки — `QuotedPrompt.tsx`. Повторная мерка — находка self-check этого PR.
- Без него: длинная причина заняла бы карточку целиком; в карточке, нарисованной в скрытом view, мерка дала бы 0, и
  «Show all» не появился бы никогда — конец причины нельзя было бы прочесть.
- Требование: [Что делаем, п. 1](../issues/05-карточка-предложения-в-session-view-и-needs-you.md#что-делаем)
- Риски и пробелы test-ов: jsdom не меряет; test-ы подменяют `scrollHeight` и `ResizeObserver`. Настоящая свёртка
  на экране не проверена. Стили строк — inline: `session.css` нет в «Где в коде».

## 4. Подпись ответа: Accepted или Declined

Code: `src/renderer/session/PermissionCard.tsx:78-84` · key lines: 82

```tsx
function resolutionText(request: PermissionRequestEvent, resolution: Resolution): string {
  if (resolution === 'cancelled') return 'Cancelled'
  const option = request.options.find((each) => each.id === resolution)
  if (option === undefined) return resolution
  if (proposalOf(request) !== null) return PROPOSAL_RESOLVED[option.kind]
  return option.kind === 'allow_always' && request.productWrite !== undefined ? `Always allowed in ${request.productWrite.folder}` : RESOLVED[option.kind]
}
```

- Что делает: у предложения после ответа — «Accepted» или «Declined»; отмена остаётся «Cancelled».
- Почему здесь: Ticket, «Где в коде», «подписи ответа»; п. 1 «Что делаем».
- Без него: под кнопками Accept и Decline карточка писала бы «Allowed» и «Denied».
- Требование: [Что делаем, п. 1](../issues/05-карточка-предложения-в-session-view-и-needs-you.md#что-делаем)
- Риски и пробелы test-ов: `allow_always` у предложения не бывает (asker его не даёт); подпись для него — «Accepted»,
  test-а на это нет.

## 5. Что сознательно не меняли

- Строку Ask в Needs you: она уже `title` запроса, «Agent proposes <field> = <value>» (`src/main/asks/sources.ts`).
- Результат записи: своего карточка не рисует, он в ответе tool-а в строке вызова.
- Кнопки и read-only: прежние `writeAction` и подписи вариантов ответа.
- Перевод `docs/features/ru/`: по правилам проекта PR с поведением правит только английские страницы.

## 6. Как проверено

- `node scripts/vitest-electron.mjs test/unit/permission-card.test.tsx test/unit/project-panel-needs-you.test.tsx` —
  exit 1 до правки (8 красных), exit 0 после.
- Mutant-ы: без «ровно четырёх ключей», без «Accepted» / «Declined», значения без JSON, без проверки subject — все
  красные.
- 17 unit test-файлов, которые находит grep по `PermissionCard`, `needs-you`, `NeedsYou`, и `session-view` — exit 0; `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.

## Проверить себя

1. Почему агент не может спрятать данные, добавив в `input` пятый ключ?
   - Ответ: вид предложения дают только ровно четыре ключа; с пятым карточка рисует весь `input` JSON-ом.
   - Строки: `src/renderer/session/PermissionCard.tsx:116`
2. Как владелец отличит, что поле сейчас пустая строка, а не отсутствует?
   - Ответ: Now показан через `JSON.stringify`: `""` против `null`.
   - Строки: `src/renderer/session/PermissionCard.tsx:123`
3. Что случилось бы с длинной причиной в карточке, впервые нарисованной в скрытом view, без `ResizeObserver`?
   - Ответ: мерка при высоте 0 решила бы, что ничего не спрятано, и «Show all» не появился бы.
   - Строки: `src/renderer/session/PermissionCard.tsx:141`, `src/renderer/session/PermissionCard.tsx:144`
