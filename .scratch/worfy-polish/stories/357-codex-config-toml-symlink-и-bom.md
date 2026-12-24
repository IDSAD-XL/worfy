# Code story — worfy-polish 357: Fix общих MCP-входов Codex не ломает config.toml, который symlink или начинается с BOM

Kind: pr · Epic: worfy-polish · Ticket: 357 · PR: - · Language: ru

## 1. Что было не так

Fix клал временный файл поверх имени `config.toml`: symlink в папку dotfiles становился обычным файлом. Строка с ключом вставала перед BOM, и
BOM оказывался в середине файла, что для TOML ошибка.

- Требование: [Что происходит](../issues/357-codex-config-toml-symlink-и-bom.md#что-происходит)

## 2. Куда идёт запись

Code: `src/main/vendors/account-folders.ts:79-90` · key lines: 86, 87, 88

```ts
async function writtenFile(file: string): Promise<string | null> {
  const missing = (error: unknown): null => {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
  const entry = await lstat(file).catch(missing)
  if (entry === null) return null
  if (!entry.isSymbolicLink()) return file
  const target = await realpath(file).catch(missing)
  if (target === null) throw new Error('config.toml of the Codex folder is a link to a file that is not there')
  return target
}
```

- Что делает: отвечает, какой файл писать: сам `config.toml` или тот, на который он указывает. Ссылка в никуда — ошибка.
- Почему здесь: `src/main/vendors/account-folders.ts` назван в «Где в коде»; почему ссылка в никуда получает отказ, а не новый файл, в ticket-е не записано.
- Без него: rename заменил бы ссылку обычным файлом.
- Требование: [Что делаем](../issues/357-codex-config-toml-symlink-и-bom.md#что-делаем)
- Риски и пробелы test-ов: на Windows test-ы со ссылкой пропускаются, если пользователю нельзя создать symlink.

## 3. Запись с прежними правами

Code: `src/main/vendors/account-folders.ts:98-117` · key lines: 101, 106, 111, 112

```ts
export async function useCodexMcpFileStore(folder: string): Promise<void> {
  if (!existsSync(folder)) throw new Error('the Codex folder of the account is not there')
  const file = join(folder, 'config.toml')
  const existing = await writtenFile(file)
  const text = existing === null ? '' : await readFile(existing, 'utf8')
  const next = withCodexMcpFileStore(text)
  if (next === text) return
  const target = existing ?? file
  const mode = existing === null ? undefined : (await stat(existing)).mode & 0o777
  const staged = `${target}.worfy-${process.pid}.tmp`
  try {
    await writeFile(staged, next, { flag: 'w', ...(mode === undefined ? {} : { mode }) })
    // The mode of writeFile is cut by the umask.
    if (mode !== undefined) await chmod(staged, mode)
    await rename(staged, target)
  } catch (error) {
    await unlink(staged).catch(() => undefined)
    throw error
  }
}
```

- Что делает: кладёт временный файл рядом с настоящим, даёт ему прежние права и переименовывает поверх.
- Почему здесь: ticket требует сохранить права; `chmod` нужен, потому что umask урезает права при создании.
- Без него: файл с правами 0600 становился 0644.
- Требование: [Что делаем](../issues/357-codex-config-toml-symlink-и-bom.md#что-делаем)
- Риски и пробелы test-ов: владелец файла и hard link не сохраняются, как и раньше.

## 4. BOM остаётся первым, окончания строк — прежними

Code: `src/main/vendors/account-folders.ts:69-76` · key lines: 71, 73, 74, 75

```ts
export function withCodexMcpFileStore(text: string): string {
  if (codexMcpStoreIsFile(text)) return text
  if (text.startsWith(BOM)) return `${BOM}${withCodexMcpFileStore(text.slice(BOM.length))}`
  const lines = text.split('\n')
  const at = lines.slice(0, topLevelEnd(lines)).findIndex((line) => MCP_STORE_KEY.test(line.replace(/\r$/u, '')))
  if (at !== -1) return lines.map((line, index) => (index === at ? `${CODEX_MCP_OAUTH_FILE_STORE}${line.endsWith('\r') ? '\r' : ''}` : line)).join('\n')
  return `${CODEX_MCP_OAUTH_FILE_STORE}${/\r?\n/u.exec(text)?.[0] ?? '\n'}${text}`
}
```

- Что делает: снимает BOM, правит текст и ставит BOM обратно. Ключ ищет без `\r`, а новой строке даёт окончание строк файла.
- Почему здесь: `src/main/vendors/account-folders.ts` назван в «Где в коде».
- Без него: строка с ключом встаёт перед BOM, а в файле с CRLF ключ с другим значением не находится, добавляется второй, и TOML отказывает.
- Требование: [Что делаем](../issues/357-codex-config-toml-symlink-и-bom.md#что-делаем)
- Риски и пробелы test-ов: BOM, уже оказавшийся в середине файла, не исправляется.

## 5. Как проверено

- `first-run-checks` — exit 0; новые test-ы с `--repeats 9` — exit 0.
- 8 mutant-ов, все красные. `pnpm lint`, `pnpm typecheck` — exit 0. gate fast не запускался: полный run — CI. Windows не проверялась.

## Проверить себя

### 1. Почему временный файл лежит рядом с файлом из dotfiles, а не рядом со ссылкой?
Ответ: rename ставит его на место настоящего файла, и ссылка остаётся ссылкой.
Строки: `src/main/vendors/account-folders.ts:105-112`

### 2. Зачем `chmod`, если права уже переданы в `writeFile`?
Ответ: umask урезает права нового файла, и 0666 стал бы 0644.
Строки: `src/main/vendors/account-folders.ts:109-111`
