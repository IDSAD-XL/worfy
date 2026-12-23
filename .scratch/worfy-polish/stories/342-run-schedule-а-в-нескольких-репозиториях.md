# Code story — worfy-polish 342: Scheduled run в Project-е из нескольких репозиториев: worktree в каждом

Kind: pr · Epic: worfy-polish · Ticket: 342 · PR: - · Language: ru

## 1. Что было не так

Папка Project-а из нескольких репозиториев сама не git repository, а run делал один worktree в корне Project-а. Поэтому
такому Project-у Schedule был недоступен: run кончался строкой «Skipped: Project not found», и Schedule вставал на паузу.

- Требование: [Что происходит](../issues/342-run-schedule-а-в-нескольких-репозиториях.md#что-происходит)

## 2. Репозиторий берётся по месту в Project-е

Code: `src/main/schedules/repositories.ts:108-123` · key lines: 110, 117, 121

```ts
export async function repositoryRoot(root: string, repository: string): Promise<string> {
  const parts = repository.split('/')
  if (parts.some((part) => part === '' || part === '.' || part === '..' || part !== basename(part))) throw new Error(`${repository} is no place in the Project folder`)
  let folder = root
  for (const part of parts) {
    folder = join(folder, part)
    const found = await lstat(folder).catch(() => null)
    if (found === null) throw new Error(`${repository}: ${folder} is not there`)
    // A Windows junction is a link to lstat as well.
    if (found.isSymbolicLink()) throw new Error(`${repository}: ${folder} is a link`)
    if (!found.isDirectory()) throw new Error(`${repository}: ${folder} is no folder`)
  }
  const dotGit = await lstat(join(folder, '.git')).catch(() => null)
  if (dotGit?.isDirectory() !== true && dotGit?.isFile() !== true) throw new Error(`${repository} is not the top of a git repository`)
  return folder
}
```

- Что делает: проходит путь `apps/web` от папки Project-а по одной папке, отказывает на ссылке и требует у последней папки свой `.git`.
- Почему здесь: место хранит запись run-а, и его заново проходят старт, политика и уборка: Amendment ADR-0098 требует проверки при каждом открытии.
- Без него: путь из Profile-а или из записи увёл бы worktree и корень политики за пределы Project-а.
- Требование: [Что делаем](../issues/342-run-schedule-а-в-нескольких-репозиториях.md#что-делаем)
- Риски и пробелы test-ов: между проверкой и командой git папку можно подменить. Политика сверяет worktree со списком git ещё раз, уже после его создания.

## 3. Ветка занимается так, чтобы чужая не стала своей

Code: `src/main/schedules/run.ts:277-286` · key lines: 280, 283

```ts
    claim: async (root, branch, base) => {
      try {
        // The empty old value: git makes the branch only while there is none.
        await git(root, ['update-ref', `refs/heads/${branch}`, base, ''])
        return true
      } catch (error) {
        if (await refExists(root, `refs/heads/${branch}`)) return false
        throw error
      }
    },
```

- Что делает: создаёт ветку командой, которая не проходит, если ветка есть; «уже есть» отличает от прочих ошибок.
- Почему здесь: `src/main/schedules/run.ts` назван в «Где в коде»; все команды git run-а идут отсюда, с выключенными hook-ами.
- Без него: откат неудачного старта мог бы удалить ветку, которую в тот же миг создал человек.
- Требование: [Что делаем](../issues/342-run-schedule-а-в-нескольких-репозиториях.md#что-делаем)
- Риски и пробелы test-ов: гонка проверена test-ом: ветка появляется прямо перед командой, run берёт имя с `-2`, чужая остаётся.

## 4. Всё или ничего

Code: `src/main/schedules/repositories.ts:280-301` · key lines: 282, 293, 300

```ts
          let claimed = true
          for (const { root: at, repository, base } of all) {
            claimed = await git.claim(at, branch, base).catch((error: unknown) => {
              throw new Error(`${repository}: ${messageOf(error)}`)
            })
            if (!claimed) break
            made.push({ root: at, repository, base, path: null })
          }
          if (!claimed) {
            await undo()
            continue
          }
          for (const each of made) {
            each.path = placeIn(folder, each.repository)
            await git.add(each.root, branch, each.path).catch((error: unknown) => {
              throw new Error(`${each.repository}: ${messageOf(error)}`)
            })
          }
          for (const { name: file, text } of instructions) await writeFile(join(folder, file), text, { flag: 'wx' })
        } catch (error) {
          throw new Error(`${messageOf(error)}${await undo()}`, { cause: error })
        }
```

- Что делает: занимает ветку в каждом репозитории, затем делает worktree-ы и копии инструкций; `made` помнит сделанное, и любая ошибка возвращает его.
- Почему здесь: ADR-0118, Amendment 2026-12-23: не удался один — run не стартует, уже сделанное уходит.
- Без него: после ошибки во втором репозитории в первом оставались бы worktree и ветка, о которых история не знает.
- Требование: [Что делаем](../issues/342-run-schedule-а-в-нескольких-репозиториях.md#что-делаем)
- Риски и пробелы test-ов: если worfy упал между созданием worktree-ов и записью строки, они остаются без записи; так же было и у run-а в одном репозитории.

## 5. Корни политики — ровно worktree-ы run-а

Code: `src/main/schedules/approval.ts:105-118` · key lines: 109, 112, 114

```ts
async function severalPlaces(options: ScheduleApprovalOptions, repositories: NonNullable<ScheduleApprovalOptions['repositories']>): Promise<{ root: string; worktree: string }[]> {
  if (repositories.length === 0) throw new Error('the run has no worktree')
  const folder = options.worktree
  if (!(await isFolder(folder))) throw new Error(`the folder of the run's worktrees ${folder} is not there`)
  if ((await lstat(join(folder, '.git')).catch(() => null)) !== null) throw new Error(`the folder of the run's worktrees ${folder} holds a .git`)
  return Promise.all(
    repositories.map(async ({ repository, worktree }) => {
      const root = await repositoryRoot(options.root, repository)
      const place = placeIn(folder, repository)
      if (!(await sameFolder(worktree, place)) || !(await straightBelow(dirname(folder), place))) throw new Error(`${worktree} is not the worktree of ${repository} in ${folder}`)
      return { root, worktree }
    }),
  )
}
```

- Что делает: для каждого репозитория находит его корень и сверяет, что worktree лежит на своём месте в папке run-а без ссылок по дороге; дальше каждый проверяется по списку git своего репозитория.
- Почему здесь: `approval.ts` назван в «Где в коде»; ADR-0098, Amendment 2026-12-23: папка run-а корнем не становится и `.git` не содержит.
- Без него: папка run-а с чужим `.git` или ссылкой дала бы запись туда, куда run не должен писать.
- Требование: [Готово, когда](../issues/342-run-schedule-а-в-нескольких-репозиториях.md#готово-когда)
- Риски и пробелы test-ов: запись в папку run-а — не allow, а park: в On её может разрешить человек. На Claude Code в `bypassPermissions` политика видит только то, о чём её спросили.

## 6. Push судится по своему репозиторию

Code: `src/main/agent/auto-approve/policy.ts:653-657` · key lines: 654, 656

```ts
function repositoryOf(top: string | null, { context, win }: Prepared): { checkouts: PolicyContext['checkouts']; defaults: readonly string[] } {
  const own = context.repositories?.find(({ checkouts }) => top !== null && checkouts.some((checkout) => samePath(checkout.path, top, win)))
  if (own !== undefined) return { checkouts: own.checkouts, defaults: [own.defaultBranch] }
  return { checkouts: context.checkouts, defaults: [context.defaultBranch, ...(context.repositories ?? []).map(({ defaultBranch }) => defaultBranch)] }
}
```

- Что делает: по верхней папке checkout-а выбирает репозиторий, чьи ветки и основная ветка действуют; без списка — прежние поля, а вне репозиториев run-а закрыты основные ветки всех.
- Почему здесь: файла нет в «Где в коде»: правила о ветках стоят здесь и знали один репозиторий. Это наименьшая правка, с которой hook судит верно.
- Без него: push из `apps/web` в его основную ветку `develop` дошёл бы до владельца как обычный, если у соседа основная `main`.
- Требование: [Что делаем](../issues/342-run-schedule-а-в-нескольких-репозиториях.md#что-делаем)
- Риски и пробелы test-ов: `git push` после `cd api` отдельной строкой судится и из папки run-а: `cd` мог не пройти. Там нет репозитория, поэтому push без имени ветки доходит до владельца; из любой другой папки без `.git` он отклоняется. Лексический разбор прежний: скрипт, который сам запускает git, проходит мимо.

## 7. Инструкции Project-а для Codex

Code: `src/main/schedules/repositories.ts:171-185` · key lines: 174, 179

```ts
async function instructionsOf(root: string): Promise<{ name: string; text: Buffer }[]> {
  const found: { name: string; text: Buffer }[] = []
  for (const { name, from } of INSTRUCTIONS) {
    for (const file of from) {
      const text = await readFile(join(root, file)).catch((error: unknown) => {
        if (codeOf(error) === 'ENOENT') return null
        throw new Error(`the Project's ${file} could not be read: ${messageOf(error)}`)
      })
      if (text === null || text.toString('utf8').trim() === '') continue
      found.push({ name, text })
      break
    }
  }
  return found
}
```

- Что делает: читает `AGENTS.override.md` и `AGENTS.md` Project-а, а без второго — `CLAUDE.md`; их копии кладутся в папку run-а на Codex.
- Почему здесь: ticket требует, чтобы инструкции дошли до обоих Vendor-ов. Codex без `.git` читает только свою папку, Claude Code смотрит и выше.
- Без него: run на Codex шёл бы без правил Project-а.
- Требование: [Что делаем](../issues/342-run-schedule-а-в-нескольких-репозиториях.md#что-делаем)
- Риски и пробелы test-ов: Orchestrator проверил 2026-12-23 на настоящем `codex app-server`, что папка без git принята и её `AGENTS.md` назван в `instructionSources`. Правка файла Project-а во время run-а оставит папку run-а до Remove worktree.

## 8. Remove worktree не прячет отказ

Code: `src/main/schedules/repositories.ts:348-379` · key lines: 359, 364, 371

```ts
export async function removeKeptRepositories(worktrees: KeptWorktrees, root: string, folder: string, line: RunPlaces): Promise<{ places: RunPlaces; refused: string[] }> {
  const refused: string[] = []
  const repositories: RunRepositoryLine[] = []
  for (const each of line.repositories) {
    if (each.worktree === null) {
      repositories.push(each)
      continue
    }
    try {
      // Only what a run makes: ADR-0005 lets worfy touch no other worktree or branch.
      if (!sameSpelling(resolve(each.worktree), resolve(placeIn(folder, each.repository)))) throw new Error(`${each.worktree} is not a worktree of this run`)
      if (!(await straightBelow(folder, each.worktree))) throw new Error(`a link leads to ${each.worktree} from ${folder}`)
      if (each.branch !== null && !each.branch.startsWith('schedule/')) throw new Error(`${each.branch} is not a branch of a scheduled run`)
      const { branchRemoved } = await worktrees.removeKept(await repositoryRoot(root, each.repository), { path: each.worktree, branch: each.branch, base: each.base })
      repositories.push({ ...each, worktree: null, branch: branchRemoved ? null : each.branch })
    } catch (error) {
      refused.push(`${each.repository}: ${messageOf(error)}`)
      repositories.push(each)
    }
  }
  await dropEmpty(folder, line.repositories)
  if (refused.length === 0 && (await isThere(folder))) {
    try {
      const own = await repositoryBelow(folder)
      if (own !== null) throw new Error(`${own} is a git repository the run did not get from the Project: move it first`)
      await removeTreeAsync(folder)
    } catch (error) {
      refused.push(messageOf(error))
    }
  }
  return { places: await left(folder, line.branch, repositories), refused }
}
```

- Что делает: убирает каждый оставшийся worktree отдельно, отказы собирает с причинами, и только без отказов — остальное содержимое папки, если там нет git repository.
- Почему здесь: ADR-0005, Amendment 2026-12-23; отдельная уборка каждого — та же `removeKept`, что у одного репозитория.
- Без него: первый отказ оставил бы на месте и остальные, а человек не узнал бы почему.
- Требование: [Что делаем](../issues/342-run-schedule-а-в-нескольких-репозиториях.md#что-делаем)
- Риски и пробелы test-ов: репозиторий, который удалили из Project-а, не даёт убрать свой worktree кнопкой: он назван в отказе. Commit, который знает только reflog worktree, Remove worktree не защищает: человек подтвердил уборку.

## 9. Пути сравниваются по тому, куда они ведут

Code: `src/main/schedules/same-folder.ts:16-30` · key lines: 19, 29

```ts
async function realOf(path: string): Promise<string> {
  const gone: string[] = []
  for (let at = resolve(path); ; at = dirname(at)) {
    const real = await realpath(at).catch(() => null)
    if (real !== null) return join(real, ...gone)
    if (dirname(at) === at) return resolve(path)
    gone.unshift(basename(at))
  }
}

/** Whether `a` and `b` lead to one folder, there or gone. */
export async function sameFolder(a: string, b: string): Promise<boolean> {
  const [first, second] = await Promise.all([realOf(a), realOf(b)])
  return sameSpelling(first, second)
}
```

- Что делает: берёт настоящий путь обеих сторон, для исчезнувшей папки — путь того, что осталось, и сравнивает их без разницы в записи букв с акцентом на macOS.
- Почему здесь: git печатает настоящий путь worktree, а запись хранит написание Project-а; сравнивали три места, теперь правило одно. Записанное не меняется.
- Без него: с `.claude` в виде ссылки откат удалял ветку и оставлял worktree, а Remove worktree отказывал навсегда.
- Требование: [Что делаем](../issues/342-run-schedule-а-в-нескольких-репозиториях.md#что-делаем)
- Риски и пробелы test-ов: имя с раздельным акцентом проверено только на macOS. Запись через `.claude`-ссылку политика по-прежнему отклоняет, как и в Project-е с одним репозиторием.

## 10. Что сознательно не меняли

- Accept для такого Project-а закрыт: его открывает ticket 343.
- Путь run-а в одном репозитории: имена, база, запись, корни и тексты ошибок прежние, их test-ы не изменены. Строже одно: worktree, чей reflog помнит commit вне веток и tag-ов, остаётся.
- Codex по-прежнему не спрашивает владельца о push: его сразу отказывает guard Harness.
- `src/main/workflow/profile.ts`: взято готовое чтение `readResolvedProfile`.

## 11. Как проверено

- `test/contract/schedule-several-repositories.test.ts` — настоящий git, два репозитория; `test/unit/schedule-several-approval.test.ts` — политика; `test/unit/schedule-several-lines.test.ts` — запись, PR и чтение Profile-а. С `--repeats 9` — exit 0.
- Test-ы Schedule-ов, политики, признаков тихого turn-а и test-ы, которые читают исходники, — 219 файлов, exit 0.
- 103 mutant-а за три раунда, все красные.
- `pnpm lint`, `pnpm typecheck` — exit 0. gate fast не запускался: полный run — CI. Windows не проверялась.

## Проверить себя

### 1. Почему у строки такого run-а нет `base`, хотя у каждого репозитория он есть?
Ответ: прежняя сборка worfy знает только папку и ветку. Без `base` она не продолжит run и не удалит ветку, а новая берёт базы из списка.
Строки: `src/shared/schedules/schedule.ts:181-186`

### 2. Во втором репозитории ветка с нужным именем появилась после проверки. Что останется в первом?
Ответ: ничего. Ветка первого снимается, run берёт следующее имя во всех, а чужая ветка цела.
Строки: `src/main/schedules/repositories.ts:280-301`

### 3. Почему папка run-а не корень политики, хотя Session стартует в ней?
Ответ: корень накрыл бы всё, что лежит рядом с worktree-ами. Запись туда — park, а корни — сами worktree-ы, пока их называет свой репозиторий.
Строки: `src/main/schedules/approval.ts:105-118`
