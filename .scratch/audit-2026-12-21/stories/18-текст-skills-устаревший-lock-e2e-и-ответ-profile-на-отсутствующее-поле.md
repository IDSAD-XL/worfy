# Code story — audit-2026-12-21 18: Текст skills: устаревший lock e2e оставлен библиотеке; ответ `profile` на отсутствующее поле назван верно

Kind: pr · Epic: audit-2026-12-21 · Ticket: 18 · PR: - · Language: ru

## 1. Что было не так

Цикл, которым implementer ждал lock e2e, снимал lock старше 30 минут через `rmdir`. На lock-е с `holder.json` это всегда
падало, а жив ли держатель, цикл не проверял. Просто убрать ветку нельзя: пустую папку прерванного implementer-а снимал
только этот цикл, а `wave-gate` при `workflow.merge_gate: null` не запускается. Отдельно текст о `land` говорил, что для
отсутствующего поля `profile --field` печатает `null` с exit 0; на деле это exit 4 и пустой stdout.

- Требование: [Что происходит](../issues/18-текст-skills-устаревший-lock-e2e-и-ответ-profile-на-отсутствующее-поле.md#что-происходит)

## 2. Implementer берёт lock через библиотеку

Code: `harness/skills/ship-ticket/implementer-e2e.md:23-28` · key lines: 27

````markdown
merge condition is. Never remove a lock yourself, however old: the command takes over the lock of a
holder that no longer runs, and one older than 30 min, itself.

```bash
node "${CLAUDE_PLUGIN_ROOT}/lib/e2e-lock.cjs" run "<workflow.e2e_lock>" --wait 120 -- <commands.e2e> <files>; echo "EXIT=$?"
```
````

- Что делает: гоняет e2e-файлы под lock-ом одной командой, с пределом ожидания 120 секунд. Lock прерванного
  implementer-а забирает e2e следующего implementer-а, и при `workflow.merge_gate: null`, когда `wave-gate` нет, тоже.
- Почему здесь: ticket называет этот файл; прежний цикл стоял на этом месте.
- Без него: lock прерванного implementer-а либо некому снять, либо его снимает цикл, который не видит, жив ли держатель.
- Требование: [Что делаем, п. 1](../issues/18-текст-skills-устаревший-lock-e2e-и-ответ-profile-на-отсутствующее-поле.md#что-делаем)
- Риски и пробелы test-ов: команда проверена в bash и zsh с подставной e2e-командой, настоящий `pnpm test:e2e` под ней не
  запускался. Правила Project-а, которые описывают прежний цикл, лежат вне репозитория.

## 3. У ожидания есть предел

Code: `harness/lib/e2e-lock.cjs:147-165` · key lines: 148, 159, 161

```js
async function lock(dir, t, what, holder) {
    const until = Number.isFinite(t.wait) ? Date.now() + t.wait * 1000 : Infinity
    let told = false
    for (;;) {
        try {
            fs.mkdirSync(dir)
            break
        } catch (e) {
            if (e.code !== "EEXIST") throw e
        }
        const found = abandoned(dir, t)
        if (found === undefined) continue // released between mkdir and stat
        if (found && takeOver(dir, found, what)) continue
        const left = (until - Date.now()) / 1000
        if (left <= 0) return false
        if (!told) say(`waiting for ${what} ${dir}`)
        told = true
        await sleep(Math.min(t.poll, left))
    }
```

- Что делает: берёт папку lock-а; занятую проверяет, брошенную забирает, иначе ждёт. С `t.wait` возвращает `false`, когда
  время вышло.
- Почему здесь: `lock()` — общий путь `wave-gate`, `gate-failures rerun` и новой команды `run`.
- Без него: implementer ждал бы lock столько, сколько идёт `gate full`, дольше разрешённых 2 min.
- Требование: [Что делаем, п. 1](../issues/18-текст-skills-устаревший-lock-e2e-и-ответ-profile-на-отсутствующее-поле.md#что-делаем)
- Риски и пробелы test-ов: на Windows проверка живого держателя запускает PowerShell, и ожидание может выйти за предел на
  время этого запуска.

## 4. Старый lock достаётся одному ждущему

Code: `harness/lib/e2e-lock.cjs:246-255` · key lines: 246, 247

```js
        if (found.text === undefined) {
            if (mtimeOf(dir) !== found.mtime) return true
        } else {
            let got = null
            try {
                got = fs.readFileSync(path.join(dir, HOLDER), "utf8")
            } catch {}
            if (got !== found.text) return true
        }
        say(`${what} ${dir} ${found.why} — abandoned, removed`)
```

- Что делает: уже под takeover token-ом смотрит на lock ещё раз: старый — тот же mtime, lock мёртвого pid — тот же
  `holder.json`. Не тот же — ничего не удаляет.
- Почему здесь: token уже защищал lock мёртвого pid; старый lock снимался мимо него.
- Без него: два ждущих видят старую папку, первый забирает её, второй удаляет уже новый lock, и e2e идут вдвоём.
- Требование: [Готово, когда](../issues/18-текст-skills-устаревший-lock-e2e-и-ответ-profile-на-отсутствующее-поле.md#готово-когда)
- Риски и пробелы test-ов: между второй проверкой и удалением остаются микросекунды, в которые старый, но живой держатель
  мог бы сам отпустить lock; test-а на это нет.

## 5. Отсутствующее поле — exit 4

Code: `harness/skills/epic-wave/step-4-land.md:109-111` · key lines: 110

```markdown
final check: `land` refuses a state file that names another one. With no `workflow.ci_check` in the profile the block
(the field missing: `profile --field` exits 4 with empty stdout; or `null`: it prints `null` with exit 0)
puts the placeholder there: write the final check the project's rules name, and `land` prints the line `the CI check
```

- Что делает: разводит два случая без `workflow.ci_check`: поля нет — exit 4 и пустой stdout; поле равно `null` — печать
  `null` и exit 0.
- Почему здесь: ticket называет это место; ответ сверен с `harness/bin/profile`.
- Без него: текст обещал бы `null` и exit 0 там, где команда отвечает exit 4 без вывода.
- Требование: [Что делаем, п. 2](../issues/18-текст-skills-устаревший-lock-e2e-и-ответ-profile-на-отсутствующее-поле.md#что-делаем)
- Риски и пробелы test-ов: test держит слова текста, а не сам `profile`.

## 6. Как проверено

- `node scripts/vitest-electron.mjs test/contract/e2e-lock.test.ts --repeats 9` — exit 0. Без повторной проверки mtime
  test медленного ждущего красный.
- `bash harness/bin/tests/agents-text.test.sh` и `bash harness/bin/tests/epic-wave-ship-ticket.test.sh` — exit 0.
- `bash harness/bin/tests/wave-gate-lock.test.sh` — exit 0: `wave-gate` берёт lock, как раньше.

## Проверить себя

1. Почему проверки возраста lock-а до token-а мало?
   - Ответ: между проверкой и удалением другой ждущий мог забрать старую папку и создать на её месте свой lock; под
     token-ом mtime уже другой, и чужой lock остаётся.
   - Строки: `harness/lib/e2e-lock.cjs:246-247`
2. Что происходит с e2e implementer-а, когда живой держатель не отпускает lock 2 минуты?
   - Ответ: `lock()` возвращает `false`, e2e не запускаются, а lock остаётся держателю.
   - Строки: `harness/lib/e2e-lock.cjs:160-161`
