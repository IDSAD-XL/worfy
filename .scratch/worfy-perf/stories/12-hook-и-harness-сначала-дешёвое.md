# Code story — worfy-perf 12: Hook-и Harness, сначала дешёвое: кэш profile и корня репозитория, matcher-ы, status-line bridge, редкая чистка, TTL отметки qmd-refresh

Kind: pr · Epic: worfy-perf · Ticket: 12 · PR: - · Language: ru

## 1. Что было не так

Каждый вызов tool-а, который пишет, запускал node guard-а, а у Subagent-а ещё `git rev-parse` и `bin/profile`. Каждый
вызов любого tool-а запускал `calls.mjs`. Каждый конец turn-а запускал отдельный процесс `qmd-refresh`, каждый prompt —
три `epic-status`, каждое обновление status line переписывало файл limits. Замер 100 вызовов смешанного набора: 301
процесс и 8,1 s CPU.

- Требование: [Что происходит](../issues/12-hook-и-harness-сначала-дешёвое.md#что-происходит)

## 2. Ответ из кэша — только пока файлы те же

Code: `harness/hooks/hook-cache.mjs:272-283` · key lines: 273, 280, 281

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

## 3. Что никогда не сохраняется: ответ git

Code: `harness/hooks/hook-cache.mjs:244-256` · key lines: 245, 249, 251

```js
export function cachedTree(dir, ask, env = process.env, cwd) {
    const real = realOf(dir)
    const key = [real ?? dir]
    const kept = real ? lookup("tree", key, env, cwd) : undefined
    if (kept !== undefined) return kept
    const before = real && cacheOn(env) ? gitDeps(real) : null
    const answer = ask()
    if (answer && before && (answer.tree !== null || !before.found)) {
        const after = gitDeps(real)
        if (after && sameDeps(before.deps, after.deps)) store("tree", key, before.deps, answer.tree, env, cwd)
    }
    return answer ? answer.tree : null
}
```

- Что делает: сохраняет ответ git, только если git ответил, файлы до и после запуска одинаковы и это не отказ в папке, где
  `.git` есть (git отказал — правило `safe.directory` может появиться позже). Папка берётся с раскрытыми symlink-ами:
  ключ и git-файлы — от настоящей папки, поэтому cwd через link — это папка, куда он указывает, а link, перенаправленный
  в другое место, — другой ключ (находка med review раунда 2). Так же устроены `cachedProfile` и `cachedProfileAsync`.
- Почему здесь: Ticket требует, чтобы guard с кэшем решал так же, как без него: ни одного «разрешить» вместо отказа.
- Без него: ответ, посчитанный по файлу, который сменился во время запуска, остался бы привязан к старому файлу; cwd через
  link в папку без `.git` на логическом пути держал бы ответ старой цели link-а. Мутанты `r2-no-realpath` и
  `r2-keep-any-status` делают `guard-cache.test.sh` красным.
- Требование: [Что строить, п. 1](../issues/12-hook-и-harness-сначала-дешёвое.md#что-строить)
- Риски и пробелы test-ов: отказ git test изображает stand-in-ом с exit 128 на `EVAL_GIT`; на Windows эти случаи, link-и и
  счёт git пропущены — node там не запускает shell-скрипт.

## 4. bin/profile говорит, что git не ответил

Code: `harness/bin/profile:150-162` · key lines: 154, 156, 157

```js
// git did not answer although a .git is above the folder (a folder of another owner without safe.directory, a broken
// git config, no git on PATH): the folder is resolved by its own path, as always, and this line on stderr says so.
// The hook cache (hooks/hook-cache.mjs, GIT_UNANSWERED) keeps no answer that carries it: with git healthy the same
// folder may belong to another project.
if (!common) {
    for (let dir = abs; ; dir = path.dirname(dir)) {
        if (fs.existsSync(path.join(dir, ".git"))) {
            process.stderr.write(`profile: git did not answer for ${abs} although ${dir} has a .git; resolved by the folder's own path\n`)
            break
        }
        if (path.dirname(dir) === dir) break
    }
}
```

- Что делает: когда git не ответил, а выше настоящей папки есть `.git`, `bin/profile` по-прежнему ищет проект по пути самой
  папки и с тем же exit code, но пишет об этом строку в stderr. Только эта строка и новая; ответ остаётся прежним.
- Почему здесь: находка high review раундов 1 и 2 — причина в источнике. Пока git отказывает, worktree вне папки реестра
  выглядит как «нет проекта» (exit 3), а worktree в общей папке workspace — как workspace (exit 0 с Profile без
  verification paths). Новый exit code вместо строки изменил бы и решения без кэша: guard отказывает при любом коде,
  кроме 0 и 3, и в папке Windows без `safe.directory` отказывал бы во всём; gate и skill-ы читают exit 3 как «не
  проект». Поэтому сигнал — в stderr, а решение о сохранении — в кэше (шаг 5).
- Без него: кэш не отличил бы ответ при отказе git от обычного и сохранял бы его. Мутант `r2-profile-no-git-line` делает
  `guard-cache.test.sh` красным.
- Требование: [Что строить, п. 1](../issues/12-hook-и-harness-сначала-дешёвое.md#что-строить)
- Риски и пробелы test-ов: `bin/profile -C <папка> --field …` в такой папке теперь печатает эту строку и человеку.

## 5. Ответ, данный при отказе git, не сохраняется — с любым exit code

Code: `harness/hooks/hook-cache.mjs:222-230` · key lines: 228, 229

```js
// An answer is kept only when git answered inside bin/profile — its stderr was read and holds no GIT_UNANSWERED line —
// and it is exit 3 (no project) or exit 0 with JSON. Any other answer, or one given while git refused a folder with a
// `.git` (another owner without safe.directory, a broken git config, no git on PATH), is asked again on the next call:
// kept, it would decide later calls with git healthy, where a worktree outside the registry's folder looked like no
// project or like the workspace it lies in.
function keepable(answer) {
    if (typeof answer.stderr !== "string" || answer.stderr.includes(GIT_UNANSWERED)) return false
    if (answer.status === 3) return true
    if (answer.status !== 0) return false
```

- Что делает: ответ `bin/profile` сохраняется, только если его stderr прочитан и в нём нет строки шага 4. Это закрывает
  весь класс: exit 3 и exit 0 одинаково. Правило раунда 1 («exit 3 рядом с `.git` не сохранять») убрано: в
  незарегистрированном репозитории, где git ответил, exit 3 снова сохраняется. `stage-lines.mjs` теперь читает stderr
  своих процессов и передаёт его кэшу; ответ без прочитанного stderr не сохраняется.
- Почему здесь: и guard, и `stage-lines.mjs` (асинхронный путь) пишут одну и ту же запись, её и проверяет `keepable`.
- Без него: один вызов при отказе git — и guard потом разрешал правку verification path в таком worktree, пока не
  сменятся файлы реестра или git. Test-ы: «a worktree outside the registry's folder…», «…in a workspace's folder…»,
  «the guard after a stage-lines prompt while git refused…», «a force push from a cwd linked into a worktree…» — все
  красные на 08e373833. Мутанты `r2-keepable-ignores-stderr`, `r2-async-drops-stderr` и `r2-stage-lines-no-stderr`
  красные.
- Требование: [Что строить, п. 1](../issues/12-hook-и-harness-сначала-дешёвое.md#что-строить)
- Риски и пробелы test-ов: кэш доверяет строке `bin/profile` из того же плагина; ключ включает хэш самого скрипта, так что
  другой `bin/profile` — другая запись.

## 6. Read, Grep и Glob не запускают calls.mjs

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

## 7. qmd-refresh — не чаще раза в 300 s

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

## 8. Файл limits — только при изменении и не чаще раза в 5 s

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

## 9. Как проверено

- `bash harness/hooks/tests/guard-cache.test.sh` — exit 0, 47 проверок; на базе красный (5 провалов).
  Test-ы раунда 2 (worktree в папке workspace, prompt stage-lines при отказе git, force push из cwd через link)
  красные на 08e373833: 4 провала.
- `bash harness/hooks/tests/calls.test.sh`, `session-hooks.test.sh`, `rules-hooks.test.sh` — exit 0; первые два красные
  на базе.
- `bash harness/hooks/tests/hook-cost.test.sh` — exit 0: 107 процессов и 3,1–4,7 s CPU на 100 вызовов против 301 и 8,1 s
  (замер раунда 2: 107 процессов, 3,08 s).
- `node scripts/vitest-electron.mjs test/contract/statusline-bridge.test.ts test/contract/harness-qmd.test.ts
  test/contract/harness-codex-hooks.test.ts` и ещё 23 файла, которые читают hook-и, — exit 0.
- Мутанты, все красные. Self-check: `m1-lookup-no-signature-check`, `m2-keep-failed-answers`, `m3-keep-null-tree-under-git`,
  `m4-cache-under-GIT_DIR`, `m5-config-vars-not-in-key`, `m6-sameDeps-always`, `m7-sweep-every-call` (calls.mjs),
  `m8-qmd-ttl-ignored` (stop.mjs), `b1-same-content-rewritten`, `b2-no-5s-limit` (bridge). Раунд 1: `r1-keep-exit3-beside-git`,
  `r1-sweep-noop`, `r1-sweep-every-write`, `r1-no-cr-trim` (stage-lines). Раунд 2: `r2-keepable-ignores-stderr`,
  `r2-profile-no-git-line`, `r2-no-realpath`, `r2-async-drops-stderr`, `r2-stage-lines-no-stderr`, `r2-keep-any-status`.

## 10. Что сознательно не меняли

- Постоянный процесс hook-ов: после правок 3,1–4,7 s CPU на 100 вызовов, выше порога 2 s; остаток — запуск node guard-а и
  `calls.mjs`. Решение за владельцем (Q5), это записано в «Итог» Ticket-а.

## Проверить себя

1. Почему отказ git в папке с `.git` не сохраняется, а «здесь нет репозитория» в папке без `.git` сохраняется?
   - Ответ: отказ может смениться разрешением без смены файлов репозитория (правило `safe.directory`); а папка без `.git`
     станет репозиторием только с новым `.git`, который входит в зависимости.
   - Строки: `harness/hooks/hook-cache.mjs:251`
2. Bridge пропустил запись, потому что прошло 3 s. Что напечатает `--worfy-limits-only` и почему это важно?
   - Ответ: `written`: папка считается обработанной; без этого `.sh` решил бы, что node не сработал, и записал бы файл через
     jq.
   - Строки: `scripts/statusline-bridge.mjs:114-116`
3. Два Stop пришли с разницей в секунду при старой отметке. Сколько процессов `qmd-refresh` запустится?
   - Ответ: один: первый Stop пишет отметку до запуска, второй видит её свежей и выходит.
   - Строки: `harness/hooks/stop.mjs:358-362`

## 11. Что нашёл review и что осталось

> VERIFIED
>
> CI fix after run 46722061363 (Windows "harness-scripts 2/2" red at e7c17e1a3), checked by the orchestrator at 7e7085ce6. Only two test files change; no Harness code changes.
>
> - `harness/bin/tests/epic-status.test.sh:259-264` (the `--with-lines` case this PR added): the lines are joined by node instead of `jq -r '... | join("\n")'`. A native jq.exe writes each `\n` as `\r\n` and Git Bash strips only the last one, so the multi-line comparison failed on Windows while the one-line jq checks passed. The comparison with the bare run stays exact, and a failure now prints both sides with `od -c`.
> - `harness/hooks/tests/guard-cache.test.sh:190-196`: "a failed bin/profile is not kept" now requires each call to ask bin/profile at least once, not exactly once. With no profile the guard also asks for its own cwd (`guard.mjs:2039-2040`), and on Windows that is another spelling of the same folder (`D:/…` vs `D:\…`), so one call asks twice (34 → 38). The safety property is unchanged: a kept failure makes the second call ask zero times — the mutant keeping any status is red (30 → 31 → 31).
>
> Rounds 1–3 and the eval (97/105, no hook-related failure) stand.
>
> Ran (implementer, macOS, exit codes): epic-status 0 (81), guard-cache 0 (47), guard-areas 0, guard-merge 0, guard-pipe 0, guard-verification 0, guard-silent 0, session-hooks 0, rules-hooks 0, calls 0, hook-cost 0; pnpm typecheck 0; pnpm lint 0; story-check 0; evidence-check 0; gate fast green. Windows is confirmed only by the next CI run.

Code: `harness/bin/tests/epic-status.test.sh:259-264` · key lines: 259

```sh
# The lines joined by node, not jq: a native jq.exe on Windows writes each \n of its output as \r\n, and Git Bash
# strips only the last one.
lines="$(printf '%s' "$out" | node -e 'let s = ""; process.stdin.on("data", (d) => (s += d)).on("end", () => process.stdout.write(JSON.parse(s).lines.join("\n")))')"
[ "$rc" = 0 ] && [ "$lines" = "$bare" ] \
    && ok "--with-lines: \"lines\" are the lines of the bare run, without its branch line" \
    || bad "--with-lines: lines (exit $rc): $(printf '%s' "$lines" | od -c | head -3); bare: $(printf '%s' "$bare" | od -c | head -3)"
```

Code: `harness/hooks/tests/guard-cache.test.sh:190-196` · key lines: 190

```sh
# Each call asks at least once; one call may ask twice: with no profile the guard also asks for its cwd (guard.mjs,
# `own`), and on Windows that is another spelling of the same folder (git prints D:/…, the cwd is D:\… or /d/…).
p0="$(profiles)"; decide "$(edit "$SRC" "$W")" GC_PROFILE_FAIL=1 >/dev/null
p1="$(profiles)"; decide "$(edit "$SRC" "$W")" GC_PROFILE_FAIL=1 >/dev/null
p2="$(profiles)"
[ "$p1" -gt "$p0" ] && [ "$p2" -gt "$p1" ] && ok "a failed bin/profile is not kept: asked again on the next call" \
    || bad "a failed bin/profile: runs $p0 -> $p1 -> $p2 in two calls"
```
