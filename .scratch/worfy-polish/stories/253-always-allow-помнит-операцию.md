# Code story — worfy-polish 253: "Always allow" в Session помнит операцию, а не весь инструмент

Kind: pr · Epic: worfy-polish · Ticket: 253 · PR: - · Language: ru

## 1. Что было не так

Gate permission-ов Session запоминал ответ "Always allow" по `subject` request-а, а driver Claude ставил в `subject` имя
инструмента. Одно "Always allow" на `npm test` пропускало потом любой Bash этой Session, одно "Always allow" на запись
одного файла — запись в любой файл. Это важно в режимах Accept edits, Ask before tools и Plan only.

- Требование: [Что происходит](../issues/253-always-allow-помнит-операцию.md#что-происходит)

## 2. Что запоминает "Always allow" одного вызова Claude

Code: `src/main/vendors/claude/session.ts:133-150` · key lines: 136, 141, 146, 147, 149

```ts
export function claudeAlwaysScope(toolName: string, input: Record<string, unknown>): AlwaysScope | null {
  if (SHELL_TOOLS.has(toolName)) {
    const command = input['command']
    return typeof command === 'string' && command !== '' ? { key: scopeKey(toolName, command), label: 'Always allow this command' } : null
  }
  const field = FILE_TOOLS[toolName]
  if (field !== undefined) {
    const path = input[field]
    return typeof path === 'string' && path !== '' ? { key: scopeKey(toolName, path), label: 'Always allow edits of this file' } : null
  }
  if (toolName === 'WebFetch') {
    const url = input['url']
    if (typeof url !== 'string' || url === '') return null
    const host = URL.canParse(url) ? new URL(url).host : ''
    return { key: scopeKey(toolName, host !== '' ? host : url), label: 'Always allow this host' }
  }
  return { key: toolName, label: 'Always allow this tool' }
}
```

- Что делает: по инструменту и его input-у даёт ключ gate-а и подпись кнопки. Bash и PowerShell — инструмент и точная
  строка команды; Edit, MultiEdit, Write — `file_path`, NotebookEdit — `notebook_path`; WebFetch — host из `url`
  (URL без host-а или невалидный — сама строка); прочие инструменты — имя, как раньше. Инструмент и цель разделяет NUL,
  которого нет в именах инструментов. Shell или файловый вызов без строки цели получает `null`: "Always allow" не
  предлагается.
- Почему здесь: ticket называет `src/main/vendors/claude/session.ts` в «Где в коде»; виды инструментов и выбор ключа
  записаны в «Что делаем», пункт 1. Отказ от "Always allow" без цели повторяет `CODEX_UNNAMED_APPROVAL_OPTIONS`.
- Без него: ключ остаётся именем инструмента, и одна команда открывает все.
- Требование: [Что делаем, пункты 1 и 2](../issues/253-always-allow-помнит-операцию.md#что-делаем)
- Риски и пробелы test-ов: одна и та же операция в разной записи (относительный и абсолютный путь, лишний пробел в
  команде) — разные ключи и снова вопрос; это сторона безопасная. Ключ WebFetch не различает http и https одного
  host-а.

## 3. canUseTool передаёт ключ и подпись

Code: `src/main/vendors/claude/session.ts:184-189` · key lines: 184, 185, 188

```ts
    const scope = options.suppressAlwaysAllowRule === true ? null : claudeAlwaysScope(toolName, input)
    const offered = CLAUDE_PERMISSION_OPTIONS.flatMap((option) => (option.kind !== 'allow_always' ? [{ ...option }] : scope === null ? [] : [{ ...option, label: scope.label }]))
    const picked = await asker.ask({
      subject: toolName,
      ...(scope === null ? {} : { remember: scope.key }),
      toolName,
```

- Что делает: `subject` карточки остаётся именем инструмента, ключ идёт отдельным полем `remember` в `PermissionAsk`;
  опция `always_allow` получает подпись своего вида или выпадает, когда Claude Code её запрещает или цели нет.
- Почему здесь: `remember` не попадает в событие `permission_request` — gate собирает событие по полям; карточка,
  Needs you и e2e читают `subject` как раньше.
- Без него: gate не знает ключа, кнопка говорит просто "Always allow".
- Требование: [Что делаем, пункты 1 и 2](../issues/253-always-allow-помнит-операцию.md#что-делаем)
- Риски и пробелы test-ов: id опции прежний (`always_allow`), поэтому ответы и `agent.permission` не меняются.

## 4. Gate помнит ключ

Code: `src/main/agent/permissions.ts:194-202` · key lines: 196, 200

```ts
    this.settle(requestId, { kind: 'option', id: optionId })
    if (option.kind === 'allow_always' && !pending.productWrite) {
      this.remembered.set(pending.key, optionId)
      // Other requests of the same key already open (parallel Subagents) are covered too: a new
      // request of it would go through without asking, so these do not wait for an answer either.
      for (const [otherId, other] of [...this.open]) {
        if (other.questions === null && !other.parked && !other.productWrite && other.key === pending.key) this.settle(otherId, { kind: 'option', id: optionId })
      }
    }
```

- Что делает: запоминает ключ (`remember`, иначе `subject`) и закрывает открытые requests того же ключа; request того же
  инструмента с другой командой ждёт своего ответа. Путь `productWrite` и parked requests не трогаются, как раньше.
- Почему здесь: ticket называет `src/main/agent/permissions.ts`; gate общий для Claude и Codex, и у Codex ключ остаётся
  `subject` — команда или список файлов.
- Без него: открытый request `rm -rf build` закрылся бы ответом на `npm test`.
- Требование: [Что делаем, пункт 3](../issues/253-always-allow-помнит-операцию.md#что-делаем)
- Риски и пробелы test-ов: нет.

## 5. Что сознательно не меняли

- Отозвать запомненное "Always allow" во время Session по-прежнему нельзя: у `alwaysAllowed()` нет вызывающего кода —
  follow-up в ticket-е.
- Codex: его `subject` уже команда или файлы, approval без имени "Accept for this Session" не предлагает.
- `docs/features/ru/sessions.md` не правился: по ADR-0088 перевод не считается.

## 6. Как проверено

- `node scripts/vitest-electron.mjs` на `test/unit/claude-permission-options.test.ts`, `test/contract/permissions.test.ts`,
  `test/unit/permission-card.test.tsx` и соседних файлах gate-а — exit 0.
- 8 мутантов (ключ = инструмент в driver-е и в gate-е, по видам, "Always allow" без цели, закрытие открытых по
  инструменту, tooltip с инструментом) — каждый даёт красный test.
- `gate fast` — exit 0 (lint, typecheck, `pnpm test`). `test/e2e/permissions.spec.ts` обновлён, локально не запускался:
  его проверяет CI на macOS.

## Проверить себя

1. Почему ключ передаётся отдельным полем `remember`, а не через `subject`?
   - Строки: `src/main/vendors/claude/session.ts:184-189`
   - Ответ: `subject` — то, что показывает карточка (имя инструмента); ключ нужен только gate-у и в событие не идёт.
2. Что будет с открытым request-ом `rm -rf build`, когда на `npm test` ответили "Always allow"?
   - Строки: `src/main/agent/permissions.ts:194-202`
   - Ответ: он останется открытым: закрываются только requests с тем же ключом.
3. Почему Bash без `command` не предлагает "Always allow"?
   - Строки: `src/main/vendors/claude/session.ts:133-150`
   - Ответ: ключ без цели покрыл бы другие вызовы без цели, которых пользователь не видел.
