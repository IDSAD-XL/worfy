# Code story — worfy-polish 522: Ticket во время rebase остаётся в работе, Resolve conflicts и Changes не отказывают зря

Kind: pr · Epic: worfy-polish · Ticket: 522 · PR: - · Language: ru

## 1. Что было не так

Пока rebase ждёт на конфликте, git показывает worktree без ветки. worfy решал, что Ticket никто не делает, и возвращал его в open: его мог взять второй агент. «Resolve conflicts» отвечал «конфликта больше нет», хотя GitHub только пересчитывал состояние после сдвига main. Changes не читал репозиторий с git-lfs, если worfy открыт из Finder: git не находил программу фильтра.

- Требование: [Что делаем](../issues/522-ticket-in-rebase-stays-in-work.md#что-делаем)

## 2. Ветку, которую держит rebase, читает один помощник

Code: `src/main/git/rebase.ts:30-40` · key lines: 34, 37

```ts
export async function rebasedBranch(path: string): Promise<HeldBranch | null> {
  const gitDir = await gitDirOf(path)
  if (gitDir === null) return null
  // `rebase-apply` is the state of `git rebase --apply`.
  for (const state of ['rebase-merge', 'rebase-apply']) {
    const read = async (name: string): Promise<string> => (await readFile(join(gitDir, state, name), 'utf8').catch(() => '')).trim()
    const head = await read('head-name')
    if (head.startsWith('refs/heads/')) return { branch: head.slice('refs/heads/'.length), tip: (await read('orig-head')) || null }
  }
  return null
}
```

- Что делает: читает из файлов rebase имя ветки и commit, на который она указывает, пока rebase не кончился. git не запускается.
- Почему здесь: ticket просит один общий помощник вместо второй копии; прежняя лежала в `src/main/changes/subjects.ts` и служила только Changes.
- Без него: Ticket посреди rebase снова считался бы свободным, а badge-и gate и корни Auto-approval теряли бы его worktree.
- Требование: [Что делаем](../issues/522-ticket-in-rebase-stays-in-work.md#что-делаем)
- Риски и пробелы test-ов: `git bisect` тоже отсоединяет `HEAD`, но этих файлов не пишет, и его ветка не узнаётся.

## 3. Ticket читается с commit-а ветки, а не с шага rebase

Code: `src/main/workflow/reader.ts:741-744` · key lines: 742, 744

```ts
    const ref = field('branch')
    const held = ref ? null : await rebasedBranch(path)
    const branch = held?.branch ?? ref?.replace(/^refs\/heads\//, '')
    if (branch && names(branch)) result.push({ path, branch, head: held?.tip ?? head, ...(held ? { rebasing: true } : {}) })
```

- Что делает: у worktree без ветки спрашивает о rebase. Head такой записи — commit, на который ветка указывает сейчас.
- Почему здесь: это место названо в ticket-е. Правило о head следует из кода: по нему кэш веток решает, перечитывать ли статус.
- Без него: с `HEAD` шага вместо commit-а ветки кэш запомнил бы новый head раньше времени и после конца rebase не перечитал бы статус.
- Требование: [Что делаем](../issues/522-ticket-in-rebase-stays-in-work.md#что-делаем)
- Риски и пробелы test-ов: файлы брошенного rebase остаются в папке; помощника спрашивают только о worktree без ветки, и на это есть test.

## 4. Конфликт остаётся в силе, пока GitHub считает

Code: `src/main/github/inbox.ts:472-476` · key lines: 474, 475

```ts
function keptConflict(read: Omit<CachedPull, 'readAt'>, before: ReadPull | undefined): Omit<CachedPull, 'readAt'> {
  const { pull } = read
  if (pull.state !== 'OPEN' || !mergeStateUnknown(pull) || before?.mergeStateStatus !== 'DIRTY' || pull.headRefOid === null || before.headRefOid !== pull.headRefOid || before.baseRefName !== pull.baseRefName) return read
  return { pull: { ...pull, mergeable: before.mergeable, mergeStateStatus: before.mergeStateStatus }, again: true }
}
```

- Что делает: если GitHub ответил `UNKNOWN`, а head прежний, оставляет прочитанный раньше конфликт. `again` велит следующему поиску спросить снова.
- Почему здесь: ticket требует, чтобы кнопка не пропадала. Она рисуется по строке PR inbox, поэтому правило стоит там, где строка читается.
- Без него: после каждого сдвига main кнопка исчезала бы, а клик получал бы отказ «конфликта больше нет».
- Требование: [Что делаем](../issues/522-ticket-in-rebase-stays-in-work.md#что-делаем)
- Риски и пробелы test-ов: если main сам снял конфликт, кнопка живёт до ответа GitHub. Настоящий GitHub не спрашивался.

## 5. git для Changes видит программы login shell

Code: `src/main/changes/git.ts:188-188` · key lines: 188

```ts
export const changesGit: ChangesGit = async (cwd, args, options) => changesGitRunner('git', spawn, await harnessScriptEnv())(cwd, args, options)
```

- Что делает: даёт git окружение login shell вместо окружения самого worfy.
- Почему здесь: ticket называет этот файл и образец, `src/main/schedules/app.ts`. То же окружение получили отпечаток зелёного gate и сигнал о сохранении `docs/product`.
- Без него: `git diff` не находит git-lfs, обязательный фильтр падает, и вместо файлов человек видит ошибку.
- Требование: [Что делаем](../issues/522-ticket-in-rebase-stays-in-work.md#что-делаем)
- Риски и пробелы test-ов: вместо git-lfs в test-е свой фильтр-скрипт в отдельной папке. worfy из Finder не запускался.

## 6. git без ответа не значит «нет ветки»

Code: `src/main/changes/base.ts:87-90` · key lines: 88

```ts
function answered(args: readonly string[], read: GitRead): GitRead {
  if (read.code === null) throw new Error(`git ${args[0] ?? ''} failed: ${read.stderr.trim().split('\n')[0] || 'no answer'}`)
  return read
}
```

- Что делает: если git не запустился или остановлен по времени, бросает его слова.
- Почему здесь: подозрение из пункта 5 ticket-а подтвердилось: timeout читался как «нет общего commit-а».
- Без него: на медленном диске Changes взял бы другую базу или сказал бы, что базы нет.
- Требование: [Что делаем](../issues/522-ticket-in-rebase-stays-in-work.md#что-делаем)
- Риски и пробелы test-ов: остановка по времени подставлена.

## 7. Что сознательно не меняли

- Клик по последней прочитанной строке, когда GitHub не ответил, по-прежнему проходит: так решено в worfy-pr-follow/01, skill сам сверяет head. Отказ с причиной получает только PR, у которого строки нет.
- `git worktree list` в `src/main/ipc/stories.ts` и `src/main/schedules/run.ts` читается как раньше; причины в «Итог» ticket-а.

## 8. Как проверено

- На коде main 25 test-ов из 12 файлов этого ticket-а красные; с исправлением: exit 0.
- Новые и изменённые test-ы с `--repeats 9`: exit 0. 50 соседних test-файлов и test-ы, которые читают весь репозиторий: exit 0.
- `test/unit/pr-inbox-view.test.tsx` рядом с пятью другими файлами дважды вышел за 15 секунд на первом test-е: Mac был сильно нагружен. Отдельно файл дважды: exit 0.
- 8 mutant-ов: все красные.
- Проверка типов, `pnpm lint` и `scripts/check-feature-docs.mjs`: exit 0.

- Требование: [Готово, когда](../issues/522-ticket-in-rebase-stays-in-work.md#готово-когда)

## Проверить себя

### 1. Почему head записи посреди rebase — не `HEAD` worktree?
Ответ: по head кэш решает, перечитывать ли статус ветки. Последний `HEAD` rebase станет head ветки, когда он кончится; запомненный заранее, он скрыл бы новый статус.
Строки: `src/main/workflow/reader.ts:741-744`

### 2. Почему прежний конфликт не переносится на новый head?
Ответ: он относится к тем commit-ам, для которых GitHub его посчитал. Push мог его снять, поэтому на новом head отказ говорит, что GitHub ещё считает.
Строки: `src/main/github/inbox.ts:472-476`

### 3. Почему помощника о rebase спрашивают только о worktree без ветки?
Ответ: файлы брошенного rebase остаются в папке и называют прежнюю ветку, хотя там уже checked out другая.
Строки: `src/main/workflow/reader.ts:741-744`
