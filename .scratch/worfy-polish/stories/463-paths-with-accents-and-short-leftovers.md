# Code story — worfy-polish 463: Autopilot не пишет в `.scratch`, когда в пути Project-а есть «й», и остатки батча 41

Kind: pr · Epic: worfy-polish · Ticket: 463 · PR: - · Language: ru

## 1. Что было не так

macOS считает букву со знаком («й», «é») одной, записана она одним символом или двумя: буквой и знаком. Диск хранит одно написание, а git, Profile или агент могут назвать другое. Политика Auto-approval сравнивала пути посимвольно. Поэтому `.scratch` Project-а с такой буквой в пути внутри `Library/CloudStorage` не узнавался как разрешённая папка, и запись получала запрет на всю `Library`.

- Требование: [Что происходит и что делаем](../issues/463-paths-with-accents-and-short-leftovers.md#что-происходит-и-что-делаем)

## 2. Одно имя для двух написаний

Code: `src/main/agent/auto-approve/roots.ts:744-747` · key lines: 745, 746

```ts
export function keyOf(path: string, ci: boolean, platform: NodeJS.Platform): string {
  const composed = (text: string): string => (platform === 'darwin' ? text.normalize('NFC') : text)
  return ci ? composed(composed(path).toLowerCase()) : composed(path)
}
```

- Что делает: приводит путь к одной форме для сравнения и только на macOS. После перевода в строчные приводит ещё раз: у «ǰ» заглавная буква одним символом не записывается. Открывается файл всегда по исходному пути.
- Почему здесь: ticket называет `keyOf` в `roots.ts` и просит сделать как в `harness/lib/protected-areas.cjs`.
- Без него: запись в `.scratch` такого Project-а получала бы hard deny, а запретная папка, названная вторым написанием, могла сойти за обычную.
- Требование: [Что происходит и что делаем](../issues/463-paths-with-accents-and-short-leftovers.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: том, который различает два написания, политика считает обычным диском macOS, как и guard. Диск в test-ах сделан из stub-а, который отвечает как APFS.

## 3. Запретная папка внутри корня остаётся запретной

Code: `src/main/agent/auto-approve/roots.ts:465-472` · key lines: 467, 468

```ts
  const consider = (area: string, ci: boolean, match: Exclude<Match, null>): void => {
    if (!within(path, area, ci, roots.platform)) return
    const depth = depthOf(area, roots.platform)
    if (depth > found.depth || (depth === found.depth && match.kind === 'hard')) {
      found.best = match
      found.depth = depth
    }
  }
```

- Что делает: выбирает из областей, в которых лежит путь, самую глубокую. Глубина — это число папок в пути, при равенстве побеждает запретная.
- Почему здесь: прежнее правило «побеждает длинная область» сравнивало длины строк, а разложенная буква длиннее на знак.
- Без него: корень с десятком таких букв оказался бы длиннее запретной папки внутри него, и запись туда прошла бы.
- Требование: [Готово, когда](../issues/463-paths-with-accents-and-short-leftovers.md#готово-когда)
- Риски и пробелы test-ов: случай держат три test-а с разными сочетаниями написаний корня, запретной папки, запроса и диска.

## 4. Корень записывается один раз

Code: `src/main/agent/auto-approve/run-approval.ts:515-518` · key lines: 517

```ts
  const record = (path: string | null | undefined): void => {
    const normal = path === null || path === undefined ? null : normalizePath(path, win)
    if (normal !== null && !Object.keys(recorded).some((known) => rootKey(known) === rootKey(normal))) Object.assign(recorded, recordRoots([normal], platform))
  }
```

- Что делает: запоминает настоящее место корня, когда видит его впервые, в любом написании.
- Почему здесь: место названо в ticket-е только общим словом «политика»; строка найдена при просмотре сравнений путей рядом с `keyOf`.
- Без него: папку можно было бы подменить ссылкой и назвать вторым написанием: она записалась бы заново с новым местом, и запись по ссылке прошла бы.
- Требование: [Что происходит и что делаем](../issues/463-paths-with-accents-and-short-leftovers.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: test идёт на настоящем диске и пропускается на Windows.

## 5. Ветка другого worktree

Code: `src/main/agent/auto-approve/policy.ts:781-781` · key lines: 781

```ts
  const sameBranch = (a: string, b: string): boolean => keyOf(a, caseless, context.platform) === keyOf(b, caseless, context.platform)
```

- Что делает: узнаёт ветку в обоих написаниях: на macOS ветка — это файл.
- Почему здесь: то же сравнение, что у путей: в коде рядом уже сказано, что ветки хранятся файлами.
- Без него: `git switch` на ветку соседнего worktree, названную вторым написанием, ждал бы ответа владельца вместо отказа.
- Требование: [Что происходит и что делаем](../issues/463-paths-with-accents-and-short-leftovers.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: правило только запрещает, поэтому стало строже. Правило, которое разрешает работу со своей веткой, не менялось.

## 6. Блок навыка короче 8 000 знаков

Code: `test/contract/harness-plugin.test.ts:239-243` · key lines: 240

```ts
  const shellBlocks = (text: string): { line: number; length: number }[] =>
    [...text.replaceAll('\r\n', '\n').matchAll(/^[ \t>]*```(?:bash|sh|shell|zsh)\b[^\n]*\n([\s\S]*?)^[ \t>]*```/gm)].map((found) => ({
      line: found.input.slice(0, found.index).split('\n').length,
      length: (found[1] ?? '').length,
    }))
```

- Что делает: находит в Markdown все shell-блоки, в списках и цитатах тоже. Соседний test требует, чтобы каждый был короче 8 000 знаков.
- Почему здесь: ticket просит test на длину блоков в `harness/skills/`.
- Без него: длинный блок сломался бы только в CI на Windows, как `owner-check` в батче 40.
- Требование: [Что происходит и что делаем](../issues/463-paths-with-accents-and-short-leftovers.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: считается текст файла. Claude Code подставляет в него путь плагина, и команда выходит немного длиннее.

## 7. Что сознательно не меняли

- Отчёт фоновой задачи, который агент прочёл посреди хода, остаётся в счёте, и сообщение человека сразу после такого хода ждёт до 30 с. События Claude Code не говорят, что отчёт прочитан, а снятый наугад отчёт мог бы пропасть. Подробно — в Итоге ticket-а.
- Регистр букв у корней на macOS по-прежнему различается, у запретных папок — нет.

## 8. Как проверено

- `node scripts/vitest-electron.mjs --repeats 9` на пяти изменённых файлах test-ов — exit 0.
- Соседние test-ы политики, включая `guard-policy-parity.test.ts`, — exit 0; `guard-areas.test.sh` — exit 0.
- Десять новых test-ов первого пункта были красными до исправления; 15 mutant-ов красные. После review добавлены ещё test-ы, и красные ещё девять mutant-ов.
- `pnpm typecheck` — exit 0.

## Проверить себя

### 1. Почему глубину области нельзя сравнивать по длине исходной строки?
Ответ: разложенная буква занимает на знак больше, и корень с такими буквами может оказаться «длиннее» запретной папки внутри него. Тогда запись в запретную папку прошла бы.
Строки: `src/main/agent/auto-approve/roots.ts:467-468`

### 2. Почему на Linux написания не приводятся к одному?
Ответ: там это две разные папки. Приведение разрешило бы запись в чужую папку, похожую именем на корень.
Строки: `src/main/agent/auto-approve/roots.ts:745-745`

### 3. Что случилось бы, если бы корень записывался отдельно для каждого написания?
Ответ: папку, подменённую ссылкой, запрос назвал бы вторым написанием, и новым настоящим местом корня стала бы цель ссылки.
Строки: `src/main/agent/auto-approve/run-approval.ts:517-517`
