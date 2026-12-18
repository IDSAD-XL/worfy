# Code story — worfy-adaptive-rules 12: `bin/verify --json` — один структурированный ответ о проверке текущего дерева

Kind: pr · Epic: worfy-adaptive-rules · Ticket: 12 · PR: - · Language: ru

## 1. Что было не так

Файл вердикта gate не говорил, о каком содержимом дерева он и каким прогоном написан. Прогон, убитый SIGKILL, оставлял
прежний зелёный файл, а незакоммиченная правка после зелёного прогона его не трогала: модель видела зелёный файл и
сама решала, относится ли он к дереву сейчас.

- Требование: [Что происходит](../issues/12-bin-verify-json.md#что-происходит)

## 2. Метка начала прогона

Code: `harness/hooks/gate.mjs:405-418` · key lines: 410, 412, 413, 416

```js
// Writes the start marker <state>/started-<tag>.json, {run, at}, as the run starts (see the header),
// whole or not at all, as the verdict file. A marker that cannot be written takes the one of the run
// before with it: an older run's id must not stand for this run.
function writeStarted() {
    const file = path.join(STATE, startedFileName(tag))
    const tmp = path.join(STATE, `.started-${tag}.${RUN}`)
    try {
        fs.writeFileSync(tmp, `${JSON.stringify({ run: RUN, at: utcNow() })}\n`, { flag: "wx" })
        patiently(() => fs.renameSync(tmp, file))
    } catch {
        remove(tmp)
        remove(file)
    }
}
```

- Что делает: пишет `started-<tag>.json` с id прогона и временем целиком, через временный файл и rename, как файл
  вердикта. Не записалась — удаляет метку прошлого прогона.
- Почему здесь: Ticket называет метку начала в «Где в коде» для `gate.mjs`; запись целиком — так же, как
  `writeVerdict` рядом.
- Без него: прогон, который начался и не дописал вердикт, не отличить от законченного: старый зелёный файл выглядит
  как ответ нового прогона.
- Требование: [Что делаем, п. 1](../issues/12-bin-verify-json.md#что-делаем)
- Риски и пробелы test-ов: ветка «метка не записалась» (полный диск) не проверена test-ом.

## 3. Где в прогоне пишутся метка и отпечаток

Code: `harness/hooks/gate.mjs:998-1001` · key lines: 1000, 1001

```js
    // The start marker, then what the worktree holds as the run starts: bin/verify tells by them a
    // run that began and wrote no verdict, and a verdict about other content than the worktree's now.
    writeStarted()
    tree = treeFingerprint(repo)
```

- Что делает: после установки обработчиков сигналов и до вызова resolver-а пишет метку и считает `tree`, который
  `writeVerdict` кладёт в файл вместе с `run`.
- Почему здесь: Ticket просит отпечаток «на момент старта»; до этого места gate ещё не знает тег worktree. Прогон,
  остановленный SIGINT дальше, удаляет вердикт обработчиком выхода, но метка остаётся.
- Без него: `tree` описывал бы дерево в конце прогона, а не то, что проверяли.
- Требование: [Что делаем, п. 1](../issues/12-bin-verify-json.md#что-делаем)
- Риски и пробелы test-ов: сигнал за 2 с ожидания stdin и до этой строки следа не оставляет; `verify` тогда читает
  прежний вердикт, но только пока совпадает `tree`.

## 4. Отпечаток дерева, общий для gate и verify

Code: `harness/hooks/gate-paths.mjs:105-139` · key lines: 109, 112, 114, 115, 125, 127, 134

```js
export function treeFingerprint(worktree) {
    const out = (args, encoding) => {
        const run = spawnSync(git, ["-C", worktree, ...args], { encoding, stdio: ["ignore", "pipe", "ignore"], maxBuffer: TREE_OUTPUT_MAX, windowsHide: true })
        if (run.error?.code === "ENOBUFS") return null
        if (run.signal) throw endedBySignal(`git ${args.join(" ")}`, run.signal)
        return run.status === 0 ? run.stdout : null
    }
    const head = out(["rev-parse", "--verify", "--quiet", "HEAD"], "utf8")?.trim()
    if (!head) return null
    const diff = out(["diff", "--binary", "--no-ext-diff", "--no-textconv", "--no-color", "HEAD", "--"], "buffer")
    const others = out(["ls-files", "--others", "--exclude-standard", "-z"], "utf8")
    if (diff === null || others === null) return null
    const hash = crypto.createHash("sha1")
    hash.update(`${head}\n`)
    hash.update(diff)
    for (const file of others.split("\0")) {
        if (!file) continue
        const where = path.join(worktree, file)
        let content
        try {
            if (fs.lstatSync(where).isSymbolicLink()) {
                // A link is its target, as git records it: never followed, so a broken one is fine.
                content = fs.readlinkSync(where, { encoding: "buffer" })
                hash.update(`\0${file}\0link\0${content.length}\0`)
            } else {
                content = fs.readFileSync(where)
                hash.update(`\0${file}\0file\0${content.length}\0`)
            }
        } catch {
            return null
        }
        hash.update(content)
    }
    return hash.digest("hex")
}
```

- Что делает: SHA-1 от HEAD, всех незакоммиченных правок (с бинарными целиком) и неотслеживаемых не игнорируемых
  файлов с содержимым. Неотслеживаемая символическая ссылка входит своей целью, как её записывает git, и никогда не
  разыменовывается. Нет коммита, git не ответил или неотслеживаемая запись не ссылка и не читается как файл (вложенный
  git-репозиторий, который git показывает как `lib/`, файл без права чтения) — `null`; git, убитый сигналом, —
  исключение, как у `gitLine`.
- Почему здесь: файла нет в «Где в коде»; в `gate-paths.mjs` уже лежит то, что gate и другие скрипты обязаны считать
  одинаково (тег worktree, папка состояния). Способ — как у кэша (`fingerprint` в `gate.mjs`), это записано в
  Ticket-е; `--binary` и отказ от внешнего diff — решение этого PR-а: иначе правка бинарного файла давала бы тот же
  отпечаток.
- Без него: `verify` не мог бы сказать, что после зелёного прогона дерево поменялось. Без `return null` в `catch`
  такая запись входила бы в отпечаток одним именем, и правка внутри вложенного репозитория оставляла бы ответ
  `green`, `current` (находка review, раунд 1). Без ветки `lstat` битая ссылка давала бы `null`, и worktree с ней
  никогда не получал бы текущего вердикта: Session, которая полагается на `verify`, гоняла бы gate по кругу.
- Требование: [Что делаем, п. 1 и 2](../issues/12-bin-verify-json.md#что-делаем)
- Риски и пробелы test-ов: дерево с выводом diff больше 1 GiB даёт `null`, и вердикт никогда не `current`; test-а на
  это нет. Ссылка, цель которой лежит вне worktree, входит только строкой цели: правку самого файла цели отпечаток
  не видит, как не видит её и git. На Windows test ссылок пропущен.

## 5. Решение `bin/verify`

Code: `harness/bin/verify:93-114` · key lines: 94, 100, 105, 106, 107, 112

```js
    if (!verdict) {
        if (started) return result("interrupted", `the gate run ${startedRun} began at ${startedAt} and wrote no verdict: it is still running, or it was stopped`)
        return result("missing", `no verdict file of the gate for ${root}`)
    }
    const was = `the last verdict (${verdict.outcome}, ${verdict.profile}, at ${verdict.at})`
    // ISO times without fractions compare as strings; the same second counts as newer, since the
    // marker is written before the verdict of its own run.
    if (started && startedRun !== verdict.run && startedAt >= String(verdict.at ?? "")) {
        return result("interrupted", `the gate run ${startedRun} began at ${startedAt}, after ${was}, and wrote no verdict: it is still running, or it was stopped`, verdict)
    }
    if (profile && verdict.profile !== profile) return result("stale", `${was} is of another profile than ${profile}`, verdict)
    if (verdict.worktree !== root) return result("stale", `${was} names the worktree ${verdict.worktree}, not ${root}`, verdict)
    if (typeof verdict.tree !== "string") return result("stale", `${was} carries no fingerprint of the worktree: it cannot be matched with the worktree now`, verdict)
    let now = null
    try {
        now = treeFingerprint(root)
    } catch {}
    if (verdict.tree !== now) return result("stale", `the worktree changed since ${was}: HEAD, an uncommitted change or an untracked file differs`, verdict)
    if (!OUTCOMES.has(verdict.outcome)) return result("unverified", `${was} has an outcome this script does not know`, verdict)
    const current = startedRun !== null && startedRun === verdict.run
    const reason = current ? verdict.reason ?? null : `${was} has no start marker of its own run`
    return result(verdict.outcome, reason, verdict, current)
```

- Что делает: сначала `interrupted` (метка без вердикта или метка другого прогона не старше вердикта), затем `stale`
  (другой профиль, другой worktree, нет `tree`, `tree` не равен отпечатку сейчас), и только потом исход вердикта.
  `current` — только при совпадении `run` метки. Exit 0 дают только `green` и `current`.
- Почему здесь: Ticket называет `harness/bin/verify` новым файлом и задаёт исходы, `current` и коды выхода. Что та же
  секунда считается «новее» — решение этого PR-а: метка своего прогона пишется раньше его вердикта.
- Без него: зелёный файл после прерванного прогона или после правки снова читался бы как зелёный.
- Требование: [Что делаем, п. 2 и 3](../issues/12-bin-verify-json.md#что-делаем)
- Риски и пробелы test-ов: два прогона gate в одном worktree одновременно дают `interrupted` или `green, not current`
  (exit 3) — без ложного `current`, но этот сценарий test не проходит.

## 6. Test: убитый прогон не делает старый зелёный текущим

Code: `harness/bin/tests/verify.test.sh:160-170` · key lines: 163, 165, 166, 168

```bash
if [ "$WIN" -eq 1 ]; then echo "skip the killed runs: Windows has no SIGKILL or SIGINT for a .cmd file"; else
    green_run="$(jqr .run "$VR")"
    mode wait0
    killed KILL
    v "$R"
    answer "a run killed by SIGKILL after its start marker -> interrupted, exit 3, the green verdict file still in place" 3 \
        '.outcome == "interrupted" and .current == false and .run == $old and (.reason | contains($new))' \
        --arg old "$green_run" --arg new "$(jqr .run "$SR")"
    if [ "$rc" -eq 137 ] && [ "$(jqr .outcome "$VR" 2>/dev/null)" = green ] && [ "$(jqr .run "$VR")" = "$green_run" ] && [ "$(jqr .run "$SR")" != "$green_run" ]; then
        ok "SIGKILL: the gate ended with 137, the old green file is in place, the start marker names the new run"
    else bad "SIGKILL: rc=$rc, verdict: $(head -c 200 "$VR" 2>/dev/null), marker: $(cat "$SR" 2>/dev/null)"; fi
```

- Что делает: после зелёного прогона запускает прогон профиля `full` (кэш `fast` ему не отвечает), ждёт его script и
  убивает группу SIGKILL. Старый зелёный файл на месте, метка новая — `verify` обязан сказать `interrupted`.
- Почему здесь: Ticket называет новый `verify.test.sh`. Ниже тот же случай с SIGINT: там gate сам удаляет вердикт, а
  метка остаётся.
- Без него: mutant «`verify` не читает метку» не ловился бы на главном сценарии Ticket-а.
- Требование: [Готово, когда, п. 3](../issues/12-bin-verify-json.md#готово-когда)
- Риски и пробелы test-ов: на Windows случай пропущен (у `.cmd` нет SIGKILL); там его держат проверки с подделанной
  меткой той же секунды.

## 7. Что сознательно не меняли

- Строки `[gate] …`, коды выхода, маркеры `red-`/`unverified-`/`nokey-`, кэш и `version: 1` файла вердикта — `stop.mjs`
  и приложение читают их как прежде (`test/unit/gate-state.test.ts` зелёный).
- `gate.sh` без node метку не пишет: его вердикт без `tree`, и `verify` отвечает `stale`.
- Ни одно правило и ни один skill не называют `bin/verify` — это Ticket 13.

## 8. Как проверено

- `bash harness/bin/tests/verify.test.sh` — exit 0 (42 проверки); `bash harness/hooks/tests/gate-verdict.test.sh` —
  exit 0 (70), на gate.mjs до правки — exit 1 (4 FAIL раздела 1b).
- Остальные shell test-ы gate (`gate-verdict-signals`, `gate-verdict-inside`, `guard-cache`, `stop-gate-cycle`,
  `gate-file-size`, `gate-shim`, `gate-failures`, `gate-log`, `gate-timings`, `gate-args`, `gate-scope`,
  `gate-notverified`, `gate-unregistered`, `stop-codex-checkout`, `guard-merge`) — exit 0.
- `node scripts/vitest-electron.mjs` для `test/unit/gate-state.test.ts`, `test/contract/gate-key-agreement.test.ts`,
  `test/contract/harness-evals-run.test.ts`, `test/contract/test-timeout-scale.test.ts` и test-ов feature pages — exit 0;
  `pnpm typecheck`, `pnpm lint` — exit 0.
- Mutant-ы `bin/verify` через `HARNESS_DIR`: без сравнения `tree` — 4 FAIL, без чтения метки — 17 FAIL, `>` вместо
  `>=` — 1 FAIL; неотслеживаемая запись, которую нельзя прочитать, снова входит в отпечаток одним именем — 2 FAIL (вложенный репозиторий, файл без права чтения); ссылка читается как файл, а не по цели, — 1 FAIL (битая ссылка).

## Проверить себя

1. Почему проверка `interrupted` стоит раньше сравнения `tree`?
   - Ответ: убитый прогон на том же содержимом оставляет зелёный файл с совпадающим `tree`; только метка говорит, что
     после него начался другой прогон.
   - Строки: `harness/bin/verify:100-102`
2. Почему метка той же секунды, что и вердикт, считается более новой?
   - Ответ: прогон пишет свою метку раньше своего вердикта, так что метка с другим `run` в ту же секунду может быть
     только от прогона, начатого позже; строгое `>` пропустило бы прогон, убитый в первую секунду.
   - Строки: `harness/bin/verify:98-100`
3. Что видит `verify`, если запись метки упала?
   - Ответ: старая метка удалена, у вердикта нет своей метки — `current: false`, exit 3, а не зелёный.
   - Строки: `harness/hooks/gate.mjs:414-417`, `harness/bin/verify:112-113`
