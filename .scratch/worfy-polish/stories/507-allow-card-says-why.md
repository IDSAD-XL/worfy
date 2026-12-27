# Code story — worfy-polish 507: Карточка Allow говорит, почему Claude Code спрашивает

Kind: pr · Epic: worfy-polish · Ticket: 507 · PR: - · Language: ru

## 1. Что было не так

Claude Code передаёт с запросом разрешения причину (`decisionReason`), но в событие `permission_request` она не попадала, и карточка её не показывала. Человек видел команду и кнопки, но не видел, почему команда не прошла сама.

- Требование: [Что делаем](../issues/507-allow-card-says-why.md#что-делаем)

## 2. Известная причина понятными словами

Code: `src/main/vendors/claude/ask-reason.ts:22-31` · key lines: 23, 26, 29

```ts
export function askReason(given: string | undefined): string | null {
  const raw = stripVTControlCharacters(given ?? '').trim()
  if (raw === '') return null
  const known = KNOWN.get(raw)
  if (known !== undefined) return known
  const unknown = UNKNOWN_TARGET.exec(raw)
  if (unknown === null) return raw
  const [, command = 'rm', target] = unknown
  return `Claude Code cannot tell before the command runs what its ${command} would delete${target === undefined ? '' : `: ${target}`}`
}
```

- Что делает: сначала убирает коды терминала. Три причины заменены целиком, `rm` с неизвестной заранее целью — по образцу, цель остаётся в тексте. Остальное возвращается без перевода, пустое — как отсутствие причины.
- Почему здесь: слова принадлежат Claude Code, поэтому их переводит его driver (ADR-0094). Коды убираются до события: типы SDK говорят, что причина может их нести, а Masking не узнаёт ключ сразу после такого кода.
- Без него: человек читал бы «statically-unresolvable target», а ключ после `ESC[1m` ушёл бы на Linked machine открытым.
- Требование: [Что делаем](../issues/507-allow-card-says-why.md#что-делаем)
- Риски и пробелы test-ов: Claude Code может поменять свои строки; тогда причина покажется его словами. Причина с добавленным текстом не считается известной, чтобы текст не пропал.

## 3. Причина уходит в событие

Code: `src/main/vendors/claude/session.ts:298-302` · key lines: 299

```ts
    options: offered,
    ...(reason === null ? {} : { reason }),
    agent: text(options.agentID),
    ...(isChoice(toolName) ? { choice: true } : {}),
    signal: options.signal,
```

- Что делает: причина становится полем `reason` запроса; gate кладёт его в событие, которое получает и окно, открытое позже.
- Почему здесь: `permissionAsk` уже собирает из ответа Claude Code остальные поля запроса.
- Без него: до карточки причина не доходит.
- Требование: [Что делаем](../issues/507-allow-card-says-why.md#что-делаем)
- Риски и пробелы test-ов: поле необязательное, событие без него читается. Маскирование для Linked machine берёт каждое поле, которое не названо исключением, поэтому отдельного кода нет; это держат `masking-link.test.ts` и `masking-unreadable.test.ts`. Настоящий Claude Code не запускался.

## 4. Длина считается так, как текст виден

Code: `src/renderer/session/PermissionCard.tsx:288-298` · key lines: 292, 293, 294

```ts
function shownTo(line: string, max: number): { text: string; cut: boolean } {
  let text = ''
  let length = 0
  for (const character of line) {
    const shown = visible(character)
    length += shown === character ? 1 : shown.length
    if (length > max) return { text: `${text}…`, cut: true }
    text += shown
  }
  return { text, cut: false }
}
```

- Что делает: заменяет невидимые символы на `\uXXXX` по одному и останавливается на пределе, не разрезая замену. Для карточки предел 300, для tooltip-а 2000.
- Почему здесь: незнакомую причину может написать hook, и её длина и символы не известны заранее. Почему пределы именно такие, не записано; второй назван в review.
- Без него: 300 невидимых символов дали бы на карточке 1800, а причина в мегабайт целиком ушла бы в tooltip.
- Требование: [Что делаем](../issues/507-allow-card-says-why.md#что-делаем)
- Риски и пробелы test-ов: конец длинной причины виден только в tooltip-е, то есть мышью.

## 5. Причина Codex уходит как есть

Code: `src/main/vendors/codex/approvals.ts:120-125` · key lines: 123

```ts
  const common = {
    toolUseId: request.params.itemId,
    // As Codex gave it: Masking reads it before a Linked machine does, and the card spells out its hidden characters.
    description: text(request.params.reason),
    suggestions: [],
  }
```

- Что делает: `reason` Codex остаётся в `description` без изменений. Невидимые символы заменяет карточка, когда рисует описание. Второй строки «Why it asks» нет.
- Почему здесь: Masking читает событие раньше Linked machine и должен видеть исходный текст. Замена в main ставила бы букву из `\u200B` вплотную к слову.
- Без него: слово из списка Project-а после невидимого символа ушло бы на Linked machine открытым.
- Требование: [Что делаем](../issues/507-allow-card-says-why.md#что-делаем)
- Риски и пробелы test-ов: вопрос Codex о вызове MCP tool (`mcpToolAsk`) заменяет символы в main, как и до этого PR; здесь это не менялось.

## 6. Что сознательно не меняли

Модель без человека читает прежнюю сырую причину. Карточка запроса, который Auto-approval отложил для владельца (park), причину Claude Code не показывает: на ней стоят правило и пути, а `src/main/agent/auto-approve/park.ts` не входит в файлы ticket-а.

- Требование: [Что делаем](../issues/507-allow-card-says-why.md#что-делаем)

## 7. Как проверено

- 48 test-файлов тронутых модулей: exit 0. Изменённые test-ы с `--repeats 9`: exit 0.
- 11 mutant-ов первой версии красные. После review ещё 6, по пунктам в «Итог» ticket-а, тоже красные.
- `pnpm typecheck`, `pnpm lint`: exit 0.
- Screenshot-ы карточки в headless Chromium, обе темы, без Electron.

- Требование: [Готово, когда](../issues/507-allow-card-says-why.md#готово-когда)

## Проверить себя

### 1. Почему известная причина, к которой Claude Code дописал текст, показывается его словами?
Ответ: сравнивается вся строка; перевод по началу потерял бы дописанное, а это может быть самое важное.
Строки: `src/main/vendors/claude/ask-reason.ts:22-31`

### 2. Почему невидимые символы причины Codex заменяет карточка, а не main?
Ответ: Masking читает событие до карточки; замена в main склеила бы `\u200B` со словом, и слово ушло бы на Linked machine открытым.
Строки: `src/main/vendors/codex/approvals.ts:120-125`
