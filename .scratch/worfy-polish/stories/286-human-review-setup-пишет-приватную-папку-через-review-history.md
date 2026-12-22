# Code story — worfy-polish 286: human-review-setup пишет приватную папку через review-history, а не сам

Kind: pr · Epic: worfy-polish · Ticket: 286 · PR: - · Language: ru

## 1. Что было не так

Skill `human-review-setup` писал приватную папку Project-а сам: инструментом Write, через `>`, `cp` и `mv`. Папка лежит в
Harness home, а это защищённая область. Guard спрашивал человека о каждом файле, а в Session без человека отказывал.

- Требование: [Что происходит](../issues/286-human-review-setup-пишет-приватную-папку-через-review-history.md#что-происходит)

## 2. Закрытый список имён

Code: `harness/bin/review-history:114-128` · key lines: 128

```js
const PUT_NAMES = [
    `raw/${FILE}\\.json`,
    `raw/analysis/${FILE}\\.jsonl`,
    "raw/skill/(SKILL\\.md|voice-examples\\.md|research\\.md|lint\\.json|empty-draft\\.json)",
    `raw/check/${PR}-(draft|pairs|verdicts)\\.json`,
    "raw/refresh/(new|held_out|check)\\.json",
    "raw/refresh/(research-before|research|diff)\\.md",
    `raw/refresh/check/${PR}\\.md`,
    "research\\.md",
    "lint\\.json",
    "meta\\.json",
    `check/${PR}\\.md`,
    "previous/research-\\d{4}-\\d{2}-\\d{2}\\.md",
    "\\.claude/skills/human-review/(SKILL|voice-examples)\\.md",
].map((p) => new RegExp(`^${p}$`))
```

- Что делает: перечисляет файлы, которые разрешено писать, по их пути в приватной папке; regex закреплён с обеих сторон.
- Почему здесь: Ticket просит закрытый список имён у этого script-а; его «файлы готового skill-а» дополнены файлами, которые создают шаги `write.md`, `check.md` и `refresh.md`.
- Без него: команда писала бы в защищённую область любой файл, и защита guard-а ничего бы не значила.
- Требование: [Что делаем](../issues/286-human-review-setup-пишет-приватную-папку-через-review-history.md#что-делаем)
- Риски и пробелы test-ов: `raw/<имя>.json` принимает любое имя; новый файл в шагах skill-а требует новой строки здесь, и test по текстам это ловит.

## 3. Symlink на пути

Code: `harness/bin/review-history:282-289` · key lines: 286

```js
function pathIn(R, name) {
    let at = R.dir
    for (const part of [...STATE_PATH, ...name.split("/")]) {
        at = path.join(at, part)
        if (fs.lstatSync(at, { throwIfNoEntry: false })?.isSymbolicLink()) throw fail(`${at} is a symbolic link: nothing written`)
    }
    return at
}
```

- Что делает: идёт от `state/` вниз по частям имени и отказывает, если одна из них — symlink.
- Почему здесь: Ticket требует отказа на symlink; проверка идёт до первой записи, поэтому на диске ничего не появляется.
- Без него: link внутри папки увёл бы запись в чужое место, а guard этого не увидел бы: он читает только команду.
- Требование: [Готово, когда](../issues/286-human-review-setup-пишет-приватную-папку-через-review-history.md#готово-когда)
- Риски и пробелы test-ов: link, созданный между проверкой и записью, не ловится; на Windows этот test пропускается.

## 4. Одна запись

Code: `harness/bin/review-history:1052-1072` · key lines: 1059, 1063

```js
function cmdPut(opts, R, f) {
    const { name } = opts
    const file = pathIn(R, name)
    if (name.startsWith("raw/") && !fs.existsSync(f.raw)) throw fail(`no ${f.raw}: run review-history fetch first`)
    const bytes = readText(opts.from)
    const text = bytes.toString("utf8")
    if (name.endsWith(".jsonl")) text.split("\n").forEach((line, i) => line.trim() && parsed(line, `${name}: line ${i + 1}`))
    else if (!text.trim()) throw fail(`no text for ${name}: ${opts.from ?? "stdin"} is empty`)
    if (name === "meta.json") {
        const value = parsed(text, name)
        const keys = value && typeof value === "object" && !Array.isArray(value) ? Object.keys(value) : []
        if (!keys.length || keys.some((k) => !META_KEYS.includes(k))) throw fail(`put meta.json takes a JSON object with only the keys to change, of ${META_KEYS.join(", ")}`)
        const old = readJson(file)
        if (old === null) throw fail(`no ${file}: run review-history fetch first`)
        writeJson(file, { ...old, ...value })
    } else {
        if (name.endsWith(".json")) parsed(text, name)
        writeText(file, bytes)
    }
    return opts.json ? { written: file } : `wrote ${name} in ${f.dir}`
}
```

- Что делает: берёт текст из stdin или файла, проверяет его и заменяет файл целиком; в `meta.json` меняет только ключи skill-а.
- Почему здесь: Ticket называет stdin и файл; `meta.json` добавлен, потому что шаги 2, 6 и 7 пишут в него свои ключи.
- Без него: упавшая первая половина pipe-а затёрла бы файл пустым текстом, а запись после `clean` вернула бы `raw/`.
- Требование: [Что делаем](../issues/286-human-review-setup-пишет-приватную-папку-через-review-history.md#что-делаем)
- Риски и пробелы test-ов: содержимое `.md` не проверяется, это делают `review-draft-lint` и `evidence-check`.

## 5. Установка черновика

Code: `harness/bin/review-history:1074-1097` · key lines: 1086, 1089, 1092

```js
function cmdInstall(opts, R, f) {
    const stamp = now().toISOString().slice(0, 19).replace(/:/g, "-")
    const files = [
        ["raw/skill/SKILL.md", ".claude/skills/human-review/SKILL.md"],
        ["raw/skill/voice-examples.md", ".claude/skills/human-review/voice-examples.md"],
        ["raw/skill/lint.json", "lint.json"],
        ...(opts.refresh ? [["raw/refresh/research.md", "research.md"]] : []),
    ].map(([from, to]) => {
        const { name, ext } = path.parse(to)
        return { name: from, from: pathIn(R, from), to: pathIn(R, to), previous: pathIn(R, `previous/${name}-${stamp}${ext}`) }
    })
    const missing = files.filter((x) => !fs.existsSync(x.from)).map((x) => x.name)
    if (missing.length) throw fail(`the draft has no ${missing.join(", ")}: nothing installed`)
    const [check, checkBefore, pages] = ["check", `previous/check-${stamp}`, "raw/refresh/check"].map((name) => pathIn(R, name))
    // Every file before is kept first, so a failure in the middle loses none.
    for (const x of files) if (fs.existsSync(x.to)) writeText(x.previous, fs.readFileSync(x.to))
    if (opts.refresh && fs.existsSync(check)) {
        fs.mkdirSync(path.dirname(checkBefore), { recursive: true })
        fs.renameSync(check, checkBefore)
    }
    for (const x of files) writeText(x.to, fs.readFileSync(x.from))
    if (opts.refresh && fs.existsSync(pages)) for (const page of fs.readdirSync(pages)) writeText(pathIn(R, `check/${page}`), fs.readFileSync(pathIn(R, `raw/refresh/check/${page}`)))
    return opts.json ? { installed: files.map((x) => x.to), stamp } : `installed the draft in ${f.dir}; the files before, if any: previous/*-${stamp}`
}
```

- Что делает: сохраняет прежние файлы в `previous/` и ставит на их место черновик; с `--refresh` меняет и `research.md`, и `check/`.
- Почему здесь: в Ticket-е такой команды нет; `put` не убирает файлов, а при обновлении старая папка `check/` должна уйти целиком.
- Без него: страницы проверки прежнего skill-а смешались бы с новыми.
- Требование: [Что делаем](../issues/286-human-review-setup-пишет-приватную-папку-через-review-history.md#что-делаем)
- Риски и пробелы test-ов: сбой посередине оставляет смесь старых и новых файлов; прежние при этом уже лежат в `previous/`.

## 6. Одно правило для всех шагов

Code: `harness/skills/human-review-setup/SKILL.md:54-72` · key lines: 56

````markdown
**Writing there.** Only `review-history` writes into the private folder, in every step, in the files the steps name
and in a Subagent. The folder is a protected area of the Harness: its guard asks the person about any other write, and
refuses it in a session without one. So no Write or Edit tool, redirection, `cp`, `mv` or `mkdir` there, and no script
that writes there: a script comes on stdin and prints the file. To put a file in these texts means one of:

```bash
set -o pipefail; node - "<private folder>" <<'EOF' | "${CLAUDE_PLUGIN_ROOT}/bin/review-history" put <name>; echo "EXIT=$?"
<a Node script that prints the file>
EOF
"${CLAUDE_PLUGIN_ROOT}/bin/review-history" put <name> <<'EOF'; echo "EXIT=$?"
<the text of the file>
EOF
"${CLAUDE_PLUGIN_ROOT}/bin/review-history" put <name> --from "<a file>"; echo "EXIT=$?"
```

`<name>` is the path in the private folder as these texts give it (`raw/batches.json`, `research.md`); another name is
refused. The file is written whole, its folder made: to change a file, put its whole new text. `put meta.json` takes a
JSON object with only the keys to change and keeps the rest. On exit 1 or 2 of `put` or `install` fix what its line
names and run it again.
````

- Что делает: называет единственный способ записи и запрещает остальные; остальные файлы skill-а ссылаются на этот абзац.
- Почему здесь: шаг 1 описывает приватную папку, и его читают и сборка, и `--refresh`.
- Без него: агент выбрал бы Write или `>` и остановился на отказе guard-а.
- Требование: [Что делаем](../issues/286-human-review-setup-пишет-приватную-папку-через-review-history.md#что-делаем)
- Риски и пробелы test-ов: выполнит ли модель правило, покажет только платный run; здесь он не запускался.

## 7. Команды текстов против настоящего guard-а

Code: `harness/hooks/tests/guard-private-folder.test.sh:57-61` · key lines: 60

```bash
for c in "$T/commands"/*; do
    command="$(cat "$c")"
    case "$command" in *'review-history" put '* | *'review-history" install'* | *'review-history" -C '*) puts=$((puts + 1)) ;; esac
    expect "no person at the Session: $(basename "$c") passes ($(printf '%s' "$command" | head -1 | sed "s|$(node_path "$HARNESS")/||g; s|$PF|<private folder>|g" | cut -c1-90))" allow Bash "$command"
done
```

- Что делает: достаёт из текстов каждую выписанную команду и спрашивает guard так, как это делает Session без человека.
- Почему здесь: Ticket просит такой test; он в отдельном файле, чтобы не встретиться с соседним Ticket-ом Wave.
- Без него: новая команда с `>` в приватную папку остановила бы только платный run.
- Требование: [Готово, когда](../issues/286-human-review-setup-пишет-приватную-папку-через-review-history.md#готово-когда)
- Риски и пробелы test-ов: команды, которые модель составит сама, здесь не видны.

## 8. Что сознательно не меняли

- Guard, `harness/lib/protected-areas.cjs` и approval policy: открыть в них папку — решение владельца.
- Удаление папки в ответе «Refuse»: это по-прежнему `rm -rf` и вопрос человеку.

## 9. Как проверено

- `bash harness/bin/tests/review-history.test.sh` — exit 0; `bash harness/hooks/tests/guard-private-folder.test.sh` — exit 0.
- `node scripts/vitest-electron.mjs test/contract/harness-human-review-setup.test.ts test/contract/harness-evals.test.ts` — exit 0.
- Цепочка от `fetch` до `install` выполнена на fixture case-а `full` в zsh и в bash, без модели.
- 13 mutant-ов — все красные. gate fast не запускался: полный run — CI. Платные run-ы делает Orchestrator.

## Проверить себя

### 1. Почему `put` отказывает на пустом тексте, но принимает пустой `.jsonl`?
Ответ: пустой stdin обычно значит, что команда перед pipe-ом упала; а у batch-а без комментариев пустой файл — верный ответ.
Строки: `harness/bin/review-history:1052-1072`

### 2. Почему для установки понадобилась отдельная команда?
Ответ: `put` только пишет; при обновлении прежние файлы надо сохранить, а старую папку `check/` убрать целиком.
Строки: `harness/bin/review-history:1074-1097`

### 3. Что защищает папку, если guard пропускает `review-history`?
Ответ: закрытый список имён и отказ на symlink в самом script-е; любую другую запись guard по-прежнему останавливает.
Строки: `harness/bin/review-history:114-128`
