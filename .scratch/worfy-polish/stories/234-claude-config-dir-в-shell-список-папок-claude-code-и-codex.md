# Code story — worfy-polish 234: worfy не видит Session-ы, когда `CLAUDE_CONFIG_DIR` задан в shell: один модуль отдаёт список папок Claude Code и Codex

Kind: pr · Epic: worfy-polish · Ticket: 234 · PR: - · Language: ru

## 1. Что было не так

Session-ы worfy получают env login shell, и Claude Code пишет их transcript-ы и `sessions/<pid>.json` в
`CLAUDE_CONFIG_DIR` этого env, Codex — в его `CODEX_HOME`. Читатели worfy собирали `~/.claude` сами (`claudeHome()`), а
папку Codex брали из env процесса worfy. Orchestrator после рестарта забывал свою Session, очистка Masking удаляла
таблицы подстановок, правило Resume не видело живой процесс, Canvas и поиск — Session-ы этой папки.

- Требование: [Что происходит](../issues/234-claude-config-dir-в-shell-список-папок-claude-code-и-codex.md#что-происходит)

## 2. Список папок из env агента, без дубля

Code: `src/main/storage/vendor-homes.ts:39-53` · key lines: 43, 51, 52

```ts
function withExtra(base: string, extra: string | undefined, platform: NodeJS.Platform): string[] {
  if (extra === undefined || extra === '') return [base]
  const path = rulesOf(platform)
  const key = (folder: string): string => (platform === 'win32' ? path.resolve(folder).toLowerCase() : path.resolve(folder))
  return key(extra) === key(base) ? [base] : [base, extra]
}

/** The folders of Claude Code on the Machine for `input`: `<home>/.claude`, and CLAUDE_CONFIG_DIR of the agent environment. */
export function claudeHomesOf(input: HomesInput): string[] {
  const env = input.env ?? process.env
  const platform = input.platform ?? process.platform
  const path = rulesOf(platform)
  if (env.WORFY_CLAUDE_HOME) return [path.resolve(env.WORFY_CLAUDE_HOME)]
  return withExtra(path.join(input.home ?? homedir(), '.claude'), input.agent.CLAUDE_CONFIG_DIR, platform)
}
```

- Что делает: список — `~/.claude` и `CLAUDE_CONFIG_DIR` из env агента (`input.agent`), строкой, как её дал env. Папка
  из env, совпадающая с `~/.claude` после resolve (на Windows без учёта регистра), входит один раз. В test-е и e2e
  (`WORFY_CLAUDE_HOME`) список — одна эта папка.
- Почему здесь: Ticket просит новый модуль рядом с `src/main/storage/paths.ts` и путь той же строкой, как его дал env:
  от написания зависит запись входа в Keychain; решение записано в ADR-0124.
- Без него: каждый читатель снова собирает `~/.claude` сам, и Epic `worfy-accounts` правит те же 60 файлов второй раз.
- Требование: [Что строить, п. 2](../issues/234-claude-config-dir-в-shell-список-папок-claude-code-и-codex.md#что-строить)
- Риски и пробелы test-ов: Windows-написание проверено unit test-ом с `platform: 'win32'` на macOS; на Windows
  test не запускался.

## 3. Registry Claude home читает каждую папку списка

Code: `src/main/claude-home/registry.ts:1291-1305` · key lines: 1292, 1294, 1298

```ts
  async sessions(projectRoot: RegistryRoot): Promise<ProjectSessions> {
    const all = await Promise.all((await this.each()).map((folder) => folder.sessions(projectRoot)))
    if (all.length === 1 && all[0] !== undefined) return all[0]
    const live = all.flatMap((one) => one.live)
    const liveIds = new Set(live.map((session) => session.sessionId))
    const newest = new Map<string, HistorySession>()
    for (const entry of all.flatMap((one) => one.history)) {
      const kept = newest.get(entry.sessionId)
      if (kept === undefined || entry.modifiedAt > kept.modifiedAt) newest.set(entry.sessionId, entry)
    }
    const history = [...newest.values()]
      .map((entry) => ({ ...entry, live: liveIds.has(entry.sessionId) }))
      .sort((a, b) => b.modifiedAt - a.modifiedAt || a.sessionId.localeCompare(b.sessionId))
    return { live, history }
  }
```

- Что делает: `ClaudeHomeRegistry` стал составным: на каждую папку списка — прежний registry одной папки
  (`ClaudeFolderRegistry`). Живые Session-ы складываются; Session, чей transcript лежит в двух папках, остаётся одна, с
  самым новым. С одной папкой ответ тот же, что раньше.
- Почему здесь: Ticket называет `src/main/claude-home/registry.ts` (Canvas, поиск, живые процессы); через этот класс
  читают Canvas, поиск, правило Resume, Orchestrator, Bindings, pulse, Autopilot, выход и архив.
- Без него: Session-ы и живые процессы из `CLAUDE_CONFIG_DIR` не видны ни на Canvas, ни правилу Resume.
- Требование: [Что строить, п. 3](../issues/234-claude-config-dir-в-shell-список-папок-claude-code-и-codex.md#что-строить)
- Риски и пробелы test-ов: слежение (`watch`) берёт папки списка на момент старта; папка, появившаяся в списке позже,
  попадёт только в следующее слежение (`shortcut:` в этом файле).

## 4. Правило Resume и Orchestrator спрашивают список

Code: `src/main/agent/app-node-sessions.ts:44-48` · key lines: 46

```ts
function sessionSources(): { claude: ClaudeHomeRegistry; known: Record<VendorId, VendorSessions> } {
  if (sources === null) {
    const claude = new ClaudeHomeRegistry({ homes: claudeHomes })
    sources = { claude, known: vendorSessions(claude) }
  }
```

- Что делает: registry правила Resume получает список папок, а не одну `claudeHome()`; так же — три registry
  Orchestrator-а в `src/main/agent/app-orchestrators.ts` и остальные читатели.
- Почему здесь: Ticket называет эту строку (`app-node-sessions.ts:46`) местом пункта 3 «Что происходит».
- Без него: worfy может запустить второй процесс на transcript, который уже пишет живой процесс из `CLAUDE_CONFIG_DIR`.
- Требование: [Что происходит, п. 3](../issues/234-claude-config-dir-в-shell-список-папок-claude-code-и-codex.md#что-происходит)
- Риски и пробелы test-ов: не записано

## 5. Очистка Masking ищет историю во всех папках

Code: `src/main/agent/app-registry.ts:99-106` · key lines: 101, 102

```ts
export async function pruneMaskingTables(store: Pick<MaskingStore, 'pruneWithoutHistory'>, homes?: HistoryHomes): Promise<void> {
  try {
    const folders = homes ?? { claudeHomes: await claudeHomes(), codexHomes: await codexHomes() }
    await store.pruneWithoutHistory((session) => sessionHistoryLeft(session, folders))
  } catch (error) {
    console.warn('[masking] could not prune the tables of Sessions without history', error)
  }
}
```

- Что делает: таблица подстановок Session-а остаётся, если история есть хоть в одной папке Claude Code или Codex.
  Функция стала async: список ждёт env агента; ошибка оставляет все таблицы до следующего старта.
- Почему здесь: Ticket называет `pruneMaskingTables` (`app-registry.ts:97`) местом пункта 2 «Что происходит».
- Без него: таблицы Session-ов второго аккаунта удаляются при каждом старте, и подстановки теряются.
- Требование: [Что происходит, п. 2](../issues/234-claude-config-dir-в-shell-список-папок-claude-code-и-codex.md#что-происходит)
- Риски и пробелы test-ов: ветка `catch` test-ом не покрыта.

## 6. Guard: читатель не обходит модуль

Code: `test/unit/vendor-homes-readers.test.ts:90-102` · key lines: 91, 96, 101

```ts
  it('make no registry, archive registry or gate reader of one Claude home', () => {
    const bypass = /new ClaudeHomeRegistry\(\{\s*home:|archiveRegistry\(\{\s*home:|new GateReader\(\{ home: claudeHome\(\) \}\)/
    expect(callersOf(files, bypass)).toEqual([])
  })

  it("build no path under projects/ or sessions/ of claudeHome() or of worfy's CODEX_HOME", () => {
    expect(callersOf(files, /join\(claudeHome\([^)]*\), '(projects|sessions)'/)).toEqual([])
    expect(callersOf(files, /existsSync\(codexHomeOf\(/)).toEqual([])
  })

  it('call claudeHome() only where one folder is meant, each file with its reason', () => {
    expect(callersOf(files, /\bclaudeHome\(/)).toEqual(Object.keys(ONE_CLAUDE_HOME).sort())
  })
```

- Что делает: читает `src/main/**/*.ts` без строк-комментариев и падает, если registry, архив или Gate снова строятся
  на одной папке, или появился новый вызов `claudeHome()` без причины в списке `ONE_CLAUDE_HOME`.
- Почему здесь: Ticket требует, чтобы `grep -rn 'claudeHome(' src/main` оставлял только места с причиной; список
  причин — в этом test-е и в «Итог».
- Без него: следующий читатель снова соберёт `~/.claude` сам, и баг вернётся молча.
- Требование: [Готово, когда, п. 2](../issues/234-claude-config-dir-в-shell-список-папок-claude-code-и-codex.md#готово-когда)
- Риски и пробелы test-ов: обход, записанный иначе, чем шаблоны test-а (например путь через переменную), guard не
  поймает.

## 7. Что сознательно не меняли

Настройки аккаунта Claude Code (`user-model.ts`, `status-line-app.ts`, `query.ts`) и `config.toml` Codex
(`vendors/codex/mcp.ts`) читают одну папку: это Epic `worfy-accounts`. История Codex по-прежнему идёт через один
app-server env агента; список решает только, есть ли Codex. ADR-0002, 0031, 0035 и 0092 не правлены — их чтение задаёт
ADR-0124.

## 8. Как проверено

- `node scripts/vitest-electron.mjs test/contract/claude-config-dir.test.ts test/unit/vendor-homes.test.ts` — exit 1
  до правки (4 contract test-а красные), exit 0 после.
- Все unit и contract test-ы затронутых модулей (139 файлов) через `node scripts/vitest-electron.mjs` — exit 0.
- `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.
- Mutant-ы, каждый красный: `CLAUDE_CONFIG_DIR` не читается; дубль папки; env процесса worfy вместо env агента;
  registry Orchestrator-а на одной `claudeHome()`; Masking проверяет только первую папку.

## Проверить себя

1. Почему список берёт `CLAUDE_CONFIG_DIR` из env агента, а не из env процесса worfy?
   - Ответ: Session-ы пишут туда, куда указывает env login shell, который они получают; процесс worfy, запущенный из
     Finder, этой переменной не видит.
   - Строки: `src/main/storage/vendor-homes.ts:52`, `src/main/storage/vendor-homes.ts:66`
2. Что видит составной registry, когда transcript одной Session лежит в двух папках?
   - Ответ: одну запись истории — самую новую по времени изменения; живая отметка ставится, если Session жива в любой
     папке.
   - Строки: `src/main/claude-home/registry.ts:1298`, `src/main/claude-home/registry.ts:1302`
