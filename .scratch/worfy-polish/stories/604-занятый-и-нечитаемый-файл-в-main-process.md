# Code story — worfy-polish 604: Занятый файл, нечитаемый файл и чужой хвост в ошибке: мелкая устойчивость main process

Kind: pr · Epic: worfy-polish · Ticket: 604 · PR: - · Language: ru

## 1. Что было не так

Семь мест, где worfy терял что-то из-за мелочи. Файл, занятый антивирусом, стоил положения окна или секрета связи. Команда `codex`, оставшаяся после аварии, держала Update две минуты. Нечитаемый ответ сервера не давал создать сервис Report-ов. Разговор Orchestrator-а считался пропавшим, хотя папка была догадкой. В ошибке локального сервера оставался конец ключа. Зависание получало сборку дня. Одно задание сервера Report-ов ждало вечно. Все семь подтвердились: test на каждое был красным на прежнем коде.

- Требование: [Что строить](../issues/604-занятый-и-нечитаемый-файл-в-main-process.md#что-строить)

## 2. Остановить только ту команду, которую записали

Code: `src/main/update/left-commands.ts:66-91` · key lines: 72

```ts
  const isIt = async ({ pid, at }: StartedProcess): Promise<boolean | null> => {
    const asked = Date.now()
    const began = await start(pid, platform)
    if (began === null || began === 'gone') return began === null ? null : false
    // `ps` says how long ago it was, so a slow answer puts the start later than it was.
    const lag = began - Date.parse(at)
    return lag >= -SLACK_MS && lag <= SLACK_MS + (Date.now() - asked)
  }
  const stop = async (each: StartedProcess): Promise<void> => {
    for (const signal of ['SIGTERM', 'SIGKILL'] as const) {
      // Right before the signal: it may have ended, and its pid be another's.
      const it = await isIt(each)
      if (it === null) return
      if (!it) break
      try {
        process.kill(each.pid, signal)
        console.warn(`[update] a command an earlier worfy left at work (process ${each.pid}) gets ${signal}`)
      } catch {
        // Gone meanwhile.
        break
      }
      const until = Date.now() + waitMs
      while (Date.now() < until && (await isIt(each)) === true) await new Promise((resolve) => setTimeout(resolve, LOOK_MS))
    }
    commands.delete(each)
  }
```

- Что делает: пока идёт команда из копии worfy, её pid и время старта лежат в `state.json` папки Update. Следующий worfy на старте берёт прежний список и перед каждым сигналом спрашивает систему, когда начался процесс с этим pid. Совпало — SIGTERM, через 5 секунд SIGKILL. Не совпало — запись забыта, процесс не тронут. Система не ответила — процесс не тронут, а запись остаётся. Старт команды записывается сразу, конец — вместе со следующей записью или через 2 секунды: каждая запись держит main.
- Почему здесь: ticket называет `left-process.ts`, который уже читал время старта процесса; новый модуль берёт оттуда и функцию, и допуск в 2 секунды.
- Без него: после аварии worfy оставшаяся `codex plugin list` держит замену копии две минуты, и Update получает отказ.
- Требование: [Что строить](../issues/604-занятый-и-нечитаемый-файл-в-main-process.md#что-строить)
- Риски и пробелы test-ов: чужой процесс с тем же pid, начатый в те же 2 секунды, был бы остановлен. Программы из PATH, например git, не записываются: копию они не держат. На настоящей Windows это не запускалось.

## 3. Кто говорит, что команда из копии

Code: `src/main/workflow/profile.ts:385-393` · key lines: 387

```ts
export function endOnExit(child: ChildProcess, { ofCopy = false }: { ofCopy?: boolean } = {}): () => void {
  runningScripts.add(child)
  const ended = ofCopy && child.pid !== undefined ? copyCommands?.(child.pid) : undefined
  if (!process.listeners('exit').includes(killRunningHarnessScripts)) process.on('exit', killRunningHarnessScripts)
  return () => {
    runningScripts.delete(child)
    ended?.()
  }
}
```

- Что делает: `endOnExit` и раньше знал каждую команду, которая завершается вместе с worfy. Теперь тот, кто запускает программу из копии, говорит `ofCopy`, и её pid записывается до ответа команды.
- Почему здесь: через `endOnExit` уже идут все три места, где запускаются `codex` и `claude` из копии; новых import-ов им не нужно.
- Без него: список команд в `state.json` был бы всегда пуст.
- Требование: [Что строить](../issues/604-занятый-и-нечитаемый-файл-в-main-process.md#что-строить)
- Риски и пробелы test-ов: новое место, которое запустит программу из копии и не скажет `ofCopy`, ничто не заметит.

## 4. Ответ сервера, который нельзя прочитать

Code: `src/main/insights/service.ts:184-191` · key lines: 186

```ts
  private lastAnswer(): Answers | undefined {
    try {
      return readAgain(() => readAnswers(this.options.folder))
    } catch (error) {
      this.warn(`the last answer of the server could not be read: ${reasonOf(error)}`)
      return this.answers
    }
  }
```

- Что делает: пробует прочитать `answers.json` ещё несколько раз, 150 ms в сумме. Не вышло — предупреждение в log, и действует то, что известно; на старте это ничего.
- Почему здесь: ticket называет эту строку: исключение из неё не давало создать сервис.
- Без него: Report-ы не считались и не отправлялись до следующего старта worfy.
- Требование: [Что строить](../issues/604-занятый-и-нечитаемый-файл-в-main-process.md#что-строить)
- Риски и пробелы test-ов: если в файле было «остановиться», об этом узнают ещё раз: уходит один Report, и ответ на него приносит новый файл.

## 5. Ответил ли login shell, когда агент стартовал

Code: `src/main/agent/orchestrator.ts:1069-1085` · key lines: 1080

```ts
        if (event.state === 'starting' && run.up === true) {
          run.up = false
          run.unsure = undefined
        }
        if (inTurn(event.state) && (run.session?.backgroundTasks().length ?? 0) === 0) run.turnSinceTasks = true
        if (event.state === 'error') {
          const asStarted = run.unsure
          // The next message starts another process.
          run.unsure = undefined
          run.up = false
          if (run.resume !== undefined && !run.initSeen && NO_CONVERSATION.test(event.error ?? '')) {
            const unsure = asStarted ?? this.unsureNow(entry)
            if (unsure === undefined) this.startOver(entry, run)
            else void this.lost(entry, run, sessionId, unsure)
            return
          }
        } else if (run.resume !== undefined && !run.initSeen && event.state !== 'closed') run.unsure ??= this.unsureNow(entry)
```

- Что делает: вопрос «может ли папка быть не той» задаётся, как только процесс агента начал работать, и ответ хранится до конца этого процесса. Restart начинает новый процесс, поэтому прежний ответ забывается; interrupt до ответа процесса его не меняет. Агент не нашёл разговор — решает этот ответ, а не то, что известно теперь.
- Почему здесь: ticket называет это место: вопрос задавался после отказа, когда shell мог уже ответить.
- Без него: shell отвечал между стартом и отказом, папка казалась верной, и Orchestrator начинал новый разговор вместо прежнего.
- Требование: [Что строить](../issues/604-занятый-и-нечитаемый-файл-в-main-process.md#что-строить)
- Риски и пробелы test-ов: пока shell не ответил, сообщение не проходит: для Codex до следующего старта worfy, для Claude Code до нового чтения shell. Restart до того, как процесс ответил на проверку старта, прежний ответ не забывает; следующее сообщение спросит заново.

## 6. Конец ключа — не продолжение пути

Code: `src/main/integrations/proxy.ts:294-305` · key lines: 304

```ts
function whatFollows(before: string, word: string, last: boolean): 'path' | 'argument' | 'key' {
  const is = (path: string): 'file' | 'folder' | null => {
    try {
      return statSync(path).isDirectory() ? 'folder' : 'file'
    } catch {
      return null
    }
  }
  if (is(`${before} ${word.split(/[\\/]/u)[0]!}`) === 'folder') return 'path'
  if (is(before) === 'file') return 'argument'
  return KEY_WITH_SLASH.test(word) && !(last && PROGRAM_FILE.test(word)) ? 'key' : 'path'
}
```

- Что делает: в пути программы бывают пробелы, поэтому слово со «/» может продолжать папку, а может быть ключом. Решает диск: есть такая папка — путь идёт дальше, программа уже найдена — дальше аргументы. На диске нет ни того, ни другого, а слово похоже на ключ — имя берётся только из первого слова команды: слова между ними тоже могут быть ключами. Исключение — файл программы, например `server.js`, который кончает путь.
- Почему здесь: ticket называет эту функцию; остальные признаки аргумента она уже знала.
- Без него: ключ `Ab3dEf6h/Jk9mNp2q` после программы, которой нет, оставлял в ошибке свой конец.
- Требование: [Что строить](../issues/604-занятый-и-нечитаемый-файл-в-main-process.md#что-строить)
- Риски и пробелы test-ов: ключ короче 12 знаков или без цифр после программы, которой нет на диске, всё ещё виден. Если нет и папки с пробелом в имени, вместо имени программы может стоять начало имени папки.

## 7. Зависание получает сборку, в которой оно было

Code: `src/main/insights/collect.ts:587-590` · key lines: 589

```ts
      const [first, last] = [blocks.reduce((a, b) => (b.at < a.at ? b : a)), blocks.reduce((a, b) => (b.at > a.at ? b : a))]
      const firstBuild = first.build === undefined ? day.firstBuild : numberOfBuild(first.build)
      const lastBuild = last.build === undefined ? day.lastBuild : numberOfBuild(last.build)
      this.add(day, identity, { count: lengths.length, firstBuild, lastBuild, example: `the longest took ${Math.max(...lengths)} ms` }, last.at)
```

- Что делает: строка `main-thread.log` теперь кончается номером сборки, и Report берёт сборки первого и последнего зависания, а не первую и последнюю за день. У строки прежней сборки номера нет, и для неё остаются сборки дня.
- Почему здесь: ticket называет это место; сам номер пишет `src/main/perf/watchdog.ts`.
- Без него: после Update в середине дня зависание прежней сборки выглядело как зависание новой, и исправленная ошибка могла открыться снова.
- Требование: [Что строить](../issues/604-занятый-и-нечитаемый-файл-в-main-process.md#что-строить)
- Риски и пробелы test-ов: после отката прежний worfy не прочитает новые строки; они выпадут из его счёта и из «Settings → Diagnostics».

## 8. Задание, которое никто не возьмёт

Code: `insights-server/src/store.ts:322-324` · key lines: 324

```ts
  // takeJob passes over a job of an error without an issue that no known installation has any more: the owner removed the issue by
  // hand after its days were deleted. The next Report of the error asks for an issue anew.
  await db.prepare(`DELETE FROM issue_jobs WHERE times = 0 AND fingerprint <> '${READING}' AND NOT EXISTS (SELECT 1 FROM issues WHERE issues.fingerprint = issue_jobs.fingerprint)`).all()
```

- Что делает: ночная уборка удаляет задание, которое ещё не пробовали, если у его ошибки нет issue. Задание чтения комментариев не трогается.
- Почему здесь: ticket называет это место; рядом та же уборка удаляет старые дни.
- Без него: владелец удалил строку issue руками, а задание оставалось в таблице навсегда.
- Требование: [Что строить](../issues/604-занятый-и-нечитаемый-файл-в-main-process.md#что-строить)
- Риски и пробелы test-ов: у ошибки, которая ещё есть у известных установок, `times` больше нуля, и её задание остаётся. Если удалённая ошибка вернётся, issue попросит следующий Report о ней. Проверено на замене базы в test-ах, не на настоящем сервере.

## 9. Что сознательно не меняли

Пять файлов worfy с JSON по-прежнему переименовываются одним вызовом: их нет в списке ticket-а. Они перечислены с причиной в `test/unit/busy-file-moves.test.ts`, и новый обычный `rename` в `src/main` делает этот test красным. В причине ошибки имя с точкой показывается, только если это имя из JavaScript и Node или файл кода рядом с другим: иначе в текст прошло бы имя сайта или папки человека.

## 10. Как проверено

Vitest: изменённые test-ы, test-ы затронутых модулей, сканы репозитория и файлы, которые называют изменённый код, — 364 файла, exit code 0; часть test-ов на Mac пропускается. Семь файлов на загруженном Mac сначала не уложились в своё время и прошли при повторе с `WORFY_TEST_TIMEOUT_SCALE=6`. Изменённые test-ы, кроме двух самых долгих файлов, прошли ещё и с `--repeats 9`. После review — пять изменённых test-файлов с `--repeats 9` и ещё 34 файла затронутых модулей; `app-user-model-id` под нагрузкой не уложился в своё время и прошёл один. Проверка типов и eslint по изменённым файлам: exit code 0. На каждый из семи пунктов test был красным на прежнем коде, mutant-ы из «Итога» все красные. Windows, настоящий сервер Report-ов, e2e, `gate fast` и весь набор test-ов здесь не запускались: их проверяет CI.

- Требование: [Готово, когда](../issues/604-занятый-и-нечитаемый-файл-в-main-process.md#готово-когда)

## Проверить себя

### 1. Почему одного pid мало, чтобы остановить оставшуюся команду?
Ответ: Система отдаёт pid заново. Без сверки времени старта worfy мог бы остановить чужую программу, которая получила этот pid после аварии.
Строки: `src/main/update/left-commands.ts:66-73`

### 2. Shell ответил через секунду после старта агента, и агент не нашёл разговор. Почему Orchestrator не начинает новый?
Ответ: Решает ответ, записанный на старте процесса: тогда папка была догадкой, и агент искал не там. Нынешний ответ об этом не скажет.
Строки: `src/main/agent/orchestrator.ts:1069-1085`

### 3. Почему одного вида ключа мало и функция смотрит на диск?
Ответ: Папка с пробелом в имени тоже может выглядеть как ключ. Если она есть на диске, путь идёт дальше; если найдена сама программа, дальше только аргументы.
Строки: `src/main/integrations/proxy.ts:294-305`
