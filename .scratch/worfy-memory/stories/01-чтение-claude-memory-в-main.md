# Code story — worfy-memory 01: Чтение Claude memory в main: путь как у runtime, записи, индекс и его размер в знаках

Kind: pr · Epic: worfy-memory · Ticket: 01 · PR: - · Language: ru

## 1. Что было не так

worfy не читал Claude memory: не знал, где лежит папка памяти репозитория, какие в ней записи и сколько места
занимает индекс `MEMORY.md`. Разделу Settings → Claude memory (Ticket 04) и guard-у (Ticket 02) нужен путь,
посчитанный так же, как его считает runtime, иначе раздел молча покажет пустоту.

- Требование: [Что строить](../issues/01-чтение-claude-memory-в-main.md#что-строить)

## 2. Путь папки памяти в порядке runtime

Code: `src/main/claude-home/memory.ts:94-108` · key lines: 99, 101, 104, 105, 106

```ts
export function claudeMemoryDir(input: MemoryDirInput): ClaudeMemoryDir {
  const env = input.env ?? process.env
  const platform = input.platform ?? process.platform
  const home = input.home ?? homedir()
  const path = platform === 'win32' ? win32 : posix
  const override = folderOf(env.CLAUDE_COWORK_MEMORY_PATH_OVERRIDE, false, home, path)
  if (override !== undefined) return { path: override, source: 'override' }
  const setting = folderOf(input.autoMemoryDirectory, true, home, path)
  if (setting !== undefined) return { path: setting, source: 'setting' }
  const config = claudeConfigDir(env, platform, home)
  const base = env.CLAUDE_CODE_REMOTE_MEMORY_DIR ? path.resolve(env.CLAUDE_CODE_REMOTE_MEMORY_DIR) : config
  const named = env.CLAUDE_CONFIG_DIR && base === config ? env.CLAUDE_CODE_PROJECT_DIR_NAME : undefined
  const name = named && PROJECT_DIR_NAME.test(named) && !DEVICE_NAME.test(named) ? named : projectDirName(canonicalRoot(input.root, platform, input.disk))
  return { path: path.join(base, 'projects', name, 'memory').normalize('NFC'), source: 'default' }
}
```

- Что делает: берёт env override, затем setting `autoMemoryDirectory` (с раскрытием `~/`), иначе
  `<база>/projects/<имя>/memory`. База — `CLAUDE_CODE_REMOTE_MEMORY_DIR`, иначе папка конфигурации. Имя — из
  `CLAUDE_CODE_PROJECT_DIR_NAME` только при `CLAUDE_CONFIG_DIR` и базе, равной папке конфигурации; иначе
  `projectDirName` от канонического git root (linked worktree даёт основной checkout).
- Почему здесь: порядок задан в spec, «Решено советником» (Q13); проверки значения (`^[A-Za-z0-9_-]{1,64}$`,
  имена устройств Windows, отказ относительного пути и корня диска) прочитаны в бинарнике Claude Code 2.1.332
  (`resolveEntry`, `defaultKey`), источник назван в заголовке модуля.
- Без него: при `CLAUDE_CONFIG_DIR` или override раздел искал бы память не там и показывал пустоту.
- Требование: [Готово, когда, п. 1–2](../issues/01-чтение-claude-memory-в-main.md#готово-когда)
- Риски и пробелы test-ов: setting читается только из `.claude/settings.local.json` репозитория и `settings.json`
  папки конфигурации; managed policy и flag settings не читаются. Условие runtime для local settings
  (минифицированное) не разобрано до конца.

## 3. Размер индекса в знаках UTF-16

Code: `src/main/claude-home/memory.ts:218-222` · key lines: 219, 221

```ts
export function indexSize(text: string): MemoryIndexSize {
  const trimmed = text.trim()
  const lines = trimmed.split('\n').length
  return { lines, chars: trimmed.length, overLines: lines > INDEX_LINE_LIMIT, overChars: trimmed.length > INDEX_CHAR_LIMIT }
}
```

- Что делает: считает строки и знаки после trim так же, как runtime (`lineCount`, `byteCount` = длина строки JS),
  и отмечает переход 200 строк или 25 000 знаков строго «больше».
- Почему здесь: spec, Q13 — знаки, а не байты UTF-8.
- Без него: индекс на кириллице выглядел бы переполненным почти вдвое раньше настоящего предела (история 22).
- Требование: [Готово, когда, п. 4–5](../issues/01-чтение-claude-memory-в-main.md#готово-когда)
- Риски и пробелы test-ов: не записано

## 4. Каждый репозиторий Project-а — отдельно

Code: `src/main/claude-home/memory.ts:301-305` · key lines: 304

```ts
export async function readClaudeMemory(roots: readonly string[], options: ReadMemoryOptions = {}): Promise<ClaudeMemoryRepo[]> {
  const env = options.env ?? process.env
  const home = options.home ?? homedir()
  return Promise.all(roots.map((root) => readRepo(root, env, home)))
}
```

- Что делает: отдаёт на каждый корень свою папку, индекс и записи (name, description, type, originSessionId,
  modified, mtime, есть ли ссылка в индексе). Ничего не пишет.
- Почему здесь: spec, «Project из нескольких репозиториев» — у каждого репозитория своя папка памяти.
- Без него: память двух репозиториев смешалась бы в одном списке.
- Требование: [Готово, когда, п. 6](../issues/01-чтение-claude-memory-в-main.md#готово-когда)
- Риски и пробелы test-ов: записи во вложенных папках памяти не читаются, только `*.md` верхнего уровня.

## 5. Правило пути в проверке при обновлении Claude Code

Code: `test/contract/sdk-compat.test.ts:90-96` · key lines: 95

```ts
  it('the Claude memory rules were read from the Claude Code of the manifest', () => {
    // A changed path rule would leave the Claude memory section silently empty (worfy-memory spec, section on risks).
    expect(
      MEMORY_RULE_CLAUDE_CODE,
      'read the memory rules again from the new runtime (the folder resolver `resolveEntry` and `defaultKey`, the project folder name, the MEMORY.md limits, `stampNewMemoryContent`), follow them in src/main/claude-home/memory.ts and set MEMORY_RULE_CLAUDE_CODE to the new version',
    ).toBe(manifest.claudeCode)
  })
```

- Что делает: test краснеет, когда SDK поднимают до новой версии Claude Code, а правила памяти не перечитали.
- Почему здесь: `sdk-compat.test.ts` — список того, что привязано к версии SDK; spec файл не называет, Ticket просит
  назвать его в PR.
- Без него: после обновления Claude Code с новым правилом пути раздел молча показал бы пустоту (история 19).
- Требование: [Готово, когда, п. 7](../issues/01-чтение-claude-memory-в-main.md#готово-когда)
- Риски и пробелы test-ов: test сверяет номер версии, а не само правило: человек, поднявший SDK, должен перечитать
  runtime.

## 6. Как проверено

`pnpm test test/unit/claude-memory.test.ts test/unit/paths.test.ts test/contract/sdk-compat.test.ts` — exit 0.
Все 56 файлов unit и contract test-ов модулей `claude-home`, `storage/paths` и `vendors/claude/project-mcp` —
exit 0. `pnpm typecheck` — exit 0. Восемь мутантов правил пути, индекса и чтения файла — все красные. Gate fast — exit 2: lint и typecheck
зелёные, один test `test/contract/transcript-grow.test.ts` вышел за timeout 45 s под нагрузкой машины; отдельно он
проходит за 6 s, и модули этого PR он не читает.

## Проверить себя

1. Почему `CLAUDE_CODE_PROJECT_DIR_NAME` не действует, когда задан `CLAUDE_CODE_REMOTE_MEMORY_DIR`?
   Ответ: имя из env runtime берёт только для базы, равной папке конфигурации; удалённая база — другая папка.
   Строки: `src/main/claude-home/memory.ts:104-105`
2. Почему индекс на кириллице из 20 000 знаков не переполнен?
   Ответ: предел считается в знаках UTF-16 (длина строки JS), а 40 000 байт UTF-8 не считаются.
   Строки: `src/main/claude-home/memory.ts:219-221`

## 7. Что нашёл review и что осталось

> VERIFIED (round 1, depth medium, one reviewer, head c5c4d72a4)
>
> - Path rule compared with the Claude Code 2.1.332 runtime in node_modules: override (no `~` expansion), then the `autoMemoryDirectory` setting (`~/` and `~\` expanded; a rejected value falls through to the default, not to the next source), then the default folder; base = `CLAUDE_CODE_REMOTE_MEMORY_DIR` else the config folder; `CLAUDE_CODE_PROJECT_DIR_NAME` only when the base equals the config folder; long names use the same hash and 200-character cut. The checked-in `.claude/settings.json` is ignored for that key, as in the runtime.
> - Index size matches the runtime: `trim()`, lines = newlines + 1, length in UTF-16 characters, limits > 200 / > 25000.
> - The realpath check holds; a missing folder gives `exists: false`; the version pin chain (installed SDK = manifest = `MEMORY_RULE_CLAUDE_CODE`) holds.
> - Every done item has a test; mutants (base === config, index trim, realpath check, order of the two settings files) each turned test/unit/claude-memory.test.ts red.
>
> Low (to ticket 04, which builds the Settings section on this reader):
> - `src/main/claude-home/memory.ts:289-291`: `stat` after `readText` is not guarded — an entry deleted between the two calls rejects the whole read (empty section).
> - `memory.ts:266-268`: entries and the index are read whole with no size cap.
> - `memory.ts:279`: a symlinked entry or `MEMORY.md` is skipped (Dirent `isFile()` false).
> - `memory.ts:125`: `.claude/settings.local.json` is read even when the runtime would not (untrusted workspace, `--ignore-persisted-trust`).
> - `memory.ts:177-182`: a top-level key whose value sits on the indented next line comes back null.
> - Outside the diff: `src/main/claude-home/registry.ts:52` normalises to NFC before encoding; the runtime encodes the raw path (an NFD repo path gets another folder name).
>
> Ran (temporary HOME, HARNESS_HOME): 76 unit+contract files importing claude-home/ or storage/paths — exit 0 (2885 passed); `pnpm typecheck` exit 0; `pnpm lint` exit 0; story-check exit 0; evidence-check --changed exit 0.

Code: `src/main/claude-home/memory.ts:289-291` · key lines: 289

```ts
    const text = await readText(path)
    if (text === null) continue
    const { mtimeMs } = await stat(path)
```

Code: `src/main/claude-home/registry.ts:52-52` · key lines: 52

```ts
  const path = cwd.normalize('NFC')
```
