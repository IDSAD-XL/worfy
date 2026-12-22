# Code story — worfy-polish 282: Карточка разрешения показывает запрос вне sandbox-а и домены

Kind: pr · Epic: worfy-polish · Ticket: 282 · PR: - · Language: ru

## 1. Что было не так

Карточка запроса Bash показывала только команду. Вызов с `dangerouslyDisableSandbox` или со списком `allowed_domains`
выглядел так же, как обычная команда в sandbox-е, и человек разрешал больше, чем видел.

- Требование: [Что происходит](../issues/282-guard-ы-знают-monitor-карточка-показывает-sandbox.md#что-происходит)

## 2. Карточка называет, о чём просят кроме команды

Code: `src/renderer/session/PermissionCard.tsx:236-251` · key lines: 244, 248, 249

```ts
function accessNotes(toolName: string, input: unknown): { testId: string; text: string }[] {
  const record = fields(input)
  if (record === null) return []
  if (toolName === 'commandExecution') {
    const network = fields(record.network)
    if (typeof network?.host !== 'string') return []
    return [{ testId: 'permission-network', text: `Network access to ${visible(network.host)} (${visible(String(network.protocol))})` }]
  }
  if (!SHELL_TOOLS.has(toolName)) return []
  const unsandboxed = record.dangerouslyDisableSandbox ?? false
  const domains = domainsOf(record.allowed_domains)
  return [
    ...(unsandboxed === false ? [] : [{ testId: 'permission-unsandboxed', text: 'Asks to run outside the sandbox' }]),
    ...(domains.length === 0 ? [] : [{ testId: 'permission-domains', text: `Asks the sandbox to open: ${domains.join(', ')}` }]),
  ]
}
```

- Что делает: собирает строки, которые карточка рисует под вводом. Для Bash, PowerShell и Monitor — запрос вне sandbox-а и
  домены; для запроса Codex — сеть (ticket 284). Нет полей — нет строк.
- Почему здесь: ticket называет `src/renderer/session/PermissionCard.tsx`. Ограничение shell-инструментами — потому что у
  WebSearch поле `allowed_domains` значит другое: фильтр результатов поиска.
- Без него: согласие на команду вне sandbox-а неотличимо от согласия на ту же команду в sandbox-е.
- Требование: [Готово, когда](../issues/282-guard-ы-знают-monitor-карточка-показывает-sandbox.md#готово-когда)
- Риски и пробелы test-ов: список инструментов написан здесь ещё раз, renderer не читает таблицу из
  `src/main/agent/tool-targets.ts`; новый shell-инструмент надо добавить в обоих местах, test-а на расхождение нет. Test
  читает текст в jsdom, снимка окна нет.

## 3. Каждая запись списка доменов видна

Code: `src/renderer/session/PermissionCard.tsx:226-229` · key lines: 227, 228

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

## 4. Что сознательно не меняли

- Кнопку «Always allow this command without sandbox» и ключ, который она запоминает: они уже различали эти запросы.
- Ввод PowerShell и Monitor остаётся JSON-ом; новые строки стоят под ним.

## 5. Как проверено

- `node scripts/vitest-electron.mjs test/unit/permission-card.test.tsx --repeats 9` — exit 0; до правки новые test-ы были
  красными.
- Mutants: без ограничения shell-инструментами, `unsandboxed !== true`, обратное условие списка доменов — каждый даёт
  красный test.
- `pnpm lint`, `pnpm typecheck` — exit 0. gate fast не запускался: полный набор гоняет CI.

## Проверить себя

1. Почему `dangerouslyDisableSandbox: 'true'` тоже даёт строку о sandbox-е?
   - Строки: `src/renderer/session/PermissionCard.tsx:236-251`
   - Ответ: условие пропускает только `false` и отсутствие поля; форму, которой worfy не знает, карточка не прячет.
2. Почему у WebSearch с `allowed_domains` строки о доменах нет?
   - Строки: `src/renderer/session/PermissionCard.tsx:236-251`
   - Ответ: строки о sandbox-е пишутся только для инструментов из `SHELL_TOOLS`; у WebSearch это фильтр результатов.
