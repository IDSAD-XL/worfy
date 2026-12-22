# Code story — worfy-polish 260: Упрощения после worfy-adaptive-rules, без изменения поведения

Kind: pr · Epic: worfy-polish · Ticket: 260 · PR: - · Language: ru

## 1. Что было не так

После Epic-а worfy-adaptive-rules осталось лишнее: два поля, которые в приложении ничего не решали, второй fingerprint
tree-а в gate, правило green в пяти разных формулировках, абзац про случай, которого не бывает, и файлы gate от удалённых
worktree-ов. Review PR #3247 добавил, что общее правило сравнивает tree с путём, который врёт в папке без `.git`.

- Требование: [Что происходит](../issues/260-упрощения-adaptive-rules-без-изменения-поведения.md#что-происходит)

## 2. Один helper fingerprint-а

Code: `harness/hooks/gate-paths.mjs:121-153` · key lines: 121, 131, 138, 147

```js
export function treeFingerprint(worktree, paths = null) {
    const under = paths ?? []
    const out = (args, encoding) => treeOutput(worktree, args, encoding)
    const head = out(["rev-parse", "--verify", "--quiet", "HEAD"], "utf8")?.trim()
    if (!head) return null
    const diff = out(["diff", "--binary", "--no-ext-diff", "--no-textconv", "--no-color", "--no-renames", "HEAD", "--", ...under], "buffer")
    const others = out(["ls-files", "--others", "--exclude-standard", "-z", "--", ...under], "utf8")
    if (diff === null || others === null) return null
    const hash = crypto.createHash("sha1")
    hash.update(`${head}\n`)
    if (paths) hash.update(`scope: ${paths.join(" ")}\n`)
    hash.update(diff)
    for (const file of others.split("\0")) {
        if (!file) continue
        const where = path.join(worktree, file)
        let content
        try {
            if (!paths && fs.lstatSync(where).isSymbolicLink()) {
                // A link is its target, as git records it: never followed, so a broken one is fine.
                content = fs.readlinkSync(where, { encoding: "buffer" })
                hash.update(`\0${file}\0link\0${content.length}\0`)
            } else {
                content = fs.readFileSync(where)
                hash.update(`\0${file}\0file\0${content.length}\0`)
            }
        } catch {
            if (paths) continue
            return null
        }
        hash.update(content)
    }
    return hash.digest("hex")
}
```

- Что делает: без `paths` считает `tree` verdict-а, как раньше; с `paths` — ключ cache green run-ов по этим путям.
- Почему здесь: ticket называет этот файл местом единственного helper-а.
- Без него: в `gate.mjs` остаётся вторая копия того же счёта с другими флагами `git diff`.
- Требование: [Что делаем](../issues/260-упрощения-adaptive-rules-без-изменения-поведения.md#что-делаем)
- Риски и пробелы test-ов: при `paths` запись, которая не читается как файл, пропускается, а symlink читается по файлу —
  так cache работал и раньше, и оба случая теперь держат test-ы. Symlink на Windows не проверяется. Ключ стал другим:
  после обновления каждый package один раз пройдёт без cache.

## 3. Одно определение green

Code: `harness/hooks/rules/common.md:34-39` · key lines: 35, 36, 38

```md
- The verdict is `node "${CLAUDE_PLUGIN_ROOT}/hooks/gate.mjs" fast </dev/null; echo "EXIT=$?"`, then
  `"${CLAUDE_PLUGIN_ROOT}/bin/verify" --json -C <worktree>; echo "EXIT=$?"`, not the diff: green only
  with `"outcome": "green"`, `"current": true` and that tree's `git worktree list` path as `worktree`;
  else not green and not done: report its `outcome` and `reason`. Exit `127`: node is not on PATH;
  neither ran. `"outcome": "none"`, or `unverified` with an unregistered project in `reason`: the exit
  code of `commands.verify`, or of its own lint and tests, decides; say the gate did not run.
```

- Что делает: говорит, какой ответ `bin/verify` — green, и с каким путём сравнить `worktree`.
- Почему здесь: ticket требует определение именно в `common.md`; его получают Session-ы и subagent-ы обоих Vendor-ов.
- Без него: у каждого skill-а своя формулировка, и правка одной не доходит до остальных.
- Требование: [Что делаем](../issues/260-упрощения-adaptive-rules-без-изменения-поведения.md#что-делаем)
- Риски и пробелы test-ов: test проверяет текст и то, что `"current": true` не определён больше нигде. Как модель следует
  ссылке, проверил бы только платный eval, он не запускался.

## 4. Блок, который копирует агент

Code: `harness/bin/tests/epic-wave-ship-ticket.test.sh:352-355` · key lines: 352, 354

```bash
OFL_1E="$(awk '/^### 1e\. /{s=1; next} s && /^### /{exit} s && /^```bash$/{b=1; next} b && /^```$/{exit} b' "$OFL" | sed 's/[[:space:]]*#.*//')"
check "overnight-fix-loop 1e: the block runs the gate, then bin/verify about the module tree, and nothing else" \
    test "$OFL_1E" = 'node "${CLAUDE_PLUGIN_ROOT}/hooks/gate.mjs" fast </dev/null; echo "EXIT=$?"
"${CLAUDE_PLUGIN_ROOT}/bin/verify" --json -C <module tree>; echo "EXIT=$?"'
```

- Что делает: сверяет весь блок команд раздела 1e overnight loop-а, а не наличие нужной строки где-то в файле.
- Почему здесь: ticket просит, чтобы `-C <repo>` в этом блоке делал test красным; рядом стоят остальные проверки 1e.
- Без него: блок мог спрашивать про другой tree, а test оставался зелёным за счёт текста выше.
- Требование: [Готово, когда](../issues/260-упрощения-adaptive-rules-без-изменения-поведения.md#готово-когда)
- Риски и пробелы test-ов: комментарии блока не сверяются.

## 5. Файлы удалённых worktree-ов

Code: `harness/hooks/gate.mjs:494-510` · key lines: 500, 505, 506

```js
function removeGone() {
    let names = []
    try {
        names = fs.readdirSync(STATE)
    } catch {}
    for (const name of names) {
        const other = /^verdict-([0-9a-f]{8})\.json$/.exec(name)?.[1]
        if (!other || other === tag) continue
        const file = path.join(STATE, name)
        try {
            const { worktree } = JSON.parse(fs.readFileSync(file, "utf8"))
            if (typeof worktree !== "string" || !path.isAbsolute(worktree) || !isGone(worktree)) continue
            fs.rmSync(path.join(STATE, startedFileName(other)), { force: true })
            fs.rmSync(file, { force: true })
        } catch {}
    }
}
```

- Что делает: каждый run удаляет marker и verdict worktree-а, папки которого больше нет.
- Почему здесь: рядом `removeOld`, который чистит остальные файлы той же папки; ticket называет этот файл.
- Без него: marker-ы копятся всегда: по возрасту их чистить нельзя.
- Требование: [Что делаем](../issues/260-упрощения-adaptive-rules-без-изменения-поведения.md#что-делаем)
- Риски и пробелы test-ов: run, убитый до verdict-а в уже удалённом worktree-е, оставляет marker навсегда: путь назвать
  некому. Папка на отключённом диске тоже считается удалённой; после возврата ответ — `missing`, а не ложный green.

## 6. Status block без опции

Code: `src/main/agent/orchestrator.ts:1002-1006` · key lines: 1002

```ts
    if (STATUS_EVENTS.has(event.type)) {
      noteStatusEvent(run, event)
      const block = this.builtStatus(entry, run)
      if (block !== null) next.statusBlock = block
    }
```

- Что делает: строит блок на каждом таком событии, без проверки `statusByApp`.
- Почему здесь: это единственное место, где блок строится по событию Session.
- Без него: ветка «блок из ответа модели» жила бы только ради test-ов.
- Требование: [Что делаем](../issues/260-упрощения-adaptive-rules-без-изменения-поведения.md#что-делаем)
- Риски и пробелы test-ов: test-ы, которые ждали блок модели, теперь ждут сам ответ. `findStatusBlock` остался: его читает
  `src/main/agent/orchestrator-transcript.ts`.

## 7. Что сознательно не меняли

- Незарегистрированный проект в `step-6-gate-codes.md` и epic-wave по-прежнему чинит человек: это строже `common.md`.
- Предел размера `common.md` — 3805 bytes: вместо него короче стали соседние строки.
- `bin/verify` остался в списке `uncovered` файла `coverage.json`: ни один grader не читает его ответ.

## 8. Как проверено

- Shell test-ы gate, verify и текстов правил — exit 0. `gate-verdict-signals.test.sh` на базе был красным в одной строке:
  команда в ней не знала `--no-renames`; исправлено здесь.
- 66 файлов vitest вокруг Orchestrator-а и Harness-а, `pnpm lint`, `pnpm typecheck` — exit 0.
- 18 mutant-ов на копии Harness-а — все красные. Два (helper не смотрит на `paths`) сначала были зелёными: для них
  добавлен test «правка вне package-а оставляет его green в cache» в `gate-verdict.test.sh`.
- Gate fast не запускался: полный прогон делает CI.

## Проверить себя

1. Почему marker живого worktree-а нельзя удалить по возрасту?
   - Ответ: `bin/verify` считает verdict current только вместе с marker-ом того же run-а; без него старый green перестал бы
     быть green.
   - Строки: `harness/hooks/gate.mjs:494-510`
2. Почему при `paths` нечитаемая запись пропускается, а без них отменяет fingerprint?
   - Ответ: verdict без такого содержимого нельзя назвать current, а cache с вложенным репозиторием иначе не работал бы
     никогда.
   - Строки: `harness/hooks/gate-paths.mjs:121-153`
3. Verify ответил green, а `worktree` — main checkout, хотя проверяли папку внутри него. Это green?
   - Ответ: нет: путь этой папки `git worktree list` не печатает, значит ответ про другой tree.
   - Строки: `harness/hooks/rules/common.md:34-39`
