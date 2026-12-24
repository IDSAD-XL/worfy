# Code story — worfy-polish 398: Run по расписанию видит, что default branch на сервере переименован

Kind: pr · Epic: worfy-polish · Ticket: 398 · PR: - · Language: ru

## 1. Что было не так

Run по расписанию брал имя ветки из `origin/HEAD` клона, а любой неудачный `git fetch` считал отсутствием сети. После переименования `main` на сервере каждый run
стартовал со старой локальной ветки, а в истории стояло «offline», хотя сервер отвечал.

- Требование: [Что происходит](../issues/398-run-по-расписанию-видит-переименованный-default-branch.md#что-происходит)

## 2. После неудачного fetch worfy спрашивает сервер

Code: `src/main/schedules/run.ts:310-343` · key lines: 324, 327, 340

```ts
  const startOf = async (root: string): Promise<{ base: string; offline: boolean }> => {
    const branch = await defaultBranch(root)
    // The Project's (or the Machine's) own ssh command stays: a key named there is the one that reaches origin.
    const sshCommand = (await git(root, ['config', '--get', 'core.sshCommand']).catch(() => '')).trim()
    const ssh = sshCommand === '' ? ['-c', `core.sshCommand=${BATCH_SSH}`] : []
    const fetch = (ref: string): Promise<string> => git(root, [...ssh, 'fetch', '--quiet', '--no-tags', 'origin', ref])
    const commitOf = async (rev: string): Promise<string> => (await git(root, ['rev-parse', '--verify', `${rev}^{commit}`])).trim()
    const remote = `refs/remotes/origin/${branch}`
    const local = `refs/heads/${branch}`
    const firstOf = async (order: readonly string[]): Promise<string> => {
      for (const ref of order) if (await refExists(root, ref)) return commitOf(ref)
      throw new Error(`no branch ${branch} to start from`)
    }
    try {
      await fetch(branch)
    } catch (error) {
      log(`[schedules] git fetch of ${branch} failed; its server is asked what it has`, error)
      const answer = await git(root, [...ssh, 'ls-remote', '--symref', 'origin', 'HEAD', local]).catch(async (refusal: unknown) => {
        // Without an origin there is no server to reach.
        const url = (await git(root, ['remote', 'get-url', 'origin']).catch(() => '')).trim()
        if (url !== '' && (await reaches(root, url))) throw new Error(`${branch} could not be fetched, and origin did not say what its default branch is: ${messageOf(refusal)}`)
        return null
      })
      if (answer === null) return { base: await firstOf([local, remote]), offline: true }
      const now = branchNow(answer, branch)
      if (now === null) throw new Error(`origin has no branch ${branch}, and names no other default branch`, { cause: error })
      await fetch(now.ref).catch((again: unknown) => {
        throw new Error(`${now.ref.slice('refs/heads/'.length)} could not be fetched from origin: ${messageOf(again)}`)
      })
      // The commit the server named: a clone of a single branch keeps no origin/<branch> of another one.
      return { base: await commitOf(now.sha), offline: false }
    }
    return { base: await firstOf([remote, local]), offline: false }
  }
```

- Что делает: удачный fetch идёт как раньше. После неудачного один `ls-remote` спрашивает сразу о прежней ветке и о default branch; run стартует с commit-а, который назвал сервер.
- Почему здесь: `startOf` общий для Project-а с одним и с несколькими репозиториями; `run.ts` назван в ticket-е.
- Без него: run работает на старом коде и называет это «offline».
- Требование: [Что делаем](../issues/398-run-по-расписанию-видит-переименованный-default-branch.md#что-делаем)
- Риски и пробелы test-ов: ветка, которая перестала быть default, но на сервере осталась, базой и остаётся: её fetch удаётся.

## 3. Прежняя ветка, пока она есть, иначе default branch сервера

Code: `src/main/schedules/run.ts:212-222` · key lines: 218, 220

```ts
function branchNow(answer: string, branch: string): { ref: string; sha: string } | null {
  const lines = answer.split(/\r?\n/u).map((line) => line.split('\t'))
  // Exact names: a pattern of ls-remote matches the end of a name too.
  const shaOf = (name: string): string | undefined => lines.find(([value, of]) => of === name && value?.startsWith('ref: ') === false)?.[0]
  const own = `refs/heads/${branch}`
  const sha = shaOf(own)
  if (sha !== undefined) return { ref: own, sha }
  const head = shaOf('HEAD')
  const ref = lines.find(([value, of]) => of === 'HEAD' && value?.startsWith('ref: refs/heads/'))?.[0]?.slice('ref: '.length)
  return head === undefined || ref === undefined ? null : { ref, sha: head }
}
```

- Что делает: читает ответ `ls-remote` по точным именам. Ветку, которая на сервере есть, не меняет; нет её — берёт ту, на которую указывает HEAD сервера.
- Почему здесь: шаблон `ls-remote` совпадает и с концом чужого имени. Полное имя `refs/heads/…` git не примет за опцию, как бы ветку на сервере ни назвали.
- Без него: сбой fetch при живой ветке увёл бы run на другую, а имя вида `--upload-pack=…` стало бы опцией git.
- Требование: [Что делаем](../issues/398-run-по-расписанию-видит-переименованный-default-branch.md#что-делаем)
- Риски и пробелы test-ов: сервер, который не сообщает, куда указывает HEAD, даёт Error с именем ветки; такого сервера в test-ах нет.

## 4. «offline» — только когда до сервера не дойти

Code: `src/main/schedules/reach.ts:72-86` · key lines: 74, 81

```ts
export async function reaches(root: string, url: string): Promise<boolean> {
  try {
    if (isLocalRemote(url)) {
      return await lstat(/^file:\/\//iu.test(url) ? fileURLToPath(url) : resolve(root, url)).then(
        () => true,
        (error: unknown) => !['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? ''),
      )
    }
    const address = await addressOf(url)
    return address !== null && (await connects(address))
  } catch {
    // No form worfy can look at: not known to be there.
    return false
  }
}
```

- Что делает: когда git не получил ответа, worfy сам открывает TCP-соединение к серверу; для папки на диске смотрит, есть ли она.
- Почему здесь: код выхода git одинаков без сети и при отказе, а слова зависят от версии и языка.
- Без него: отказ в доступе снова назывался бы «offline».
- Требование: [Что делаем](../issues/398-run-по-расписанию-видит-переименованный-default-branch.md#что-делаем)
- Риски и пробелы test-ов: proxy не учитывается, отказ за ним читается как «offline»; это записано в комментарии `shortcut:`.

## 5. Имя из ssh config

Code: `src/main/schedules/reach.ts:25-32` · key lines: 27

```ts
function sshAddress(name: string): Promise<{ host: string; port: number }> {
  return new Promise((done) => {
    execFile('ssh', ['-G', '--', name], { timeout: REACH_TIMEOUT_MS, windowsHide: true, encoding: 'utf8' }, (error, stdout) => {
      const value = (key: string): string | undefined => (error === null ? new RegExp(`^${key} (\\S+)`, 'mu').exec(stdout)?.[1] : undefined)
      done({ host: value('hostname') ?? name, port: Number(value('port') ?? SSH_PORT) })
    })
  })
}
```

- Что делает: спрашивает у ssh адрес и порт, которые стоят за именем; ни к кому не подключается.
- Почему здесь: имя вроде `git@work:repo.git` само по себе не адрес, и проверка нашла бы «нет такого сервера».
- Без него: отказ по ключу у такого remote назывался бы «offline».
- Требование: [Что делаем](../issues/398-run-по-расписанию-видит-переименованный-default-branch.md#что-делаем)
- Риски и пробелы test-ов: на Windows этот test пропущен: замену `ssh` там так не запустить.

## 6. Что сознательно не меняли

- `origin/HEAD`, config и локальные ветки человека: worfy их не пишет.
- `worktree.base` из Profile: run его не читал и не читает; вопрос владельцу записан в ticket-е.
- Репозиторий без `origin`: старт с локальной ветки и «offline», как раньше.

## 7. Как проверено

- 39 файлов test-ов Schedules и test-ов исходников — exit 0; два изменённых файла с `--repeats 9` — exit 0. На прежнем коде 12 новых test-ов красные.
- `pnpm typecheck` — exit 0, `pnpm lint` — exit 0. 21 из 22 mutant-ов красный, последний эквивалентен. gate fast не запускался: полный run делает CI.

## Проверить себя

### 1. Почему run стартует с commit-а из ответа сервера, а не с `origin/<ветка>`?
Ответ: клон одной ветки не заводит `origin/<ветка>` для другой, а локальная ветка с тем же именем может быть старой.
Строки: `src/main/schedules/run.ts:339-340`

### 2. Сервер ответил, прежняя ветка на нём есть, а fetch упал. Что будет?
Ответ: ещё один fetch той же ветки; второй сбой — Error с её именем, а не «offline».
Строки: `src/main/schedules/run.ts:336-337`

### 3. Почему отказ в доступе не узнают по тексту ошибки git?
Ответ: текст зависит от версии и языка, а код выхода тот же, что без сети. Поэтому worfy проверяет, принимает ли сервер соединение.
Строки: `src/main/schedules/reach.ts:1-4`
