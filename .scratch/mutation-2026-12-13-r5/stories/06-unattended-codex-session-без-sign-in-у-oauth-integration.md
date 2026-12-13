# Code story — mutation-2026-12-13-r5 06: Unattended Codex Session без Sign in у OAuth Integration

Kind: pr · Epic: mutation-2026-12-13-r5 · Ticket: 06 · PR: - · Language: ru

## 1. Что было не так

`codexIntegrationRow` строит строку MCP server-а Integration в Codex Session. Когда proxy получил отказ во входе, строка
становится `needs-auth` и предлагает Reconnect; собственный Sign in worfy добавляется только OAuth Integration и только
Session, за которой есть человек. Прогон mutation testing убрал условие `&& own.attended`, и все test-ы остались
зелёными: блок `codexIntegrationRow` ни разу не передавал четвёртый аргумент `own`. С таким кодом Session Autopilot-а
показала бы «Sign in», который некому нажать.

- Требование: [Что происходит](../issues/06-unattended-codex-session-без-sign-in-у-oauth-integration.md#что-происходит)

## 2. Код, который test держит

Code: `src/main/vendors/codex/mcp.ts:206-221` · key lines: 207, 209, 219

```ts
export function codexIntegrationRow(row: McpServerRow, label: string, signInError: string | null, own?: CodexIntegrationOwn): McpServerRow {
  const refused = signInError !== null && row.status !== 'pending' && row.status !== 'disabled'
  const status = refused ? 'needs-auth' : row.status
  const actions: McpServerAction[] = status === 'failed' || status === 'needs-auth' ? ['reconnect'] : []
  return {
    ...row,
    status,
    error: refused ? signInError : row.error,
    source: 'integration',
    sourceWord: null,
    label,
    ...(own === undefined ? {} : { integrationId: own.id }),
    ...(own === undefined || own.note === null ? {} : { note: own.note }),
    actions: refused && own?.oauth === true && own.attended ? ['sign-in', ...actions] : actions,
  }
}
```

- Что делает: при отказе во входе Sign in идёт первым действием строки, только если Integration входит через OAuth и
  за Session есть человек; иначе остаётся один Reconnect.
- Почему здесь: Ticket называет `codexIntegrationRow` (`:206`) и mutant на строке `:219`; код не менялся.
- Без него: unattended Session (Autopilot) показывает Sign in у OAuth Integration посреди Волны.
- Требование: [Что происходит](../issues/06-unattended-codex-session-без-sign-in-у-oauth-integration.md#что-происходит)
- Риски и пробелы test-ов: что вызывающий код (`:483`, `:497`) передаёт `attended = !request.unattended`, этот test
  не проверяет: он зовёт `codexIntegrationRow` напрямую.

## 3. Test: три сочетания OAuth и человека

Code: `test/unit/codex-mcp-row.test.ts:128-135` · key lines: 131, 132, 133, 134

```ts
  // mutation-2026-12-13-r5 ticket 06: worfy's own Sign in needs a person at the Session — an unattended one (Autopilot's)
  // has nobody to press it, so a refused sign-in of an OAuth Integration offers Reconnect only there.
  it('offers worfy`s own Sign in for a refused OAuth sign-in only when a person is at the Session', () => {
    const failed = { ...given, status: 'failed' as const, error: 'connection refused', actions: ['reconnect' as const] }
    expect(codexIntegrationRow(failed, 'L', 'err', { id: 'i', oauth: true, attended: false, note: null }).actions).toEqual(['reconnect'])
    expect(codexIntegrationRow(failed, 'L', 'err', { id: 'i', oauth: true, attended: true, note: null }).actions).toEqual(['sign-in', 'reconnect'])
    expect(codexIntegrationRow(failed, 'L', 'err', { id: 'i', oauth: false, attended: true, note: null }).actions).toEqual(['reconnect'])
  })
```

- Что делает: берёт строку `given` блока в состоянии `failed`, отказ во входе `'err'` и `own` в трёх сочетаниях;
  `toEqual` проверяет и состав, и порядок действий.
- Почему здесь: Ticket просит test в блоке `codexIntegrationRow` (`:103`) со строкой `given` (`:105`) и называет
  все три ожидания.
- Без него: mutant «убрано `&& own.attended`» выживает, как в прогоне.
- Требование: [Готово, когда, п. 1](../issues/06-unattended-codex-session-без-sign-in-у-oauth-integration.md#готово-когда)
- Риски и пробелы test-ов: строка без отказа во входе (`signInError` равен `null`) с `own` не проверяется этим test-ом.

## 4. Как проверено

- `node scripts/vitest-electron.mjs test/unit/codex-mcp-row.test.ts` без mutant-ов — exit 0, 14 test-ов.
- Mutant «убрано `&& own.attended`» (`mcp.ts:219`) — exit 1, упал новый test.
- Mutant «`own?.oauth === true` заменено на `own !== undefined`» — exit 1, упал новый test.
- Mutant «Sign in после Reconnect» (`[...actions, 'sign-in']`) — exit 1, упал новый test.
- `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.

## Проверить себя

1. Какое из трёх ожиданий test-а ловит mutant «убрано `&& own.attended`»?
   Ответ: первое — OAuth без человека; с mutant-ом там `['sign-in', 'reconnect']` вместо `['reconnect']`.
   Строки: `test/unit/codex-mcp-row.test.ts:132`
2. Зачем третье ожидание с `oauth: false` и человеком за Session?
   Ответ: оно ловит mutant, который проверяет только человека и даёт Sign in не-OAuth Integration, у которой входа
   worfy нет.
   Строки: `test/unit/codex-mcp-row.test.ts:134`
