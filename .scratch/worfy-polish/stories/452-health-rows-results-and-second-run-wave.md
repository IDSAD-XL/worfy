# Code story — worfy-polish 452: Health говорит правду о gh и втором аккаунте, Run wave не отправляется дважды, Results не хранит старое

Kind: pr · Epic: worfy-polish · Ticket: 452 · PR: - · Language: ru

## 1. Что было не так

Медленный gh, git или node краснел в Health check как сломанный, и First run открывался сам. Второй аккаунт Claude Code без bridge
не был виден. Повторный Run wave отправлял тот же текст ещё раз. Results не показывал story, созданную после ухода из раздела.

- Требование: [Что происходит и что делаем](../issues/452-health-rows-results-and-second-run-wave.md#что-происходит-и-что-делаем)

## 2. Timeout — не ответ инструмента

Code: `src/main/first-run/tools.ts:126-129` · key lines: 127

```ts
    const timer = setTimeout(() => {
      settle({ code: null, stdout: '', stderr: `${name} did not answer within ${Math.round(timeoutMs / 1000)} s`, missing: false, timedOut: true })
      kill(child, platform, env)
    }, timeoutMs)
```

- Что делает: ответ по истечении времени несёт `timedOut`. По нему строки git, gh, jq, node становятся `unknown`; `gh auth status` — при любом `code: null`. jq на Windows не обязателен, там он `warn`.
- Почему здесь: ticket требует одно правило в `runTool`. Ошибка запуска и лишний вывод тоже дают `code: null`, поэтому для инструментов нужен отдельный признак.
- Без него: строка говорит «Reinstall it», и First run открывается при старте из-за загруженной машины.
- Требование: [Что происходит и что делаем](../issues/452-health-rows-results-and-second-run-wave.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: `claude --version` и git identity остались предупреждением; на Windows не запускалось.

## 3. GitHub accounts проверяется снова

Code: `src/main/ipc/first-run.ts:320-321` · key lines: 321

```ts
// GitHub accounts on the focus too: a sign-in in a terminal, or a gh that gave no answer in time (worfy-polish ticket 452).
health.registerRecheck('gh-auth', async () => ghAuthCheck(await checkDeps()))
```

- Что делает: когда окно получает focus, строка не в `ok` старше 5 минут спрашивает gh ещё раз.
- Почему здесь: ticket требует того же, что у `github-access`; механизм `registerRecheck` уже был.
- Без него: `unknown` стоит до «Check again», хотя gh давно отвечает.
- Требование: [Что происходит и что делаем](../issues/452-health-rows-results-and-second-run-wave.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: git, jq и node так не проверяются: они ждут «Check again» или Settings → Health.

## 4. Limits смотрит все аккаунты

Code: `src/main/first-run/checks.ts:553-557` · key lines: 554, 556

```ts
  if (open.length === 0) return row('ok', 'statusLine runs the bridge in the Harness home')
  const detail = open.map((each) => each.detail).join('; ')
  const reason = open.find((each) => each.reason !== null)?.reason
  if (reason != null) return row('warn', detail, reason)
  return row('warn', detail, 'Limits of Claude Code in a terminal reach worfy only through its bridge; the dialog shows the new statusLine first', null, [action('limits-bridge', 'Set up…')])
```

- Что делает: OK только когда bridge стоит у каждого аккаунта; иначе называет каждый, где его нет. Если хотя бы одному его поставить нельзя, кнопки нет.
- Почему здесь: ticket требует смотреть все аккаунты и назвать неподключённый. «Set up…» пишет всем сразу и отказывает, когда одному нельзя, поэтому кнопка тогда не сработала бы.
- Без него: строка OK по первому аккаунту, и «Set up…» для второго негде нажать.
- Требование: [Что происходит и что делаем](../issues/452-health-rows-results-and-second-run-wave.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: аккаунт, папки которого ещё нет, не считается, как и в действии.

## 5. Одна Wave Epic-а за раз

Code: `src/main/actions/sent-waves.ts:65-75` · key lines: 67, 69, 70

```ts
    if (session !== null) {
      // Looked at first: a message whose turn never began goes back into the queue when the process dies.
      if (session.queued().items.some((item) => item.text === wave.text)) return 'queued'
      if (wave.before !== null) {
        if (inTurn(session.state)) return 'running'
        const tasks = tasksSince(session, wave.before)
        if (tasks.length > 0) return { tasks }
      }
    }
    this.forget(key)
    return null
```

- Что делает: Wave ещё идёт, если её текст в очереди Orchestrator-а, идёт turn или живы фоновые задачи, начатые после её начала. `before` — задачи, которые жили раньше: они не считаются. Иначе Wave забыта.
- Почему здесь: ticket требует отказа, пока Wave в очереди или идёт, и чтобы законченная или убранная из очереди не мешала.
- Без него: пока Orchestrator не взял Ticket-ы, второй клик отправляет тот же текст. Без `before` dev server, запущенный до Wave, держал бы отказ, пока работает.
- Требование: [Что происходит и что делаем](../issues/452-health-rows-results-and-second-run-wave.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: «continue» для Wave без фоновых задач считается другим сообщением, и следующий клик пройдёт. Задача, о которой человек попросил, пока живы задачи Wave, считается её задачей; отказ её называет. Драйвер Codex о фоновых задачах не сообщает: там Wave кончается со своим turn-ом. Restart worfy память о Wave стирает.

## 6. Отказ до отправки

Code: `src/main/actions/launch.ts:524-534` · key lines: 525, 526, 528

```ts
    const key = JSON.stringify([projectId, epic])
    const now = this.sendingWaves.has(key) ? 'sending' : (this.waves?.underWay(projectId, epic) ?? null)
    if (now !== null) throw new Error(waveUnderWayHint(epic, now, (text) => errorForLinked({ projectId }, text)))
    // Taken before the first await: of two clicks that arrive together one sends.
    this.sendingWaves.add(key)
    try {
      const { sessionId, text, delivery } = await this.sendWave(projectId, epic, false)
      return { sessionId, text, delivery }
    } finally {
      this.sendingWaves.delete(key)
    }
```

- Что делает: отказывает с причиной: отправляется, в очереди, идёт или остались такие-то фоновые задачи; из двух одновременных кликов проходит один. Длинное имя задачи сначала маскируется, потом обрезается: обрезанный token на связанной машине остался бы виден.
- Почему здесь: ticket называет `launch.ts`; кнопка и Command palette вызывают этот метод, Autopilot — другой.
- Без него: два клика подряд успевают оба дойти до отправки.
- Требование: [Что происходит и что делаем](../issues/452-health-rows-results-and-second-run-wave.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: кнопка заранее не сереет, причину человек видит после клика.

## 7. Results хранит только то, за чем следит

Code: `src/main/results/sources.ts:451-457` · key lines: 455

```ts
  private savedOf(dataDir: string): SavedStoryFact[] {
    const kept = this.saved.get(dataDir)
    if (kept != null) return kept
    const facts = savedFacts(dataDir)
    if (kept === null) this.saved.set(dataDir, facts)
    return facts
  }
```

- Что делает: `null` в `saved` значит «за Project-ом следят, ещё не читали»; без записи прочитанное не сохраняется.
- Почему здесь: ticket требует, чтобы чтение, законченное после ухода, не попадало в cache; событие о новой story его уже не сбросит.
- Без него: story, созданной после ухода, нет в списке при следующем открытии.
- Требование: [Что происходит и что делаем](../issues/452-health-rows-results-and-second-run-wave.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: чтение одного Result без открытого списка теперь каждый раз читает stories с диска.

## 8. Что сознательно не меняли

- Autopilot: его Wave не отказывается и не считается, пока он идёт, ручной запуск и так отказан.
- Подпись «Couldn't check:» в окне First run и в sidebar добавляет ещё и renderer, поэтому она видна дважды. Так было и раньше; эти файлы вне Ticket-а.

## 9. Как проверено

- Новые test-ы без исправления: exit 1; с ним: exit 0, изменённые файлы и с `--repeats 9`.
- Test-файлы затронутых модулей по одному, `pnpm typecheck`, eslint на изменённых файлах: exit 0. Mutant-ы нового кода красные.
- gate fast, e2e, окно Electron, настоящие gh, claude и codex, Windows не проверялись.

## Проверить себя

### 1. Почему для git нужен `timedOut`, а для `gh auth status` хватает `code: null`?
Ответ: git, который не запустился или ответил ошибкой, надо чинить, и строка должна остаться красной. Из ответа `gh auth status` нужен только вход, а без кода выхода о нём не известно ничего.
Строки: `src/main/first-run/tools.ts:126-129`

### 2. Wave стояла в очереди, и человек убрал её оттуда, пока Orchestrator занят другим. Почему следующий клик проходит?
Ответ: текста в очереди нет, а turn этой Wave не начинался, поэтому занятый Orchestrator ей не засчитывается.
Строки: `src/main/actions/sent-waves.ts:65-75`

### 3. Почему в `savedOf` проверяется `null`, а не просто отсутствие записи?
Ответ: отсутствие записи значит, что за Project-ом никто не следит; сохранённое тогда не сбросит ни одно событие.
Строки: `src/main/results/sources.ts:451-457`
