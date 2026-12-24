# Code story — worfy-polish 381: Импорт старого Harness: ссылки, `~/.claude` как symlink и hook через интерпретатор

Kind: pr · Epic: worfy-polish · Ticket: 381 · PR: - · Language: ru

## 1. Что было не так

Перенос старого Harness терял относительные ссылки и после отката, не начинался, когда `~/.claude` сам symlink, и оставлял hook `bash <файл>` без его файла.

- Требование: [Что происходит](../issues/381-импорт-старого-harness-ссылки-и-hook-через-интерпретатор.md#что-происходит)

## 2. Ссылка копируется как ссылка

Code: `src/main/harness/migrate/restore.ts:356-359` · key lines: 357

```js
function copyAsIs(from, to) {
  if (lstatSync(from).isSymbolicLink() && !existsSync(from)) symlinkSync(readlinkSync(from), to)
  else cpSync(from, to, { recursive: true, verbatimSymlinks: true })
}
```

- Что делает: ссылку, которая из этого места никуда не ведёт, создаёт заново с тем же текстом; остальное копирует `cpSync`, как раньше.
- Почему здесь: `restore.mjs` работает из папки backup-а без import-ов приложения, поэтому такая же функция есть и в `apply.ts`.
- Без него: проверка по `lstat` пропустила бы ссылку, а `cpSync` упал бы с ENOENT на середине отката.
- Требование: [Что делаем](../issues/381-импорт-старого-harness-ссылки-и-hook-через-интерпретатор.md#что-делаем)
- Риски и пробелы test-ов: на Windows ссылка на файл требует Developer Mode; без него эти test-ы пропускаются.

## 3. План тот же, что в форме

Code: `src/main/harness/migrate/apply.ts:363-365` · key lines: 365

```ts
    // The plan the form showed: built from the same spelling of the two homes, the one settings.json and the
    // Profiles name. Its operations hold relative paths; everything is written under the real folders of checkHome().
    const built = buildPlan({ ...options, pluginState })
```

- Что делает: `apply` строит план по тому же написанию пути, что форма; пути операций относительные, и пишет он по настоящей папке.
- Почему здесь: id строк сравниваются с выбором из формы сразу после этого вызова.
- Без него: команды `$HOME/.claude/…` не попадали в настоящую папку, строки hooks исчезали, и Move отвечал «changed since the form was opened».
- Требование: [Что делаем](../issues/381-импорт-старого-harness-ссылки-и-hook-через-интерпретатор.md#что-делаем)
- Риски и пробелы test-ов: Profile, в котором написан настоящий путь вместо `~/.claude`, не переписывается; форма его и не показывает.

## 4. Что запускает команда hook-а

Code: `src/main/harness/migrate/hook-command.ts:88-102` · key lines: 95, 97, 100, 101

```ts
export function hookRun(command: string, userHome: string): HookRun {
  let ansi = false
  const bare = command.replace(new RegExp(String.raw`${QUOTED}|${COMMENT}|\$'`, 'g'), (part) => {
    if (part === "$'") ansi = true
    return part.startsWith('"') && /`|\$\(/.test(part) ? '`' : ''
  })
  // `$'…'` has escapes of its own: where it ends is not known here, so nothing of the command is read.
  if (ansi) return { steps: [{ target: null, sure: false, loads: false, idle: false }], substitutes: false }
  const steps = command
    .replace(PARTS, (_part, quoted?: string, redirect?: string) => quoted ?? (redirect === undefined ? '\0' : ` ${redirect}`))
    .split('\0')
    .filter((text) => text.trim() !== '')
    .map((text) => stepOf(text, userHome))
  return { steps, substitutes: /`|[$<>]\(/.test(bare) }
}
```

- Что делает: делит команду на отдельные по `;`, `|`, `&` и концу строки вне кавычек; `stepOf` находит в каждой файл за интерпретатором и его ключами. Незнакомый ключ, `-c`, `env`, `bun` или программа вне домашней папки — «не уверен».
- Почему здесь: файл новый; он отделяет чтение команды от строк формы в `plan.ts`.
- Без него: `bash $HOME/.claude/hooks/session-start.sh` оставался в `settings.json` и падал при каждом срабатывании.
- Требование: [Что делаем](../issues/381-импорт-старого-harness-ссылки-и-hook-через-интерпретатор.md#что-делаем)
- Риски и пробелы test-ов: script человека, который сам запускает файл из аргумента, считается только упомянувшим его.

## 5. Команда человека не исчезает молча

Code: `src/main/harness/migrate/plan.ts:402-407` · key lines: 403, 404

```ts
    // What the command does besides running Harness files leaves settings.json with them.
    const own = substitutes || harness.length < entries.length || steps.some((step) => step.loads)
    if (!own && harness.length > 0 && harness.every(isQmd)) {
      qmdHooks.push(hook)
      continue
    }
```

- Что делает: смотрит, запускает ли hook что-то кроме файлов Harness. Тогда строка начинается с «Keep», а hook qmd получает свою строку вместо части строки qmd.
- Почему здесь: Remove убирает запись целиком, поэтому решать надо до выбора по умолчанию.
- Без него: `bash …/stop.sh && ~/bin/mine.sh` уходил целиком, и перенос говорил, что закончен.
- Требование: [Раунд 1 review](../issues/381-импорт-старого-harness-ссылки-и-hook-через-интерпретатор.md#раунд-1-review)
- Риски и пробелы test-ов: `| tee ~/hook.log` тоже считается командой человека; это осторожный выбор.

## 6. Неразобранная команда не остаётся без файла

Code: `src/main/harness/migrate/plan.ts:408-411` · key lines: 409

```ts
    // What else the command may run: only a file the move can take matters.
    const named = substitutes || steps.some((step) => !step.sure) ? removable.filter((rel) => namesFile(hook.command, rel, claudeHomes, userHome)) : []
    const stays = entries.map((rel) => fileRows.get(rel)).find((file) => file !== undefined)
    if (harness.length === 0 && stays === undefined && named.length === 0) continue
```

- Что делает: для команды, в которой нет уверенности, ищет в тексте файлы, которые перенос может удалить. Если сам файл Harness не найден среди команд, строка предлагает только «Keep».
- Почему здесь: `plan.ts` назван в «Где в коде»; отказ в `apply.ts` уже был и читает эти же файлы.
- Без него: `env bash <файл>` молча терял бы свой файл.
- Требование: [Что делаем](../issues/381-импорт-старого-harness-ссылки-и-hook-через-интерпретатор.md#что-делаем)
- Риски и пробелы test-ов: имя, собранное из переменных самой команды, в тексте не найти.

## 7. Что сознательно не меняли

- `under`, `within` и `refuseLinks`: защита от записи за две папки та же.
- Формат `manifest.json`: в старом backup-е лежит свой `restore.mjs`.
- Gate registry, которая сама относительная ссылка, переезжает той же строкой и на новом месте никуда не ведёт; это вне тикета и названо в «Итог».

## 8. Как проверено

- Три новых файла test-ов с `--repeats 9` — exit 0; 22 test-а красные на прежнем коде. Все test-ы переноса и их соседи — exit 0.
- 55 mutant-ов после раунда 1 и 11 после раунда 2 красные. `pnpm lint`, `pnpm typecheck` — exit 0. gate fast не запускался: полный run — CI. Windows не проверялась.

## Проверить себя

### 1. Почему мало заменить `existsSync` на `lstat`?
Ответ: `cpSync` на ссылке, которая никуда не ведёт, падает с ENOENT, и откат остановился бы на середине.
Строки: `src/main/harness/migrate/restore.ts:356-359`

### 2. Команда `~/bin/mine.sh ~/.claude/hooks/stop.sh`: что с ней станет?
Ответ: ничего. Все её команды прочитаны, и это один script человека; путь — его аргумент, поэтому файл в тексте не ищут и отказа нет.
Строки: `src/main/harness/migrate/plan.ts:408-411`

### 3. Почему план строится по пути из настроек, а не по настоящему?
Ответ: `settings.json` называет `~/.claude`, и только так строки совпадают со строками формы; записи идут по настоящей папке.
Строки: `src/main/harness/migrate/apply.ts:363-365`
