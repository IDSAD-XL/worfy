# Code story — worfy-polish 503: Остатки review batch-а 50: Stop при ждущем продолжении, имена серверов, упавшая страница с prototype

Kind: pr · Epic: worfy-polish · Ticket: 503 · PR: - · Language: ru

## 1. Что было не так

Остатки review batch-а 50. Wave-продолжение может ждать в очереди Session-а, пока идёт ход человека. Stop в это время не называл её Ticket-ы, они оставались `claimed`, и следующий Run их не брал. Ещё три небольших дефекта: пропадала ссылка на сервер с именем вроде `git.dc1`, prototype viewer-ы переживали падение страницы окна, локальный merge не находился при главной ветке `upstream/main` и в репозитории с `master`.

- Требование: [Что происходит и что делаем](../issues/503-leftovers-of-batch-50.md#что-происходит-и-что-делаем)

## 2. Stop называет Ticket-ы Wave, чей ход не начался

Code: `src/main/autopilot/run.ts:986-991` · key lines: 990

```ts
function cutOffWave(run: Run, reason: AutopilotStopReason | null): readonly number[] {
  if (reason === null || !leavesCutOffWave(reason)) return []
  if (run.firstWave > 0 && run.cycle.wave === run.firstWave) return run.given
  const waiting = waitingContinuation(run)
  return waiting.length === 0 && reason === 'user-stop' ? queuedClaimed(run) : waiting
}
```

- Что делает: к Ticket-ам, над которыми никто не работает, добавляет при Stop `claimed` Ticket-ы Wave, ещё стоящей в очереди.
- Почему здесь: ticket отсылает к правилу `cutOffWave`: по нему пишутся и `left` в `run-stopping`, и `tickets` в `run-stopped`.
- Без него: следующий Run кончился бы, не взяв Ticket, хотя над ним никто не работает.
- Требование: [Что происходит и что делаем](../issues/503-leftovers-of-batch-50.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: другие концы Run-а в это время (Interrupt чужого хода, закрытый или зависший Session) Ticket-ов не называют; закрытый Session закреплён test-ом.

## 3. Запомнить статус при отправке

Code: `src/main/autopilot/run.ts:938-945` · key lines: 942

```ts
function claimedOf(run: Run, nums: readonly number[]): Map<number, string> {
  const claimed = new Map<number, string>()
  for (const num of nums) {
    const status = run.statuses.get(num)
    if (status !== undefined && (JSON.parse(status) as [TicketStatusState | null])[0] === 'claimed') claimed.set(num, status)
  }
  return claimed
}
```

- Что делает: из Ticket-ов, которые Wave берёт с собой, оставляет `claimed` и запоминает статус каждого. При Stop статус сравнивается: изменился — Ticket чей-то.
- Почему здесь: ticket требует, чтобы следующий Run не брал Ticket, над которым кто-то работает; новый claim человека виден только по статусу.
- Без него: Run забрал бы Ticket, который человек занял заново, пока Wave ждала, или открытый Ticket, занятый уже после Stop.
- Требование: [Что происходит и что делаем](../issues/503-leftovers-of-batch-50.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: claim, который ещё не дошёл до чтения статусов, не виден; это окно было и у прежних правил.

## 4. Живая фоновая задача в принятом Session-е

Code: `src/main/autopilot/run.ts:3417-3421` · key lines: 3420

```ts
  private weighHeld(run: Run): void {
    if (run.held.size === 0) return
    const others = (run.cycle.included ?? []).filter((num) => !run.held.has(num))
    setIncluded(run, this.liveTasks(run).length > 0 ? others : [...others, ...run.held])
  }
```

- Что делает: пока в принятом Session-е жива фоновая задача, оставленные Ticket-ы удержаны; когда её нет, следующая Wave берёт их с собой.
- Почему здесь: то же требование ticket-а: ход, стоявший впереди Wave, мог оставить Subagent-а, который работает над этим Ticket-ом.
- Без него: два агента работали бы над одним Ticket-ом.
- Требование: [Что происходит и что делаем](../issues/503-leftovers-of-batch-50.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: чья это задача, worfy не знает, поэтому посторонняя тоже удержит Ticket. Он не теряется: `wave-started` называет его в `held`, и его берёт следующая Wave или следующий Run. Если слать больше нечего, `message` называет Ticket и задачу.

## 5. Точка на конце имени сервера

Code: `src/main/github/ssh-host.ts:53-56` · key lines: 54

```ts
const serverOf = (host: string): string => {
  const name = host.toLowerCase().replace(/\.$/u, '')
  return name === 'ssh.github.com' ? 'github.com' : name
}
```

- Что делает: приводит имя к одному виду: строчные буквы, без точки на конце, `ssh.github.com` как `github.com`. Рядом `SERVER_NAME` признаёт цифры в последней части имени.
- Почему здесь: ticket называет `SERVER_NAME` в этом файле и оба случая.
- Без него: `github.com.` не считался бы GitHub-ом, а ссылка на `git.dc1` пропадала бы.
- Требование: [Что происходит и что делаем](../issues/503-leftovers-of-batch-50.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: alias вида `gitlab.com2` теперь тоже считается именем сервера и остаётся в ссылке, даже если ssh ведёт его на другой хост.

## 6. Упавшая страница окна

Code: `src/main/results/prototype-viewer.ts:284-286` · key lines: 286

```ts
      host.once('destroyed', leave)
      onNewDocument(host, leave)
      onPageGone(host, leave)
```

- Что делает: снимает viewer-ы окна и при падении его страницы, как при перезагрузке.
- Почему здесь: ticket называет `watch` и `onPageGone` по образцу `src/main/cards/ask.ts`.
- Без него: viewer-ы и копии prototype-ов с Linked machine жили бы до следующей загрузки окна.
- Требование: [Что происходит и что делаем](../issues/503-leftovers-of-batch-50.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: падение изображено событием; настоящий процесс страницы не убивали.

## 7. Локальная главная ветка

Code: `src/main/flight-recorder/local-verdicts.ts:65-72` · key lines: 67

```ts
async function localMain(git: GitRunner, repo: string, base: string | undefined): Promise<string> {
  const remotes = base === undefined ? [] : (await git(repo, ['remote'])).stdout.split(/\r?\n/u).filter((name) => name !== '')
  const names = base === undefined ? ['main', 'master'] : basePlaces(base, remotes).flatMap((place) => place?.branch ?? [])
  for (const name of names) {
    if ((await git(repo, ['rev-parse', '-q', '--verify', `refs/heads/${name}^{commit}`])).code === 0) return name
  }
  return names[0]!
}
```

- Что делает: ищет локальную ветку с именем из Profile, затем с именем без remote. Если Profile ветку не называет, ищет `main`, затем `master`, как `preflight`.
- Почему здесь: ticket просит одно правило, только если оно не меняет других вызовов `mainBranchName`; оно их меняло бы, поэтому правило стоит там, где ищут локальный merge.
- Без него: Run history не показывал бы merge Ticket-а без PR при `upstream/main` и в репозитории с `master`.
- Требование: [Что происходит и что делаем](../issues/503-leftovers-of-batch-50.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: `default_branch` из Profile сюда не доходит и не смотрится.

## 8. Что сознательно не меняли

- `mainBranchName`: его зовут ещё четыре места, а отличить remote от части имени ветки без списка remote-ов нельзя.
- Концы Run-а, кроме Stop, пока Wave ждёт в очереди: ticket говорит о Stop.
- Пометка у запроса Codex на права sandbox: вызова в transcript-е нет, дописана только страница.

## 9. Как проверено

- На базе новые test-ы пунктов 1–4 красные, с исправлением зелёные; каждый прошёл по десять раз.
- 103 файла test-ов тронутых модулей и их соседей, typecheck, eslint изменённых файлов, `check-feature-docs`, `check-cyrillic`, `check-personal` — exit 0.
- 28 mutant-ов, все красные. gate fast, e2e и окно Electron не запускались.

## Проверить себя

### 1. Почему при Stop сравнивается статус Ticket-а, а не только то, что он `claimed`?
Ответ: новый claim человека тоже `claimed`, но с другим временем; такой Ticket чей-то, и следующий Run его не берёт.
Строки: `src/main/autopilot/run.ts:938-945`

### 2. Что будет с оставленным Ticket-ом, если в принятом Session-е жива фоновая задача?
Ответ: пока задача жива, ни одна Wave его не берёт: задача может над ним работать. Потом его берёт следующая Wave или следующий Run.
Строки: `src/main/autopilot/run.ts:3417-3421`

### 3. Какую ветку возьмёт Run history при `worktree.base: upstream/main`?
Ответ: локальную `upstream/main`, если она есть, иначе `main`. `master` не ищется: ветку назвал Profile.
Строки: `src/main/flight-recorder/local-verdicts.ts:65-72`
