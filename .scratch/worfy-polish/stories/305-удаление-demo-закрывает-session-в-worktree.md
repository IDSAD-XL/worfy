# Code story — worfy-polish 305: Удаление Demo project закрывает и Session в его worktree

Kind: pr · Epic: worfy-polish · Ticket: 305 · PR: - · Language: ru

## 1. Что было не так

Удаление Demo project искало Session-ы и Terminal-ы demo только по пути. Те, что работали в git worktree вне его папки,
оставались открытыми и писали в репозиторий, которого уже нет.

- Требование: [Что происходит](../issues/305-удаление-demo-закрывает-session-в-worktree.md#что-происходит)

## 2. Что относится к demo

Code: `src/main/getting-started/remove.ts:143-155` · key lines: 148, 151, 154

```ts
/**
 * Whether `cwd` is inside the demo's `folder` or in a git worktree of its repository elsewhere, one removed since
 * included (projectOfFolder). The folder is the record's, so a demo that left the list is found too.
 */
function ofDemo(cwd: string, folder: string): boolean {
  if (within(cwd, folder)) return true
  // A worktree of another repository, one made inside the demo's folder, is not the demo's.
  const repository = claudeConfigKey(realpathOrSelf(cwd))
  if (within(repository, folder) && !within(folder, repository)) return false
  const demo = spellings(folder).map((path) => ({ path }))
  // A memory of its own: this lookup is not over the listed Projects, so the app's must not learn from it.
  return projectOfFolder(demo, cwd, new Map()) !== undefined
}
```

- Что делает: папка относится к demo, если лежит внутри его папки или в git worktree его репозитория. Worktree другого репозитория, даже созданного внутри папки demo, не относится.
- Почему здесь: Ticket называет `closeInside` этого файла и `project-of-folder.ts`; `closeInside` спрашивает `ofDemo` о каждой Session и каждом Terminal до удаления папки.
- Без него: Session в worktree вне папки осталась бы открытой после удаления репозитория.
- Требование: [Готово, когда](../issues/305-удаление-demo-закрывает-session-в-worktree.md#готово-когда)
- Риски и пробелы test-ов: уже удалённый worktree находится, только если worfy видел его папку, пока он был на месте. Worktree demo внутри другого Project-а из списка отдельным test-ом не покрыт.

## 3. Что сознательно не меняли

- Папка worktree вне demo не удаляется: в ней данные человека.
- Папка demo удаляется целиком, вместе с репозиторием, который человек создал внутри неё.
- `closeInside` в `src/main/projects/remove.ts` остался прежним: там Session-ы вложенного Project-а живут дальше, а папка demo исчезает вся.

## 4. Как проверено

- `node scripts/vitest-electron.mjs test/contract/getting-started-remove.test.ts --repeats 9` — exit 0.
- Новый test на прежнем коде — exit 1, оба случая красные: demo в списке и demo вне списка.
- 8 mutant-ов: поиск только по пути, общая память worktree, вложенный репозиторий без исключения, поиск после удаления и другие — все красные.
- `pnpm lint` и `pnpm typecheck` — exit 0. gate fast не запускался: полный run — CI.

## Проверить себя

### 1. Почему demo, которого уже нет в списке Project-ов, всё равно находит свои worktree?
Ответ: `projectOfFolder` получает не список, а папку из записи demo.
Строки: `src/main/getting-started/remove.ts:143-155`

### 2. Зачем поиску своя память вместо общей?
Ответ: он идёт не по списку Project-ов; общая память запомнила бы worktree удалённого demo, и новый demo в той же папке получил бы его себе.
Строки: `src/main/getting-started/remove.ts:143-155`

### 3. Session работает в worktree репозитория, который человек создал внутри папки demo; сам worktree снаружи. Закроется ли она?
Ответ: нет: её репозиторий лежит в папке demo, но это не репозиторий demo.
Строки: `src/main/getting-started/remove.ts:143-155`
