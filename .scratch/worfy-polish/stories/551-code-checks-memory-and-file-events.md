# Code story — worfy-polish 551: Проверки кода перестают съедать память и поток событий файлов

Kind: pr · Epic: worfy-polish · Ticket: 551 · PR: - · Language: ru

## 1. Что было не так

Проверка типов в новом worktree брала до 4,7 GB и шла минуты, а таких worktree одновременно десятки: у владельца кончилась память. Каждый worktree
добавлял около 44 000 файлов, за которыми следит macOS.

- Требование: [Что измерено](../issues/551-code-checks-memory-and-file-events.md#что-измерено)

## 2. Команда tsc — это TypeScript 7

Code: `package.json:82-82` · key lines: 82

```json
    "@typescript/native": "npm:typescript@7.1.2",
```

- Что делает: ставит нативный compiler под именем `@typescript/native`. Команда `tsc` приходит из него, скрипт `typecheck` не изменился.
- Почему здесь: ticket требует `pnpm typecheck` на версии 7. Имена пакетов — из сообщения команды TypeScript о выходе 7.0.
- Без него: четыре проекта подряд идут 253 s вместо 11 s, пик 4,7 GB вместо 3,1 GB.
- Требование: [Что делаем](../issues/551-code-checks-memory-and-file-events.md#что-делаем)
- Риски и пробелы test-ов: одинаковые ошибки двух версий проверены рукой на 18 примерах, постоянного сравнения в CI нет.

## 3. Имя typescript остаётся за версией 6

Code: `package.json:93-94` · key lines: 93

```json
    "typescript": "npm:@typescript/typescript6@6.0.2",
    "typescript-eslint": "8.71.0",
```

- Что делает: `import ts from 'typescript'` по-прежнему даёт 6.0.3, её команда теперь `tsc6`.
- Почему здесь: ticket оставляет ESLint на версии, которую поддерживает его parser. typescript-eslint принимает `<6.1.0`.
- Без него: parser ESLint и test-ы, которые импортируют compiler, получили бы версию 7 с другим API.
- Требование: [Что делаем](../issues/551-code-checks-memory-and-file-events.md#что-делаем)
- Риски и пробелы test-ов: когда typescript-eslint примет 7, версию 6 убирают рукой, напоминания нет.

## 4. Test: ошибка типа даёт exit 2

Code: `test/contract/code-checks.test.ts:64-81` · key lines: 74

```ts
  it('names a mistake and fails, under the options of this repository', () => {
    const root = tree({
      'tsconfig.json': JSON.stringify({ extends: join(REPO, 'tsconfig.base.json'), compilerOptions: { types: [] }, include: ['*.ts'] }),
      'probe.ts': "export const first = (names: string[]): number => names[0].length\nexport const count: number = 'three'\n",
    })
    const check = () =>
      spawnSync(scriptNode(), [join(MODULES, '@typescript', 'native', 'bin', 'tsc'), '--noEmit', '--pretty', 'false', '-p', root], { cwd: root, encoding: 'utf8', timeout: ms(60_000), windowsHide: true })
    const red = check()
    expect(red.stdout).toContain('probe.ts(1,51): error TS2532')
    expect(red.stdout).toContain('probe.ts(2,14): error TS2322')
    expect(red.status).toBe(2)

    writeFileSync(join(root, 'probe.ts'), 'export const count: number = 3\n')
    const green = check()
    expect(green.stdout + green.stderr).toBe('')
    expect(green.status).toBe(0)
  }, ms(60_000))
})
```

- Что делает: запускает compiler на маленьком проекте с настройками репозитория: две ошибки названы, exit 2; без ошибок exit 0.
- Почему здесь: у версии 7 своя программа на каждую систему. Этот test идёт в CI на Linux, macOS и Windows, а `pnpm typecheck` только на Linux.
- Без него: сломанная программа на macOS или Windows обнаружилась бы у разработчика.
- Требование: [Готово, когда](../issues/551-code-checks-memory-and-file-events.md#готово-когда)
- Риски и пробелы test-ов: красный CI run с нарочной ошибкой не запускался.

## 5. Кеш ESLint знает о своих правилах

Code: `scripts/eslint-cache-version.mjs:22-42` · key lines: 26

```js
/** The files whose change makes every cached verdict void, from the root of the repository. */
export function lintInputs(root) {
  const config = readFileSync(join(root, CONFIG), 'utf8')
  const own = [...config.matchAll(/from '\.\/([^']+)'/g)].map((found) => found[1])
  return [CONFIG, ...own, 'pnpm-lock.yaml', 'node_modules/.pnpm/lock.yaml']
}

/** The version of the lint rules: the same while none of lintInputs changed. */
export function lintVersion(root) {
  const hash = createHash('sha256')
  for (const file of lintInputs(root)) {
    let text = 'none'
    try {
      text = createHash('sha256').update(readFileSync(join(root, file))).digest('hex')
    } catch {
      // Not there: nothing installed by pnpm yet, or a lock file of another layout. It counts as such.
    }
    hash.update(`${file} ${text}\n`)
  }
  return hash.digest('hex').slice(0, 16)
}
```

- Что делает: считает hash от config-а, модулей своих правил и двух lock-файлов.
- Почему здесь: ESLint узнаёт rule по имени и версии plugin-а, а не по коду. Причина записана в начале файла.
- Без него: правило ужесточили, а `pnpm lint` остаётся зелёным на 272 ошибках. Так было при проверке с постоянной версией.
- Требование: [Что делаем](../issues/551-code-checks-memory-and-file-events.md#что-делаем)
- Риски и пробелы test-ов: модуль, который импортирует само правило, в hash не попал бы. Test падает, если такой import появится. Файл, изменённый во время lint-а, может остаться со старым вердиктом до следующей правки.

## 6. Версия есть в config-е каждого файла

Code: `eslint.config.js:97-100` · key lines: 99

```js
  {
    // Every file has the plugin, also one no local rule checks: its version is part of the key of the lint cache.
    plugins: { worfy },
  },
```

- Что делает: включает свой plugin для всех файлов, без единого правила.
- Почему здесь: ключ кеша собирается из plugin-ов этого файла, а свои правила стоят не у всех.
- Без него: `vitest.config.ts` и другие файлы вне `src`, `test`, `scripts` и `harness` остались бы со старым вердиктом.
- Требование: [Что делаем](../issues/551-code-checks-memory-and-file-events.md#что-делаем)
- Риски и пробелы test-ов: test смотрит пять файлов разных слоёв, не все.

## 7. Worktree влитого Ticket-а убирается сразу

Code: `harness/skills/epic-wave/step-4-order-deploy-and-documents.md:175-187` · key lines: 180, 185

```bash
S=MERGED; [ -z "$N" ] || { S=$(cd "$R" && gh pr view "$N" --json state,headRefOid --jq '.state + " " + .headRefOid'); P=${S#* }; }
if [ "${S%% *}" != MERGED ]; then echo "KEEP: PR #$N is not merged: ${S:-no answer from gh}"
elif ! git -C "$R" cat-file -e "${P}^{commit}" 2>/dev/null &&
  { [ -z "$N" ] || ! git -C "$R" fetch -q origin "pull/$N/head" || ! git -C "$R" cat-file -e "${P}^{commit}"; }
then echo "KEEP: the merged head '$P' is not in this repository"
elif ! ST=$(git -C "$W" status --porcelain --untracked-files=all --ignored=matching) || ! H=$(git -C "$W" rev-parse HEAD) ||
  ! { ST=$(printf '%s\n' "$ST" | grep -vE "$G") || [ $? -eq 1 ]; }
then echo "KEEP: $W could not be checked"
elif [ -n "$ST" ]; then echo "KEEP: $W has files that are saved nowhere else (!! means ignored by git)"; echo "$ST"
elif ! git -C "$R" merge-base --is-ancestor "$H" "$P"; then echo "KEEP: $W stands on a commit that was not merged"
elif [ -n "$B" ] && ! git -C "$R" merge-base --is-ancestor "refs/heads/$B" "$P"; then echo "KEEP: branch $B is not here or has commits that were not merged"
elif ! git -C "$R" worktree remove "$W"; then echo "KEEP: git did not remove $W"
elif [ -n "$B" ]; then git -C "$R" branch -D "$B"; fi
```

- Что делает: убирает worktree и ветку, когда PR влит, в нём есть и commit worktree-а, и вся ветка, а из файлов остались только пакеты и сборка. Иначе пишет KEEP и причину.
- Почему здесь: ticket требует проверку перед удалением. Файл назван в «Где в коде».
- Без него: пропали бы новый файл, скрытый настройкой git, commit-ы ветки при detached HEAD и игнорируемый `.env`. Прежние версии блока их теряли.
- Требование: [Что делаем](../issues/551-code-checks-memory-and-file-events.md#что-делаем)
- Риски и пробелы test-ов: блок проверен в bash и zsh на настоящих worktree, и настоящий guard его пропускает; `gh` заменён. Заметка внутри игнорируемой папки сборки уходит без слова. Worktree с submodule остаётся всегда.

## 8. Что сознательно не меняли

- Install прежний. Общий store pnpm даёт 885 записей вместо 43 700, но electron-builder на нём не берёт в приложение программу Codex. Шаги для отдельного ticket-а — в «Итог».
- ESLint идёт в один поток: два потока быстрее, но берут вдвое больше памяти.

## 9. Как проверено

- `pnpm typecheck` exit 0; `pnpm lint` exit 0; 38 файлов test-ов exit 0.
- `bash harness/bin/tests/epic-wave-ship-ticket.test.sh` exit 0; `bash harness/bin/tests/agents-text.test.sh` exit 0.
- Весь набор test-ов, e2e и packaging локально не запускались.

## Проверить себя

### 1. Почему одного `--cache` мало?
Ответ: ESLint не видит изменений в коде правила. Версия plugin-а меняется вместе с файлами правил и делает старый кеш негодным.
Строки: `scripts/eslint-cache-version.mjs:23-27`

### 2. Почему в проекте две версии TypeScript?
Ответ: код проверяет быстрая версия 7, а parser ESLint и test-ы импортируют compiler, и им нужен API версии 6.
Строки: `package.json:82-93`

### 3. Что будет с worktree, в котором есть commit, не попавший в PR?
Ответ: он останется вместе с веткой, и блок напишет KEEP с причиной.
Строки: `harness/skills/epic-wave/step-4-order-deploy-and-documents.md:184-185`
