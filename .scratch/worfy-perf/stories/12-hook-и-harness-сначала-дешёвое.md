# Code story — worfy-perf 12: Hook-и Harness, сначала дешёвое: кэш profile и корня репозитория, matcher-ы, status-line bridge, редкая чистка, TTL отметки qmd-refresh

Kind: pr · Epic: worfy-perf · Ticket: 12 · PR: - · Language: ru

## 1. Что было не так

Каждый вызов tool-а, который пишет, запускал node guard-а, а у Subagent-а ещё `git rev-parse` и `bin/profile`. Каждый
вызов любого tool-а запускал `calls.mjs`. Каждый конец turn-а запускал отдельный процесс `qmd-refresh`, каждый prompt —
три `epic-status`, каждое обновление status line переписывало файл limits. Замер 100 вызовов смешанного набора: 301
процесс и 8,1 s CPU.

- Требование: [Что происходит](../issues/12-hook-и-harness-сначала-дешёвое.md#что-происходит)

## 2. Ответ из кэша — только пока файлы те же

Code: `harness/hooks/hook-cache.mjs:244-255` · key lines: 245, 252, 253

```js
export function lookup(kind, key, env = process.env, cwd) {
    if (!cacheOn(env)) return undefined
    let entry
    try {
        entry = JSON.parse(fs.readFileSync(entryFile(kind, key, env, cwd), "utf8"))
    } catch {
        return undefined
    }
    if (!entry || JSON.stringify(entry.key) !== JSON.stringify(key) || !Array.isArray(entry.deps) || !("value" in entry)) return undefined
    for (const dep of entry.deps) if (!Array.isArray(dep) || signature(dep[0]) !== dep[1]) return undefined
    return entry.value
}
```

- Что делает: отдаёт сохранённый ответ `bin/profile` или `git rev-parse`, только если каждый файл, от которого он
  зависит (`.git` папок вверх до репозитория, `HEAD`, config, файлы реестра и Profile-ей), даёт тот же хэш содержимого.
  Сломанная запись, чужой ключ или любой изменённый файл — промах, и guard спрашивает процесс заново.
- Почему здесь: Ticket просит кэш profile и корня репозитория для guard-а и `stage-lines.mjs`; общий модуль нужен обоим.
  Хэш содержимого вместо mtime — правка в тот же тик часов с тем же размером всё равно промах.
- Без него: guard мог бы разрешить вызов по ответу для другой ветки или старого Profile-а — test «another branch» и
  «detached HEAD» в `guard-cache.test.sh` краснеют на мутанте без цикла по deps.
- Требование: [Что строить, п. 1](../issues/12-hook-и-harness-сначала-дешёвое.md#что-строить)
- Риски и пробелы test-ов: содержимое `~/.gitconfig` и файлов из `GIT_CONFIG_GLOBAL` не входит в зависимости; единственная
  их настройка, что меняет ответ на практике, — `safe.directory`, а отказ git не сохраняется (шаг 3).

## 3. Что никогда не сохраняется

Code: `harness/hooks/hook-cache.mjs:217-228` · key lines: 221, 223, 225

```js
export function cachedTree(dir, ask, env = process.env, cwd) {
    const key = [dir]
    const kept = lookup("tree", key, env, cwd)
    if (kept !== undefined) return kept
    const before = cacheOn(env) ? gitDeps(dir) : null
    const answer = ask()
    if (answer && before && (answer.tree !== null || !before.found)) {
        const after = gitDeps(dir)
        if (after && sameDeps(before.deps, after.deps)) store("tree", key, before.deps, answer.tree, env, cwd)
    }
    return answer ? answer.tree : null
}
```

- Что делает: сохраняет ответ git, только если git ответил, файлы до и после запуска одинаковы и это не отказ в папке, где
  `.git` есть (git отказал — правило `safe.directory` может появиться позже). Так же `cachedProfile` не сохраняет упавший
  или медленный `bin/profile`.
- Почему здесь: Ticket требует, чтобы guard с кэшем решал так же, как без него: ни одного «разрешить» вместо отказа.
- Без него: ответ, посчитанный по файлу, который сменился во время запуска, остался бы привязан к старому файлу; вернись
  файл назад — guard взял бы чужой ответ. Мутанты «сохранять при любых deps», «сохранять отказ git», «сохранять упавший
  profile» и «кэш при `GIT_CEILING_DIRECTORIES`» делают `guard-cache.test.sh` красным.
- Требование: [Что строить, п. 1](../issues/12-hook-и-harness-сначала-дешёвое.md#что-строить)
- Риски и пробелы test-ов: отказ git test изображает stand-in-ом с exit 128 на `EVAL_GIT`; на Windows этот случай и счёт
  git пропущены — node там не запускает shell-скрипт.

## 4. «Нет проекта» рядом с `.git` не сохраняется

Code: `harness/hooks/hook-cache.mjs:198-203` · key lines: 202

```js
// Exit 3 (no project) is kept only where no `.git` is found above `at`: beside one, bin/profile may have answered from
// the folder's own path because git refused it (harness/bin/profile falls back to it), and a worktree outside the
// registry's folder then looks like no project, where the guard allows what it refuses with git healthy.
function keepable(answer, at) {
    if (answer.status === 3) return gitDeps(at)?.found === false
    if (answer.status !== 0) return false
```

- Что делает: exit 3 `bin/profile` (папка вне зарегистрированного проекта) сохраняется, только если выше папки нет
  `.git`. Рядом с `.git` этот ответ спрашивается заново на каждом вызове, как до кэша.
- Почему здесь: находка high review раунда 1. Когда git отказывает, `bin/profile` берёт путь самой папки, и worktree вне
  папки реестра выглядит как «нет проекта». Сохранённый ответ потом разрешал правку verification path, которую без кэша
  guard запрещает. Выбрано это, а не новый exit code `bin/profile`: одна проверка в кэше и не меняется контракт exit 3,
  на который опираются gate и skill-ы.
- Без него: после одного вызова при сломанном git (Windows без `safe.directory`, сломанный `~/.gitconfig`, git не в
  PATH hook-а) guard разрешал бы правки verification path в таком worktree, пока не сменятся файлы реестра или git.
- Требование: [Что строить, п. 1](../issues/12-hook-и-harness-сначала-дешёвое.md#что-строить)
- Риски и пробелы test-ов: в незарегистрированном репозитории `bin/profile` идёт на каждом вызове, как до кэша. Test
  изображает отказ git stand-in-ом на `EVAL_GIT`, на Windows он пропущен.

## 5. Read, Grep и Glob не запускают calls.mjs

Code: `harness/hooks/hooks.json:188-199` · key lines: 190

```json
    "PostToolUse": [
      {
        "matcher": "^(?:.{0,3}|.{5,}|[^GR]...|R[^e]..|Re[^a].|Rea[^d]|G[^lr]..|Gr[^e].|Gre[^p]|Gl[^o].|Glo[^b])$",
        "hooks": [
          {
            "type": "command",
            "command": "node \"${CLAUDE_PLUGIN_ROOT}/hooks/calls.mjs\"",
            "timeout": 5
          }
        ]
      }
    ],
```

- Что делает: matcher принимает любое имя tool-а, кроме ровно `Read`, `Grep` и `Glob`: имена не из четырёх букв, и
  четырёхбуквенные, у которых хоть одна буква не совпала. Тот же matcher стоит на `PostToolUseFailure`.
- Почему здесь: Ticket называет `hooks.json` местом matcher-ов. Без lookahead — Codex читает matcher crate-ом regex Rust,
  где lookahead нет.
- Без него: половина вызовов агента запускала node только ради записи в log вызовов.
- Требование: [Что строить, п. 2](../issues/12-hook-и-harness-сначала-дешёвое.md#что-строить)
- Риски и пробелы test-ов: цена, которую принял владелец (Q5): log вызовов не видит повторов Read, Grep и Glob; feature page
  это называет.

## 6. qmd-refresh — не чаще раза в 300 s

Code: `harness/hooks/stop.mjs:354-366` · key lines: 354, 358, 362

```js
    if (field(payload, "hook_event_name") !== "Stop") return
    if (process.env.CLAUDE_GATE_STATE && !process.env.CLAUDE_QMD_REFRESH_BIN) return
    const marker = path.join(gateStateDir(), "qmd-refresh-started")
    try {
        if (Date.now() - fs.statSync(marker).mtimeMs < QMD_REFRESH_TTL_MS) return
    } catch {}
    try {
        fs.mkdirSync(path.dirname(marker), { recursive: true })
        fs.writeFileSync(marker, "")
    } catch {}
    const here = path.dirname(fs.realpathSync(fileURLToPath(import.meta.url)))
    const bin = process.env.CLAUDE_QMD_REFRESH_BIN || path.join(path.dirname(here), "bin", "qmd-refresh")
    spawnSync(process.execPath, [bin, "--quiet"], { stdio: "ignore", timeout: QMD_REFRESH_MS, windowsHide: true })
```

- Что делает: на Stop `stop.mjs` сам решает, запускать ли `qmd-refresh`: только когда отметка `qmd-refresh-started` в
  папке state gate старше 300 s. Отметка пишется до запуска, так что два близких Stop не запустят два процесса.
- Почему здесь: Ticket допускает проверку в `stop.mjs`; отдельная группа Stop в `hooks.json` убрана, иначе процесс node
  стартовал бы всё равно.
- Без него: процесс `qmd-refresh` на конец каждого turn-а; мутант без проверки отметки делает `session-hooks.test.sh`
  красным.
- Требование: [Что строить, п. 5](../issues/12-hook-и-harness-сначала-дешёвое.md#что-строить)
- Риски и пробелы test-ов: в test-ах с `CLAUDE_GATE_STATE` и без `CLAUDE_QMD_REFRESH_BIN` refresh не запускается вовсе,
  чтобы test с настоящим HOME не трогал настоящий индекс.

## 7. Файл limits — только при изменении и не чаще раза в 5 s

Code: `scripts/statusline-bridge.mjs:112-118` · key lines: 114

```js
    try {
      const current = statSync(target)
      if (current.isFile() && (readFileSync(target, 'utf8') === `${limits}\n` || now - current.mtimeMs < WRITE_EVERY_MS)) {
        written += 1
        continue
      }
    } catch {
```

- Что делает: папку, где файл уже держит тот же текст или записан меньше 5 s назад, bridge пропускает, но считает
  обработанной — `--worfy-limits-only` печатает `written`, и `.sh` не уходит в запасной путь через jq.
- Почему здесь: Ticket называет `statusline-bridge.mjs`; каждая запись будила watcher файла в worfy.
- Без него: до трёх записей в секунду во время стриминга. Мутанты без каждой из двух проверок делают
  `statusline-bridge.test.ts` красным.
- Требование: [Что строить, п. 4](../issues/12-hook-и-harness-сначала-дешёвое.md#что-строить)
- Риски и пробелы test-ов: изменение в пределах 5 s ждёт следующего обновления status line, оно может прийти только со
  следующим turn-ом (комментарий `shortcut:` в коде).

## 8. Как проверено

- `bash harness/hooks/tests/guard-cache.test.sh` — exit 0, 38 проверок; на базе красный (5 провалов).
- `bash harness/hooks/tests/calls.test.sh`, `session-hooks.test.sh`, `rules-hooks.test.sh` — exit 0; первые два красные
  на базе.
- `bash harness/hooks/tests/hook-cost.test.sh` — exit 0: 107 процессов и 3,3–4,7 s CPU на 100 вызовов против 301 и 8,1 s.
- `node scripts/vitest-electron.mjs test/contract/statusline-bridge.test.ts test/contract/harness-qmd.test.ts
  test/contract/harness-codex-hooks.test.ts` и ещё 23 файла, которые читают hook-и, — exit 0.
- 14 мутантов self-check и review раунда 1 — все красные.

## 9. Что сознательно не меняли

- Постоянный процесс hook-ов: после правок 3,3–4,7 s CPU на 100 вызовов, выше порога 2 s; остаток — запуск node guard-а и
  `calls.mjs`. Решение за владельцем (Q5), это записано в «Итог» Ticket-а.

## Проверить себя

1. Почему отказ git в папке с `.git` не сохраняется, а «здесь нет репозитория» в папке без `.git` сохраняется?
   - Ответ: отказ может смениться разрешением без смены файлов репозитория (правило `safe.directory`); а папка без `.git`
     станет репозиторием только с новым `.git`, который входит в зависимости.
   - Строки: `harness/hooks/hook-cache.mjs:223`
2. Bridge пропустил запись, потому что прошло 3 s. Что напечатает `--worfy-limits-only` и почему это важно?
   - Ответ: `written`: папка считается обработанной; без этого `.sh` решил бы, что node не сработал, и записал бы файл через
     jq.
   - Строки: `scripts/statusline-bridge.mjs:114-116`
3. Два Stop пришли с разницей в секунду при старой отметке. Сколько процессов `qmd-refresh` запустится?
   - Ответ: один: первый Stop пишет отметку до запуска, второй видит её свежей и выходит.
   - Строки: `harness/hooks/stop.mjs:358-362`
