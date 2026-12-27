# Code story — worfy-polish 507: Карточка Allow говорит, почему Claude Code спрашивает

Kind: pr · Epic: worfy-polish · Ticket: 507 · PR: - · Language: ru

## 1. Что было не так

Claude Code передаёт с запросом разрешения причину (`decisionReason`), но в событие `permission_request` она не попадала, и карточка её не показывала. Человек видел команду и кнопки, но не видел, почему команда не прошла сама.

- Требование: [Что делаем](../issues/507-allow-card-says-why.md#что-делаем)

## 2. Известная причина понятными словами

Code: `src/main/vendors/claude/ask-reason.ts:18-25` · key lines: 19, 22, 24

```ts
export function askReasonWords(raw: string): string {
  const known = KNOWN.get(raw.trim())
  if (known !== undefined) return known
  const unknown = UNKNOWN_TARGET.exec(raw.trim())
  if (unknown === null) return raw
  const [, command = 'rm', target] = unknown
  return `Claude Code cannot tell before the command runs what its ${command} would delete${target === undefined ? '' : `: ${target}`}`
}
```

- Что делает: три причины заменены целиком, `rm` с неизвестной заранее целью — по образцу, цель остаётся в тексте. Всё остальное возвращается как пришло.
- Почему здесь: слова принадлежат Claude Code, поэтому их переводит его driver; карточка о Vendor-е не знает (ADR-0094: driver каждого Vendor-а переводит его сообщения).
- Без него: человек читал бы «statically-unresolvable target».
- Требование: [Что делаем](../issues/507-allow-card-says-why.md#что-делаем)
- Риски и пробелы test-ов: Claude Code может поменять свои строки; тогда причина покажется его словами. Причина с добавленным текстом не считается известной, чтобы текст не пропал.

## 3. Причина уходит в событие

Code: `src/main/vendors/claude/session.ts:298-302` · key lines: 299

```ts
    options: offered,
    ...(reason === null ? {} : { reason: askReasonWords(reason) }),
    agent: text(options.agentID),
    ...(isChoice(toolName) ? { choice: true } : {}),
    signal: options.signal,
```

- Что делает: непустая причина становится полем `reason` запроса; gate кладёт его в событие, которое получает и окно, открытое позже.
- Почему здесь: `permissionAsk` уже собирает из ответа Claude Code остальные поля запроса.
- Без него: до карточки причина не доходит.
- Требование: [Что делаем](../issues/507-allow-card-says-why.md#что-делаем)
- Риски и пробелы test-ов: поле необязательное, событие без него читается. Маскирование для Linked machine берёт каждое поле, которое не названо исключением, поэтому отдельного кода нет; это держат `masking-link.test.ts` и `masking-unreadable.test.ts`. Настоящий Claude Code не запускался.

## 4. Одна строка на карточке

Code: `src/renderer/session/PermissionCard.tsx:287-291` · key lines: 288, 290

```ts
function reasonLine(reason: string): { text: string; whole: string | undefined } {
  const line = [...reason.replace(/[ \t\r\n]+/gu, ' ').trim()]
  const whole = visible(line.join(''))
  return line.length <= REASON_MAX ? { text: whole, whole: undefined } : { text: `${visible(line.slice(0, REASON_MAX).join(''))}…`, whole }
}
```

- Что делает: переводы строк становятся пробелами, невидимые символы пишутся как `\uXXXX`, после 300 символов стоит «…», а вся причина — в tooltip.
- Почему здесь: незнакомую причину может написать hook, и её длина и символы не известны заранее. Почему предел именно 300, не записано.
- Без него: длинная причина отодвинула бы кнопки, а символ смены направления переставил бы текст рядом с Allow.
- Требование: [Что делаем](../issues/507-allow-card-says-why.md#что-делаем)
- Риски и пробелы test-ов: конец длинной причины виден только в tooltip-е, то есть мышью.

## 5. Причина Codex

Code: `src/main/vendors/codex/approvals.ts:120-126` · key lines: 124

```ts
  const reason = text(request.params.reason)
  const common = {
    toolUseId: request.params.itemId,
    // The card shows it in place of the title: Codex's words, or the agent's own.
    description: reason === null ? null : visibleLines(reason),
    suggestions: [],
  }
```

- Что делает: `reason` Codex по-прежнему стоит под заголовком карточки, теперь с видимыми символами. Второй строки «Why it asks» нет.
- Почему здесь: карточка уже показывала эту причину вместо `title`; ticket просит показать её, а не повторить.
- Без него: символ смены направления в причине Codex менял бы порядок текста на карточке.
- Требование: [Что делаем](../issues/507-allow-card-says-why.md#что-делаем)
- Риски и пробелы test-ов: карточка запроса из park тоже берёт этот текст («Codex says: …»), отдельного test-а на символы в ней нет.

## 6. Что сознательно не меняли

Модель без человека читает прежнюю сырую причину. Карточка запроса, который Auto-approval отложил для владельца (park), причину Claude Code не показывает: на ней стоят правило и пути, а `src/main/agent/auto-approve/park.ts` не входит в файлы ticket-а.

- Требование: [Что делаем](../issues/507-allow-card-says-why.md#что-делаем)

## 7. Как проверено

- 48 test-файлов тронутых модулей: exit 0. Изменённые test-ы с `--repeats 9`: exit 0.
- 11 mutant-ов красные, среди них четыре с поведением до изменения.
- `pnpm typecheck`, `pnpm lint`: exit 0.
- Screenshot-ы карточки в headless Chromium, обе темы, без Electron.

- Требование: [Готово, когда](../issues/507-allow-card-says-why.md#готово-когда)

## Проверить себя

### 1. Почему известная причина, к которой Claude Code дописал текст, показывается его словами?
Ответ: сравнивается вся строка; перевод по началу потерял бы дописанное, а это может быть самое важное.
Строки: `src/main/vendors/claude/ask-reason.ts:18-25`

### 2. Почему у запроса Codex нет поля `reason`, хотя причина есть?
Ответ: она уже стоит на карточке как `description`; второе поле показало бы её дважды.
Строки: `src/main/vendors/codex/approvals.ts:120-126`
