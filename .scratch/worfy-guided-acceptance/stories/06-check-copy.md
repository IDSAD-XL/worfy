# Code story — worfy-guided-acceptance 06: Check copy — worfy открывает второй экземпляр себя на выдуманных данных

Kind: pr · Epic: worfy-guided-acceptance · Ticket: 06 · PR: #3733 · Language: ru

## 1. Что было не так

Пункт «посмотри на экран» worfy открыть не могла: владельцу нужно было самому получить такое состояние в своей worfy. Показать выдуманные данные в ней же нельзя, рядом лежат настоящие. Поэтому worfy запускает себя второй раз, и главная работа здесь — не дать второй копии тронуть настоящее.

- Требование: [Что получает человек](../issues/06-check-copy.md#что-получает-человек)

## 2. Окружение копии пишется с нуля

Code: `src/main/acceptance/check-copy-env.ts:82-107` · key lines: 83, 85, 88, 93, 102

```ts
  return {
    ...(input.platform === 'win32' ? windowsSystem(input) : posixSystem(input)),
    [CHECK_COPY_VAR]: '1',
    WORFY_DATA_DIR: folder.data,
    WORFY_CLAUDE_HOME: folder.claude,
    CODEX_HOME: folder.codex,
    WORFY_AGENT: 'fake',
    WORFY_AGENT_SCRIPTS: folder.agent,
    WORFY_AGENT_SCRIPT: input.script,
    WORFY_CODEX: 'absent',
    WORFY_CLAUDE: folder.absent('claude'),
    WORFY_GH: folder.absent('gh'),
    WORFY_TAILSCALE: folder.absent('tailscale'),
    // The link does not start (check-copy-mode.ts); were it started by hand in the Settings, it would stay on this computer.
    WORFY_LINK_HOST: '127.0.0.1',
    WORFY_LINK_BONJOUR: '0',
    WORFY_FIRST_RUN_AUTO: '0',
    WORFY_GETTING_STARTED_AUTO: '0',
    WORFY_ASSISTANT_OFFER_AUTO: '0',
    WORFY_OPEN_ON: 'canvas',
    // A start that fails says why on stderr, which the first worfy reads; a box would wait for a person.
    WORFY_STARTUP_DIALOG: 'off',
    ...devPage(input),
    ...quiet(input.parent),
  }
}
```

- Что делает: собирает окружение второй worfy. Из родителя берутся только имена, без которых система не запустит программу; все папки ведут в папку копии, вместо агента, `gh` и Tailscale — stand-in или несуществующий файл.
- Почему здесь: Ticket требует перечень, а не вычёркивание: ни токенов, ни `CLAUDE*`, ни `ANTHROPIC*`, ни прокси.
- Без него: токен под именем, о котором никто не подумал, ушёл бы в копию, а `CLAUDE_CONFIG_DIR` привёл бы её к настоящему Claude home.
- Требование: [1. Запуск](../issues/06-check-copy.md#1-запуск)
- Риски и пробелы test-ов: test сравнивает весь перечень на обеих системах, но настоящий Electron с ним ещё не запускали: это делает e2e у Orchestrator-а.

## 3. С признаком, но без своих папок worfy не стартует

Code: `src/main/check-copy-mode.ts:70-92` · key lines: 71, 77, 88, 90

```ts
export function checkCopyRefusal(env: Env = process.env, system: RefusalSystem = thisSystem): string | null {
  if (!isCheckCopy(env)) return null
  const refused = (why: string): string => `${CHECK_COPY_VAR} is set, and ${why}: a Check copy never runs over the real data`
  const { platform, home } = system
  const rules = platform === 'win32' ? win32 : posix
  for (const [name, wanted] of Object.entries(STAND_INS)) {
    const value = env[name] ?? ''
    if ('value' in wanted ? value !== wanted.value : !rules.isAbsolute(value)) return refused(`${name} is not ${'value' in wanted ? `"${wanted.value}"` : 'a full path'}`)
  }
  // The folders worfy and the two CLIs have on this account; both systems tell no letter case apart in their usual file systems.
  const appData = platform === 'win32' ? rules.join(home, 'AppData', 'Roaming') : rules.join(home, 'Library', 'Application Support')
  const real: Readonly<Record<string, string[]>> = {
    WORFY_DATA_DIR: [rules.join(appData, 'worfy'), rules.join(appData, 'worfy-dev')],
    WORFY_CLAUDE_HOME: [rules.join(home, '.claude')],
    CODEX_HOME: [rules.join(home, '.codex')],
  }
  const fold = (path: string): string => rules.join(path, '.').replace(/[\\/]+$/u, '').toLowerCase()
  for (const [name, folders] of Object.entries(real)) {
    if (folders.some((folder) => fold(folder) === fold(env[name]!))) return refused(`${name} is the real folder of this account`)
  }
  if (!system.folderThere(env['WORFY_AGENT_SCRIPTS']!)) return refused('the folder of WORFY_AGENT_SCRIPTS is not there')
  return null
}
```

- Что делает: говорит, почему worfy с признаком не может стартовать: не названа папка или stand-in, папка настоящая, нет папки сценариев. `src/main/check-copy-start.ts` вызывает её первой и выходит с exit code 1.
- Почему здесь: Ticket просит одну функцию признака в этом файле и отказ старта, а не обычную worfy. Проверка настоящих папок добавлена по ходу работы.
- Без него: ошибка в перечне превратила бы копию в обычную worfy над настоящими данными.
- Требование: [2. Что в копии выключено](../issues/06-check-copy.md#2-что-в-копии-выключено)
- Риски и пробелы test-ов: сравниваются пути, а не файлы, поэтому symlink на настоящую папку не узнаётся. Сама worfy такого пути не пишет.

## 4. Службы стоят в таблице

Code: `src/main/check-copy-mode.ts:164-168` · key lines: 165, 167

```ts
/** Starts a service that a Check copy has off: in one, nothing is called and the answer is undefined. */
export function unlessCheckCopy<T>(name: OffService, start: () => T, env: Env = process.env): T | undefined {
  // Read from the table, not taken from the type: a row changed at run time by a test counts too.
  return isCheckCopy(env) && CHECK_COPY_SERVICES[name].copy === 'off' ? undefined : start()
}
```

- Что делает: в копии не вызывает службу, у которой в таблице `off`; в любой другой worfy вызывает всегда. Имя, которого в таблице нет, не компилируется.
- Почему здесь: Ticket даёт таблицу и требует, чтобы новая служба без строки делала test красным. Test разбирает `src/main/index.ts` и находит всё, что старт использует; отдельно он смотрит функции рядом со стартом и модули `src/main/ipc`, которые что-то запускают при загрузке.
- Без него: новая служба, добавленная через месяц, запустилась бы и в копии, и никто бы не заметил.
- Требование: [2. Что в копии выключено](../issues/06-check-copy.md#2-что-в-копии-выключено)
- Риски и пробелы test-ов: служба, которую запускает не `index.ts`, а обработчик IPC по кнопке, в таблице не стоит. Человек может включить такое в Settings копии.

## 5. Сценарий stand-in-а не называет файлов компьютера

Code: `src/shared/acceptance/recipe.ts:344-351` · key lines: 345, 346, 348, 351

```ts
    const { fake, ...fields } = value
    const allowed = typeof fake === 'string' && Object.hasOwn(SCRIPT_LINES, fake) ? SCRIPT_LINES[fake]! : null
    if (allowed === null) return wrong(`fake: expected one of ${Object.keys(SCRIPT_LINES).join(', ')}`)
    const extra = Object.keys(fields).find((key) => !allowed.includes(key))
    if (extra !== undefined) return wrong(`${extra}: no such field here`)
    stops ||= SCRIPT_STOPS.includes(fake)
  }
  return stops ? null : form('', 'never waits and never ends: one line has to be {"fake": "wait_message"}, or {"fake": "exit"}')
```

- Что делает: читает сценарий из данных recipe-а построчно и пропускает только перечисленные строки и поля. `writes`, `fixture` и любое незнакомое поле — отказ; сценарий, который крутился бы без ожидания, тоже.
- Почему здесь: одно правило для приложения и для `check-recipe`, его копия лежит в `harness/lib/recipe.cjs`. Вторая защита — в самом stand-in-е: под признаком копии он не пишет и не читает вне её папки.
- Без него: сценарий, сделанный из настоящего разговора, с настоящими путями, переписал бы файл владельца сразу при открытии окна, без вопроса.
- Требование: [1. Запуск](../issues/06-check-copy.md#1-запуск)
- Риски и пробелы test-ов: строка для нового вида сценария сначала не пройдёт; её нужно добавить в обе копии правила, их сверяет `recipe-rules-agree.test.ts`.

## 6. Копия уходит сама

Code: `src/main/acceptance/check-copy-side.ts:82-108` · key lines: 90, 98, 99, 103, 107

```ts
  private look(): void {
    let file
    try {
      file = readJsonFile(this.folder.ask, checkAskFileSchema)
    } catch {
      // Windows holds it for a moment, as the other side writes it.
      return
    }
    if (file === undefined || file.ask === null || this.left(file.parent)) {
      this.now = null
      this.stop()
      this.system.exit()
      return
    }
    const { ask, front } = file
    const before = this.now
    const same = before !== null && before.refused?.seq === ask.refused?.seq
    const toFront = before === null || front !== this.front
    if (same && !toFront) return
    this.now = ask
    this.front = front
    this.onAsk(same ? null : ask, toFront)
  }

  private left(parent: number): boolean {
    return this.system.platform === 'win32' ? !this.system.alive(parent) : this.system.ppid() !== parent
  }
```

- Что делает: четыре раза в секунду читает `ask.json`. Файла нет, проверки в нём нет или первой worfy больше нет — копия выходит. «Bring it to the front» меняет только число `front`: окно поднимается, а полоса ничего нового не слышит, и набранные слова остаются.
- Почему здесь: Ticket выбрал файлы вместо порта: порт открыл бы копию другим процессам. На macOS и Linux смотрят на родителя процесса, потому что старый pid может достаться другой программе.
- Без него: после сбоя первой worfy второе окно осталось бы на экране, и отвечать в нём было бы некому.
- Требование: [3. Разговор двух копий](../issues/06-check-copy.md#3-разговор-двух-копий)
- Риски и пробелы test-ов: на Windows занятый заново pid копия не заметит; её завершит следующий старт worfy.

## 7. Что осталось после сбоя, убирает следующий старт

Code: `src/main/acceptance/check-copy.ts:348-367` · key lines: 359, 364, 365, 366

```ts
export async function sweepCheckCopies(projectDataDirs: readonly string[], system: CopySystem = appSystem()): Promise<void> {
  const swept = projectDataDirs.flatMap((dir) => {
    try {
      return readdirSync(join(dir, CHECK_COPIES)).map((id) => ({ id, root: join(dir, CHECK_COPIES, id) }))
    } catch {
      return []
    }
  })
  if (swept.length === 0) return
  let pids: number[]
  try {
    pids = leftCopies(await system.processes(), system.execPath, swept.map(({ id }) => id))
  } catch {
    console.warn('worfy: a check copy of an earlier start is left, and the running processes could not be listed; the next start looks again')
    return
  }
  for (const pid of pids) system.kill(childOf(pid))
  if (!(await waitFor(() => !pids.some((pid) => system.alive(pid)), GONE_WITHIN_MS))) return
  for (const { root } of swept) await removeFolder(root)
}
```

- Что делает: находит папки копий, ищет процессы с путём этой программы и id папки в command line, завершает их и только потом удаляет папки.
- Почему здесь: Ticket требует сверять pid с путём программы. Числа из файла здесь нет совсем: процесс узнают по command line.
- Без него: папки и окна копились бы после каждого сбоя; а со сверкой по одному pid worfy могла бы завершить чужую программу.
- Требование: [3. Разговор двух копий](../issues/06-check-copy.md#3-разговор-двух-копий)
- Риски и пробелы test-ов: список процессов Windows проверен подстановкой, настоящий PowerShell — в e2e на CI.

## 8. Ответ из второго окна

Code: `src/main/acceptance/check-copy-driver.ts:210-230` · key lines: 211, 214, 215, 216, 222, 229

```ts
    try {
      const { version } = await this.sources.sitting.get()
      const seen = { itemText: row.item.text, shown: shownText(row.recipe), commit: this.sources.build() || null }
      if (answer.kind === 'wrong') {
        const png = answer.picture ? open.copy.takePicture() : null
        if (answer.picture && png === null) throw new Error('The picture did not come: try again, or take the tick off and send your words alone')
        await this.sources.sitting.answer({ id: check.id, version, answer: { kind: 'wrong', ...seen, words: answer.words, step: answer.step } }, png)
      } else await this.sources.sitting.answer({ id: check.id, version, answer: answer.kind === 'skip' ? { kind: 'skip' } : { kind: 'yes', ...seen } })
    } catch (error) {
      // The words stand in the strip still: the person decides what becomes of them.
      const text = messageOf(error)
      try {
        open.copy.refuse({ seq, text: text === CHECK_CHANGED ? OPEN_AGAIN : text })
      } catch (unwritten) {
        // The strip would wait for this for good.
        await this.broken(check, row, this.sources.plain(messageOf(unwritten)))
      }
      return
    }
    await this.goOn(check.id, check.id)
  }
```

- Что делает: отдаёт ответ тому же хранителю, что и вкладка, с текстом пункта и commit-ом сборки. Если пункт тем временем изменился, причина возвращается в полосу, а слова остаются в поле. Снимок `null` значит «без снимка»: прежний удаляется. Потом окно закрывается, а следующая проверка открывается в новой копии.
- Почему здесь: владелец решил, что список и ответы остаются во вкладке, а копия показывает полосу. Поэтому у ответа один хозяин, и двойного счёта нет.
- Без него: ответ из второго окна жил бы отдельно, а слова владельца пропали бы при отказе.
- Требование: [3. Разговор двух копий](../issues/06-check-copy.md#3-разговор-двух-копий)
- Риски и пробелы test-ов: два настоящих окна вместе проверяет только e2e.

## 9. Что сознательно не меняли

- Список, шаги и отправка остаются во вкладке Acceptance.
- Следующая копия заранее не готовится: одна за раз, и у каждой проверки своя, даже если данные у двух одни.
- Пока в копии открыт dialog, клавиша Tab до полосы не доходит, только мышь. Это известное ограничение.
- Выход из worfy о словах в полосе не спрашивает. Update, который ждёт тишины, открытого окна ждёт.
- Канала, который отдал бы снимок окну, Linked machine или телефону, нет. Путь получает только агент, в Ticket идёт имя файла.
- Проверки, где нужна настоящая модель, аккаунт или вторая машина, по-прежнему `cannot`.

## 10. Как проверено

- Unit test-ы и contract test-ы модулей — exit 0; новые и изменённые файлы ещё и с `--repeats 9`.
- 36 нарочных поломок, все красные; перечень — в «Итоге» Ticket-а.
- `check-recipe` — exit 0, 105 recipe-ов.
- Полоса и вкладка сняты с настоящих компонентов в 1280 и 700 px в обеих темах и посмотрены.
- e2e `test/e2e/check-copy.spec.ts` Orchestrator запускал до доработки; после неё он изменён и ещё не запускался.

## Проверить себя

### 1. Кто-то запустил установленную worfy с `WORFY_CHECK_COPY=1` в своём терминале. Что случится?
Ответ: она не стартует: папки и stand-in не названы, причина уходит в stderr, exit code 1. Обычной worfy без части защиты не выйдет.
Строки: `src/main/check-copy-mode.ts:75-78`

### 2. Первая worfy убита, а её pid тут же занял другой процесс. Останется ли копия на macOS?
Ответ: нет. Копия смотрит не на то, жив ли pid, а на то, кто её родитель; после смерти первой worfy родитель другой.
Строки: `src/main/acceptance/check-copy-side.ts:106-108`

### 3. После сбоя worfy не смогла получить список процессов. Почему она не удаляет папку копии?
Ответ: процесс копии может ещё работать в ней. Папка остаётся до следующего старта.
Строки: `src/main/acceptance/check-copy.ts:358-363`
