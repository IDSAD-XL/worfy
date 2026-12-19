# Code story — mutation-2026-12-13-r14 02: bridge Limits ставится в `settings.json` каждого аккаунта Claude Code, а не только первого

Kind: pr · Epic: mutation-2026-12-13-r14 · Ticket: 02 · PR: - · Language: ru

## 1. Что было не так

Действие first-run `limits-bridge` направляет `statusLine` в `settings.json` на bridge Limits: в `settings.json` первого
аккаунта Claude Code и каждого другого аккаунта (`limits.accounts`), где команда bridge называет аккаунт. Ни один test не
передавал `accounts` в `FirstRunActions`, поэтому выживал mutant S24-M1: `offers` → `offers.slice(0, 1)`. Диалог называл
оба файла, действие говорило «done», а bridge получал только первый файл. Код верен и сейчас: PR добавляет только test.

- Требование: [Что происходит](../issues/02-bridge-limits-ставится-во-все-аккаунты-claude-code.md#что-происходит)

## 2. Второй аккаунт в `limits.accounts`

Code: `test/unit/first-run-windows.test.ts:676-688` · key lines: 678, 688

```ts
    const second = join(secondHome, 'settings.json')
    writeFileSync(second, `${JSON.stringify({ statusLine: { type: 'command', command: 'bash ~/.claude/statusline.sh' } }, null, 2)}\n`)
    const offer = limitsBridgeState({ platform: 'win32', settingsFile: second, bridge, account: 'second', exists: existsSync })
    expect(offer.kind).toBe('offer')
    const done = await new FirstRunActions({
      checks: () => runChecks(deps(WIN11, ALL, undefined, { limitsBridge: bridge })),
      confirm: () => Promise.resolve(true),
      env: () => Promise.resolve({}),
      homes: { harnessHome: join(claudeHome, 'worfy-harness'), claudeHome },
      installHarness: () => Promise.reject(new Error('not in this test')),
      projects: () => Promise.resolve([]),
      binDir: join(root, 'bin'),
      limits: { settingsFile, bridge, platform: 'win32', accounts: [{ settingsFile: second, account: 'second' }] },
```

- Что делает: второй `settings.json` (B) в своей папке, с тем же `statusLine`, что у первого; ожидаемая команда для B
  берётся из `limitsBridgeState` с `account: 'second'`. `FirstRunActions` строится с теми же полями, что helper
  `actions`, плюс `accounts`; «Confirm» отвечает `true`.
- Почему здесь: Ticket называет этот блок и велит строить `FirstRunActions` прямо в test-е, потому что helper `actions`
  передаёт `limits` без `accounts`.
- Без него: ни один test не доходит до цикла записи с двумя целями.
- Требование: [Что делаем, п. 1–2](../issues/02-bridge-limits-ставится-во-все-аккаунты-claude-code.md#что-делаем)
- Риски и пробелы test-ов: диалог с двумя файлами (текст `detail`) test не проверяет; «Cancel» с двумя аккаунтами тоже.

## 3. Оба файла записаны, каждый своей командой

Code: `test/unit/first-run-windows.test.ts:690-693` · key lines: 692, 693

```ts
    expect(done.outcome).toBe('done')
    expect(statusLineCommandOf(readFileSync(settingsFile, 'utf8'))).toBe(`node '${bridge.replace(/\\/g, '/')}' 'bash ~/.claude/statusline.sh'`)
    expect(statusLineCommandOf(readFileSync(second, 'utf8'))).toBe(offer.kind === 'offer' ? offer.command : null)
    expect(limitsBridgeState({ platform: 'win32', settingsFile: second, bridge, account: 'second', exists: existsSync }).kind).toBe('bridged')
```

- Что делает: первый файл — bridge без аккаунта; B — ровно команда `offer` (bridge с `--worfy-account second`); после
  записи B для аккаунта `second` — `bridged`.
- Почему здесь: Ticket, «Что делаем», п. 3.
- Без него: с S24-M1 B остаётся `bash ~/.claude/statusline.sh`, и test-ы зелёные.
- Требование: [Готово, когда, п. 1](../issues/02-bridge-limits-ставится-во-все-аккаунты-claude-code.md#готово-когда)
- Риски и пробелы test-ов: строку Health `limits` второго аккаунта test не смотрит — она читает только первый
  `settings.json` (`src/main/first-run/checks.ts:530`).

## 4. Как проверено

- Mutant S24-M1 (`offers.slice(0, 1)`, `src/main/first-run/actions.ts:360`): `node scripts/vitest-electron.mjs test/unit/first-run-windows.test.ts -t 'second Claude Code account'` — exit 1.
- Mutant `account: target.account` → `account: null` (`src/main/first-run/actions.ts:335`): тот же запуск — exit 1.
- Без mutant-ов `node scripts/vitest-electron.mjs test/unit/first-run-windows.test.ts test/contract/statusline-bridge.test.ts` — exit 0.
- `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.

## Проверить себя

1. Почему ожидаемая команда для B берётся из `limitsBridgeState`, а не пишется строкой, как для первого файла?
   Ответ: команда B называет аккаунт `second`; её даёт та же функция, что строит `offer` в действии, поэтому test ловит и потерю аккаунта.
   Строки: `test/unit/first-run-windows.test.ts:678`
2. Почему с S24-M1 действие всё равно возвращает `done`?
   Ответ: обрезан только цикл записи; диалог и итог действия от числа записанных файлов не зависят, так что ловит только чтение B.
   Строки: `test/unit/first-run-windows.test.ts:692`
