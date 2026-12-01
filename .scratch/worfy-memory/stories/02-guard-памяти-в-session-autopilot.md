# Code story — worfy-memory 02: Guard памяти в Session Autopilot: отказ на запись в папку памяти, «есть ли человек» на каждом вызове

Kind: pr · Epic: worfy-memory · Ticket: 02 · PR: - · Language: ru

## 1. Что было не так

Session Autopilot идёт в bypassPermissions, и никто не видит, что агент кладёт в Claude memory. Запись в папку памяти
проходила так же, как в Session с человеком: заметку, которую стоило показать владельцу, агент молча оставлял там, где
её читают все следующие Session-ы.

- Требование: [Что строить](../issues/02-guard-памяти-в-session-autopilot.md#что-строить)

## 2. Функция решения

Code: `src/main/agent/memory-guard.ts:69-101` · key lines: 76, 84, 90, 93, 94, 99

```ts
export function memoryToolDecision(
  tool: string,
  input: unknown,
  place: MemoryGuardPlace,
  platform: NodeJS.Platform,
  fsys: FileSystem = nodeFileSystem,
): MemoryToolDecision {
  if (place.attended) return ALLOW
  const field = Object.hasOwn(FILE_TOOLS, tool) ? FILE_TOOLS[tool] : undefined
  if (field !== undefined) {
    const path = fieldOf(input, field)
    if (typeof path !== 'string' || path === '') return ALLOW
    const win = platform === 'win32'
    const own = win ? driveForm(path) : path
    // A share left after driveForm is another machine's (or a `\\?\UNC\` path): not a path below the shell's folder.
    const forms = win && /^[\\/]{2}/.test(own) ? [] : pathForms(own, place.cwd, platform, fsys).map(segments)
    const folders = folderForms(place.memoryFolders, platform, fsys)
    if (forms.length === 0) {
      // A Project may sit on a share (\\nas\share, \\wsl.localhost\…): only a path whose names hold a memory folder's tail is refused.
      const relative = !/^(?:[\\/]|[A-Za-z]:)/.test(own)
      const names = segments(relative && place.cwd !== null ? `${place.cwd}\\${own}` : own)
      if (!folders.some((folder) => holdsTail(names, folder))) return ALLOW
      return { allow: false, reason: `${MEMORY_REFUSAL} The guard cannot place ${path}, so it is refused.` }
    }
    if (forms.some((form) => folders.some((folder) => within(form, folder)))) return REFUSE
    return win && forms.some((form) => folders.some((folder) => rewrittenBelow(form, folder))) ? REFUSE : ALLOW
  }
  if (SHELL_TOOLS.has(tool)) {
    const command = fieldOf(input, 'command')
    if (typeof command !== 'string') return ALLOW
    return commandPatterns(place, platform, fsys).some((pattern) => pattern.test(command)) ? REFUSE : ALLOW
  }
  return ALLOW
```

- Что делает: в Session с человеком пропускает всё. Иначе Write, Edit, MultiEdit и NotebookEdit получают отказ, если путь
  лежит в папке памяти — по записанной форме (`..` свёрнуты, относительный путь от папки shell-а) и по настоящей (link-и
  пройдены). На Windows device path (`\\?\C:\…`) и share этой машины (`\\localhost\C$\…`) читаются как путь диска, имя,
  которое Windows переписывает (`memory.`, `memory::$INDEX_ALLOCATION`, `MEMORY~1`), на месте `projects`, папки
  репозитория или `memory` — отказ. Путь, который guard не может разместить (share другой машины), получает отказ, только
  если в его именах есть хвост папки памяти (`.claude\projects\<x>\memory`); Project на share пишет как раньше. Bash и PowerShell — отказ, если текст команды
  называет папку памяти: абсолютно или через `~`, `$HOME`, `$USERPROFILE`, `$env:USERPROFILE`, `%USERPROFILE%`, с
  кавычками вокруг разделителя. Регистр не различается. Отказ — текст `MEMORY_REFUSAL`.
- Почему здесь: Ticket называет `product-guard.ts` образцом функции решения; путь читается её же `pathForms`, вынесенной из
  `fileDecision`, а переписанное имя — её `rewrittenWindowsName`, чтобы второй разбор пути не появился. Отказ на пути,
  который нельзя разместить, — замечание review раунда 1: guard Product Session закрывается так же.
- Без него: запись в память из Autopilot проходила бы, как раньше.
- Требование: [Готово, когда, п. 1–3](../issues/02-guard-памяти-в-session-autopilot.md#готово-когда)
- Риски и пробелы test-ов: путь, который shell собирает из переменной или после `cd`, в тексте не виден и проходит — это
  граница из п. 6 Ticket-а, test стоит именно на неё. Путь с `./`, `..` или glob-ом и имя, разорванное кавычками
  (`'.cla'"ude"`), тоже проходят; эти границы записаны в «Итог» Ticket-а для ADR Ticket-а 06.

## 3. Какие папки считаются папками памяти

Code: `src/main/agent/memory-guard.ts:117-125` · key lines: 121, 122, 123

```ts
  const given = (name: string): string | null => {
    const value = env[name]
    return value === undefined || value === '' ? null : path.resolve(value)
  }
  const homes = [given('HOME'), platform === 'win32' ? given('USERPROFILE') : null, homedir()]
  const bases = [given('CLAUDE_CODE_REMOTE_MEMORY_DIR'), given('CLAUDE_CONFIG_DIR'), ...homes.map((home) => (home === null ? null : path.join(home, '.claude')))]
  const folders = [given('CLAUDE_COWORK_MEMORY_PATH_OVERRIDE'), ...bases.map((base) => (base === null ? null : path.join(base, 'projects', '*', 'memory')))]
  return [...new Set(folders.filter((folder): folder is string => folder !== null))]
}
```

- Что делает: берёт сразу все места, где Claude Code может держать память, в env его процесса: папку override и
  `<база>/projects/*/memory` для каждой возможной базы. `*` — любое одно имя папки, то есть память любого репозитория.
- Почему здесь: Ticket говорит, что папки функция решения получает на входе, а путь считает правило Ticket-а 01, второго
  правила spec не допускает. Ticket 01 идёт в той же Wave параллельно, и его функции на `main` ещё нет. Набор всех мест
  содержит папку, которую выберет правило Ticket-а 01, при любом его порядке, поэтому порядок здесь не повторён.
- Без него: guard не знал бы, какие пути останавливать.
- Требование: [Что строить, абзац о папках памяти](../issues/02-guard-памяти-в-session-autopilot.md#что-строить)
- Риски и пробелы test-ов: setting `autoMemoryDirectory` здесь не читается — память в такой папке guard не видит.

## 4. Hook стоит только в Session, которая стартует без человека

Code: `src/main/vendors/claude/query.ts:317-319` · key lines: 318

```ts
function memoryGuardFor(request: QueryRequest, env: Readonly<Record<string, string | undefined>>): MemoryGuard {
  return { folders: claudeMemoryFolders(env), home: commandHome(env), attended: request.attended ?? (() => false) }
}
```

- Что делает: query с `request.unattended` получает memory guard: папки памяти из env его Claude Code, папку `~` для
  команд и reader человека. Без reader-а человека нет — отказ.
- Почему здесь: в `query.ts` собираются options каждого запуска Claude Code; Ticket этот файл в следе не называет, другого
  пути от запроса до `sessionOptions` нет.
- Без него: hook не стоял бы ни в одной Session.
- Требование: [Готово, когда, п. 5](../issues/02-guard-памяти-в-session-autopilot.md#готово-когда)
- Риски и пробелы test-ов: fake agent (e2e) memory guard не получает: его `preToolUse` строит только hooks Product Session.

## 5. Человек читается из живого состояния Session

Code: `src/main/vendors/claude/session.ts:682-683` · key lines: 683

```ts
      // Read at each tool call by the memory guard (worfy-memory ticket 02): becomeAttended turns it true in this process.
      attended: () => !opts.unattended,
```

- Что делает: отдаёт query reader того же getter-а `SessionStart.unattended`, который `becomeAttended` переводит в false
  в работающем процессе и который `liveCanUseTool` читает на каждом запросе разрешения.
- Почему здесь: Ticket называет `liveCanUseTool` этого файла образцом чтения флага на каждом вызове. Поле `attended`
  добавлено в `QueryRequest` (`src/main/agent/session/types.ts`), которого в следе нет.
- Без него: guard знал бы только значение при старте (Q12).
- Требование: [Что строить, п. 3](../issues/02-guard-памяти-в-session-autopilot.md#что-строить)
- Риски и пробелы test-ов: не записано

## 6. Hook спрашивает человека на каждом вызове

Code: `src/main/vendors/claude/options.ts:648-650` · key lines: 649

```ts
export function memoryGuard(memory: MemoryGuard, cwd: string, platform: NodeJS.Platform): ToolUseGuard {
  return (tool, input, at) => memoryToolDecision(tool, input, { memoryFolders: memory.folders, cwd: at ?? cwd, attended: memory.attended(), home: memory.home }, platform)
}
```

- Что делает: `attended()` вызывается внутри hook-а, на каждом tool call, а не при сборке options. Memory guard стоит
  первым, перед guard-ом Product Session (`eachGuard`): его отказ решает раньше вопроса человеку.
- Почему здесь: Ticket называет `options.ts` местом PreToolUse hooks Session.
- Без него: после Stop Autopilot «запомни» в той же Session получало бы отказ (история 21).
- Требование: [Готово, когда, п. 4](../issues/02-guard-памяти-в-session-autopilot.md#готово-когда)
- Риски и пробелы test-ов: мутант «прочитать `attended()` один раз при сборке» делает test Q12 в
  `test/unit/agent-query-factory.test.ts` красным.

## 7. Как проверено

- `node scripts/vitest-electron.mjs test/unit/memory-guard.test.ts` — exit 0: 19 test-ов, отказ четырём file tools и Bash,
  пропуск с человеком, чужая папка, граница с переменной и `cd`, папка override, пути Windows (device path, share,
  переписанные имена, share другой машины), написания домашней папки с кавычками и экранированным пробелом.
- `node scripts/vitest-electron.mjs test/unit/agent-query-factory.test.ts` — exit 0: hook Autopilot отказывает, после
  `attended() === true` тот же hook пропускает; мутант «прочитать флаг один раз при старте» делает этот test красным.
  Unattended Product Session: запись в память получает отказ памяти, запись вне папки Product Session — ответ её guard-а;
  мутант `return guards[0]` в `eachGuard` делает этот test красным.
- `node scripts/vitest-electron.mjs test/contract/orchestrator-relaunch.test.ts` — exit 0: `setUnattended(false)` во время
  turn-а переводит `attended()` того же query в true.

## Проверить себя

1. Почему guard не считает «есть ли человек» один раз, при старте query?
   - Ответ: остановленный Autopilot возвращает Session человеку в том же процессе; значение при старте осталось бы «без
     человека», и запись в память после возврата получала бы отказ.
   - Строки: `src/main/vendors/claude/session.ts:682-683`, `src/main/vendors/claude/options.ts:649`
2. Агент в Autopilot пишет `D=~/.claude/projects/x; echo n > "$D/memory/a.md"`. Что ответит guard и почему?
   - Ответ: пропустит: путь папки памяти целиком в тексте не стоит, shell собирает его из переменной — это граница
     Ticket-а.
   - Строки: `src/main/agent/memory-guard.ts:96-100`
3. Почему набор папок памяти не повторяет порядок правила runtime?
   - Ответ: guard берёт все места сразу; папка, которую выберет правило Ticket-а 01, в этом наборе при любом порядке.
   - Строки: `src/main/agent/memory-guard.ts:121-123`

## 8. Что нашёл review и что осталось

> VERIFIED: round 3 (narrow, one reviewer). All round-2 findings are fixed; one low remains and goes to worfy-memory 06 (guard hardening), it does not block the merge (high/med only).
>
> - `src/main/agent/memory-guard.ts:88-90`: [low, from the round-2 rework] on win32, for a share path the guard cannot place, `holdsTail` (`:161`) compares the names as typed: no `.`/`..` folding, no trailing dot/space/`:stream` strip, no 8.3 short names. `\\pc\C$\<home>\.claude\projects\r\x\..\memory\a.md`, `…\.claude\.\projects\…`, `…\r\MEMORY~1\x.md`, `…\r\memory.\x.md`, `…\projects.\r\memory\x.md` and the override folder's `override.` / `OVERRI~1` are allowed in an unattended Session. Fix in 06: `win32.normalize` before `holdsTail`, then compare each tail name the way `rewrittenBelow` does (`openedAs(name) === own || shortName(name)`).
>
> Round-2 findings, fixed — each mutated once, the named test turned red: share writes refused for every path (`:86-92`) → memory-guard.test.ts:154 and :157; `\??\` in driveForm (`:151`) → :144; rewrittenBelow limited to the projects/<x>/memory positions (`:183-196`) → :177. The host-name change in the test weakened no expectation.
>
> Holds: no false refusal (`\\nas\share\repo\a.ts`; relative `a.ts`, `src\memory\a.ts`, `memory.md` with a share cwd; `projects\r\session~1.jsonl`; a repo folder named memory; Read, Glob, Grep on the memory folder); still refused: `\??\` spellings, `\\pc\C$\…\memory` in mixed case and with `/`, `\\?\UNC\…`, `\\LOCALHOST.\C$`, `memory\..\memory`, `memory.`, `MEMORY~1`, `memory:x` and the override forms on a drive path. Known limit (also before this round, in the ticket «Итог» for 06): rewritten names above `projects` (`.claude.`, `CLAUDE~1`).
>
> Ran (temporary HOME, HARNESS_HOME): 52 unit+contract files — exit 0 (1478 passed, 5 skipped); `pnpm typecheck`, `pnpm lint`, story-check at d70eb3c79, evidence-check --changed — exit 0; 4 mutants, 4 red. Not verified: a real Windows disk.

Code: `src/main/agent/memory-guard.ts:88-90` · key lines: 88

```ts
      const relative = !/^(?:[\\/]|[A-Za-z]:)/.test(own)
      const names = segments(relative && place.cwd !== null ? `${place.cwd}\\${own}` : own)
      if (!folders.some((folder) => holdsTail(names, folder))) return ALLOW
```
