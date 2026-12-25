# Code story — worfy-polish 457: Acceptance: решение владельца остаётся за своим пунктом, после Fail строка не застревает

Kind: pr · Epic: worfy-polish · Ticket: 457 · PR: - · Language: ru

## 1. Что было не так

Решение владельца держалось на номере пункта. Сообщение «Record owner check» ждёт в очереди Orchestrator-а, а Ticket за это время
меняют: добавили пункт выше, и Pass получал пункт, который никто не проверял. В окне так же переходили к чужому пункту набранные
слова. И отдельно: после Fail строка оставалась «Sent» до перезагрузки окна.

- Требование: [Что происходит и что делаем](../issues/457-acceptance-decision-stays-with-its-item.md#что-происходит-и-что-делаем)

## 2. Команда называет пункт не только номером

Code: `src/shared/actions/render-template.ts:258-261` · key lines: 260

```ts
  const rendered = renderTemplate(template, values, 'ownerCheck')
  if (!rendered.ok) return { enabled: false, reason: rendered.error }
  const hash = decision.itemHash !== undefined && template.trim() === PLUGIN_HARNESS_TEMPLATES.ownerCheck ? ` ${decision.itemHash}` : ''
  return { enabled: true, text: `${rendered.text.trim()}${hash}\n\n${ownerWordsParagraph(decision.words)}` }
```

- Что делает: дописывает к команде по умолчанию последнее слово, короткий hash текста пункта. Шаблон владельца уходит как есть.
- Почему здесь: ticket требует, чтобы команда несла hash необязательным последним словом. Почему это не placeholder, записано в «Итог»: worfy прежней сборки на Linked machine не читает настройки с незнакомым placeholder-ом.
- Без него: skill знал бы только номер и не отличил бы сдвинутый пункт.
- Требование: [Что происходит и что делаем](../issues/457-acceptance-decision-stays-with-its-item.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: с собственным шаблоном владельца защиты нет: skill решает по номеру, как раньше.

## 3. Skill отказывает, если под номером другой пункт

Code: `harness/skills/owner-check/record.cjs:37-39` · key lines: 39

```js
const first = itemOf(epic, nn, Number(itemArg))
if (first.why) stop(first.why)
if (hash !== "-" && itemTextHash(first.it.text) !== hash) stop(`item ${itemArg} of ${epic} ${nn} is not the item the owner decided on: its text has changed, or another item has this number now`)
```

- Что делает: берёт пункт по номеру из свежего файла Ticket-а и сравнивает hash его текста с тем, что пришёл в команде. Не совпал: `refused`, код выхода 1, до любой записи.
- Почему здесь: ticket называет `harness/skills/owner-check/SKILL.md`, а его блок запускает этот файл; проверка стоит до слов владельца и до `ticket evidence`, поэтому файл не тронут.
- Без него: непроверенный пункт получил бы `owner-check pass` и `[x]`, а при Fail появился бы rework Ticket с чужим текстом.
- Требование: [Что происходит и что делаем](../issues/457-acceptance-decision-stays-with-its-item.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: в открытую ветку дня skill до этого вливает базу, иначе hash сравнивался бы со старым текстом. Test исполняет оба блока в bash и zsh; как агент заполняет блок по тексту skill-а, не проверено.

## 4. main узнаёт о сдвиге по файлу Ticket-а

Code: `src/main/acceptance/service.ts:84-87` · key lines: 85, 86, 87

```ts
function itemOf(ticket: Ticket, decision: SentDecision): { item: EvidenceItem; changed: boolean } | null {
  const same = (ticket.evidence ?? []).filter((item) => itemTextHash(item.text) === decision.textHash)
  const item = same.find((each) => each.index === decision.item) ?? same[0]
  return item === undefined ? null : { item, changed: item.index !== decision.item }
```

- Что делает: ищет пункт с текстом решения, сначала под прежним номером. Нашёлся под другим: ставит `changed`, и строка говорит, что пункт изменился. Не нашёлся: решение ни на какой строке не показывается.
- Почему здесь: ticket называет `src/main/acceptance/service.ts` и требует, чтобы строка перестала быть «Sent». worfy не пишет в Ticket и ответа skill-а не разбирает.
- Без него: переехавший пункт читался бы «Sent» сутки, либо отметка легла бы на пункт, по которому владелец ничего не решал.
- Требование: [Что происходит и что делаем](../issues/457-acceptance-decision-stays-with-its-item.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: если skill записал строку до сдвига, а PR документов ещё не влит, строка тоже говорит «may not be recorded». О переписанном пункте строка молчит: от удалённого его не отличить.

## 5. Слова принадлежат пункту, а не номеру

Code: `src/renderer/acceptance/AcceptanceView.tsx:223-224` · key lines: 223, 224

```tsx
  const words = typedFor(store, row)?.words ?? ''
  const kept = keptWords(store, row).filter((each) => each.words.trim() !== '')
```

- Что делает: хранит набранное по тексту пункта. В поле стоят слова текущего пункта, слова остальных показаны под полем с текстом их пункта.
- Почему здесь: ticket называет `AcceptanceView.tsx` и требует, чтобы слова остались видны и на новый пункт не ушли.
- Без него: комментарий о прежнем пункте ушёл бы с решением по новому.
- Требование: [Что происходит и что делаем](../issues/457-acceptance-decision-stays-with-its-item.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: слова лежат в store окна и переживают переход на другую строку (ticket 448); закрытое окно их теряет.

## 6. Отметка окна не ставится после отметки main

Code: `src/renderer/acceptance/useAcceptance.ts:297-312` · key lines: 300, 310

```ts
  let marked = false
  const off = useAcceptanceStore.subscribe(({ state }) => {
    const now = rowAt(state, key)
    if (now?.kind === 'item' && now.sent?.state === 'sent') marked = true
  })
  const result = await invoke('actions.ownerCheck', { projectId, epic, num, item: row.item.index, itemText: row.item.text, verdict, ...where, words })
  off()
  useAcceptanceStore.setState((store) => {
    const rest = { sending: without(store.sending, key) }
    if (!result.ok) return { ...rest, refused: withKept(store.state, store.refused, row, { ...decided, reason: failureReason('actions.ownerCheck', result.error) }) }
    const rows = shownRows(store.state, store.open)
    const at = rows.findIndex((each) => rowKey(each) === key)
    const next = at >= 0 && at + 1 < rows.length ? rowKey(rows[at + 1]!) : store.selected
    const sentHere = !marked && stillUnmarked(row, rowAt(store.state, key)) ? { ...store.sentHere, [key]: verdict } : store.sentHere
    const typed = typedFor(store, row)?.words.trim() === words ? withWords(store, row, '') : store.typed
    return { ...rest, sentHere, typed, selected: store.selected === key ? next : store.selected }
```

- Что делает: пока main отвечает, следит, не пришла ли его отметка. Пришла: своей отметки окно не ставит, даже если отметка main уже снята.
- Почему здесь: ticket описывает порядок событий: очередь с отметкой приходит раньше ответа на вызов.
- Без него: отметка окна появлялась бы последней, и снять её было бы некому.
- Требование: [Что происходит и что делаем](../issues/457-acceptance-decision-stays-with-its-item.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: порядок событий задаёт test; настоящий main в окне не запускался.

## 7. Когда отметка окна уходит

Code: `src/renderer/acceptance/useAcceptance.ts:183-185` · key lines: 184, 185

```ts
function stillUnmarked(before: AcceptanceRow | undefined, after: AcceptanceRow | undefined): boolean {
  if (before?.kind !== 'item' || after?.kind !== 'item' || after.sent !== null) return false
  return before.item.text === after.item.text && ownerLines(before) === ownerLines(after)
```

- Что делает: решает, подходит ли ещё строка к отметке: у main отметки нет, текст пункта тот же, новой строки `owner-check` нет.
- Почему здесь: ticket требует снимать отметку; место названо в «Где в коде» как `src/renderer/acceptance/`.
- Без него: отметка держалась бы после записанного Fail или перешла бы к пункту, занявшему номер.
- Требование: [Что происходит и что делаем](../issues/457-acceptance-decision-stays-with-its-item.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: своя отметка нужна только когда main не смог сохранить свою; этот отказ main в test-ах окна изображён отсутствием события.

## 8. Что сознательно не меняли

- Шаблон по умолчанию прежний, сохранённые настройки не мигрируют.
- Команда без hash работает как раньше.
- Имя rework Ticket-а и его строка `Source:` по-прежнему держатся на номере пункта; следствие записано в «Итог» ticket-а.

## 9. Как проверено

- Новые test-ы на базе ee1f15a52: exit 1, с исправлением exit 0, с `--repeats 9` exit 0.
- 46 test-файлов затронутых модулей, 10 shell test-ов Harness, `pnpm typecheck`, `pnpm lint`: exit 0.
- 26 mutant-ов, все красные. gate fast не запускался: полный run делает CI. Настоящие Claude Code и Codex, e2e и Windows не проверялись.

## Проверить себя

### 1. Владелец нажал Pass на пункте 2, и выше добавили новый пункт. Что будет с Ticket-ом и что увидит владелец?
Ответ: skill возьмёт пункт 2, увидит другой hash и ничего не запишет. Решение покажется на пункте 3 с тем же текстом, со словами, что пункт изменился или переехал.
Строки: `src/main/acceptance/service.ts:84-87`

### 2. Почему hash не дописывается к шаблону, который владелец изменил сам?
Ответ: последнее слово знает только skill `owner-check`. Чужая команда получила бы аргумент, которого не ждёт.
Строки: `src/shared/actions/render-template.ts:258-261`

### 3. main прислал отметку «Sent», потом снял её, и только затем пришёл ответ на вызов. Почему Pass активен?
Ответ: окно запомнило, что отметка main уже была, и своей не ставит. По одной только текущей строке этого не узнать: отметки в ней уже нет.
Строки: `src/renderer/acceptance/useAcceptance.ts:297-312`
