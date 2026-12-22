# Code story — worfy-polish 282: Карточка разрешения показывает запрос вне sandbox-а и домены

Kind: pr · Epic: worfy-polish · Ticket: 282 · PR: - · Language: ru

## 1. Что было не так

Карточка запроса Bash показывала только команду. Вызов с `dangerouslyDisableSandbox` или со списком `allowed_domains`
выглядел так же, как обычная команда в sandbox-е, и человек разрешал больше, чем видел.

- Требование: [Что происходит](../issues/282-guard-ы-знают-monitor-карточка-показывает-sandbox.md#что-происходит)

## 2. Карточка называет, о чём просят кроме команды

Code: `src/renderer/session/PermissionCard.tsx:257-279` · key lines: 267, 271, 274, 275, 276

```ts
function accessNotes(toolName: string, input: unknown): AccessNote[] {
  const record = fields(input)
  if (record === null) return []
  const asCommand = commandOf(toolName, input) !== null
  if (toolName === 'commandExecution') {
    const network = fields(record.network)
    const named = typeof network?.host === 'string' ? [{ testId: 'permission-network', text: `Network access to ${visible(network.host)} (${visible(String(network.protocol))})` }] : []
    const known = new Set(['command', 'cwd', ...(named.length > 0 ? ['network'] : [])])
    return [...named, ...(asCommand ? unknownFields(record, known) : [])]
  }
  if (toolName === 'fileChange') {
    const deleted = (filesOf(toolName, input) ?? []).filter((_file, index) => fields(fields((record.changes as unknown[])[index])?.kind)?.type === 'delete')
    return deleted.length === 0 ? [] : [{ testId: 'permission-deletes', text: `Deletes: ${deleted.join(', ')}` }]
  }
  if (!SHELL_TOOLS.has(toolName)) return []
  const domains = domainsOf(record.allowed_domains)
  return [
    ...((record.dangerouslyDisableSandbox ?? false) === false ? [] : [{ testId: 'permission-unsandboxed', text: 'Asks to run outside the sandbox' }]),
    ...(domains.length === 0 ? [] : [{ testId: 'permission-domains', text: `Asks the sandbox to open: ${domains.join(', ')}` }]),
    ...((record.run_in_background ?? false) === false ? [] : [{ testId: 'permission-background', text: 'Runs in the background' }]),
    ...(asCommand ? unknownFields(record, SHELL_FIELDS) : []),
  ]
}
```

- Что делает: собирает строки, которые карточка рисует под вводом. Для Bash, PowerShell и Monitor — запрос вне sandbox-а,
  домены и работа в фоне; для Codex — сеть и удаляемые файлы (ticket 284). Поле команды, которого worfy не знает, получает
  свою строку. Нет полей — нет строк.
- Почему здесь: ticket называет `src/renderer/session/PermissionCard.tsx`. Ограничение shell-инструментами — потому что у
  WebSearch поле `allowed_domains` значит другое: фильтр результатов поиска.
- Без него: согласие на команду вне sandbox-а неотличимо от согласия на ту же команду в sandbox-е.
- Требование: [Готово, когда](../issues/282-guard-ы-знают-monitor-карточка-показывает-sandbox.md#готово-когда)
- Риски и пробелы test-ов: список инструментов написан здесь ещё раз, renderer не читает таблицу из
  `src/main/agent/tool-targets.ts`; новый shell-инструмент надо добавить в обоих местах, test-а на расхождение нет. Test
  читает текст в jsdom, снимка окна нет.

## 3. Каждая запись списка доменов видна

Code: `src/renderer/session/PermissionCard.tsx:229-232` · key lines: 230, 231

```ts
function domainsOf(value: unknown): string[] {
  if (value === undefined || value === null) return []
  return (Array.isArray(value) ? value : [value]).map((domain) => (typeof domain === 'string' ? visible(domain) : jsonValue(domain)))
}
```

- Что делает: отдаёт все записи списка. Строка показана со скрытыми символами в виде `\uXXXX`, запись другой формы — как
  JSON, одно значение вместо списка — как список из одного.
- Почему здесь: ticket просит назвать каждый домен; остальное — чтобы незнакомая форма не пропала молча.
- Без него: домен с символом направления текста читался бы как другой, а неверно собранный список не был бы виден.
- Требование: [Готово, когда](../issues/282-guard-ы-знают-monitor-карточка-показывает-sandbox.md#готово-когда)
- Риски и пробелы test-ов: длинный список (SDK допускает 100 записей) идёт одной строкой с переносами; высота карточки для
  него не проверена.

## 4. Вид ввода выбирает инструмент, а не форма

Code: `src/renderer/session/PermissionCard.tsx:114-120` · key lines: 117, 118

```ts
function commandOf(toolName: string, input: unknown): { command: string; cwd: string | null } | null {
  const record = fields(input)
  if (record === null || typeof record.command !== 'string') return null
  if (SHELL_TOOLS.has(toolName)) return { command: record.command, cwd: null }
  if (toolName !== 'commandExecution' || !('cwd' in record) || (record.cwd !== null && typeof record.cwd !== 'string')) return null
  return { command: record.command, cwd: typeof record.cwd === 'string' && record.cwd !== '' ? record.cwd : null }
}
```

- Что делает: командой показан только ввод Bash, PowerShell, Monitor и `commandExecution` Codex. Любой другой инструмент,
  в том числе инструмент MCP-сервера с полями `command` и `cwd`, показан целиком как JSON.
- Почему здесь: замечание review PR-а #3272; тем же правилом `filesOf` берёт список файлов только у `fileChange`.
- Без него: у инструмента MCP-сервера карточка показывала команду и молчала о его остальных полях.
- Требование: [Готово, когда](../issues/282-guard-ы-знают-monitor-карточка-показывает-sandbox.md#готово-когда)
- Риски и пробелы test-ов: поле инструмента Codex, которое worfy не кладёт в `input` (например, вид запроса `writeStdin`),
  карточка назвать не может.

## 5. Что сознательно не меняли

- Кнопку «Always allow this command without sandbox» и ключ, который она запоминает: они уже различали эти запросы.
- Предел времени вызова (`timeout`, `timeout_ms`) карточка не называет: он ничего не разрешает сверх команды. Это сказано в
  `docs/features/sessions.md`.

## 6. Как проверено

- `node scripts/vitest-electron.mjs test/unit/permission-card.test.tsx --repeats 9` — exit 0; до правки новые test-ы были
  красными.
- Mutants: без ограничения shell-инструментами, `unsandboxed !== true`, обратное условие списка доменов, вид ввода по
  одной форме, без строки о фоне, без строк незнакомых полей — каждый даёт красный test.
- `pnpm lint`, `pnpm typecheck` — exit 0. gate fast не запускался: полный набор гоняет CI.

## Проверить себя

1. Почему `dangerouslyDisableSandbox: 'true'` тоже даёт строку о sandbox-е?
   - Строки: `src/renderer/session/PermissionCard.tsx:257-279`
   - Ответ: условие пропускает только `false` и отсутствие поля; форму, которой worfy не знает, карточка не прячет.
2. Почему у WebSearch с `allowed_domains` строки о доменах нет?
   - Строки: `src/renderer/session/PermissionCard.tsx:257-279`
   - Ответ: строки о sandbox-е пишутся только для инструментов из `SHELL_TOOLS`; у WebSearch это фильтр результатов.
