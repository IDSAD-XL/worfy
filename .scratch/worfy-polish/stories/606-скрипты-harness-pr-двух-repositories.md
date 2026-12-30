# Code story — worfy-polish 606: Скрипты Harness: PR двух repositories, ADR с нелатинским именем, commit документов и тяжёлые проверки

Kind: pr · Epic: worfy-polish · Ticket: 606 · PR: - · Language: ru

## 1. Что было не так

Голый `PR: #70` у Ticket-а двух repositories подходил к PR 70 любого из них, и чужой Ticket попадал в «in work». Commit документов в `land` останавливал hook husky 8. На Windows место в очереди тяжёлых проверок освобождалось, пока проверка шла. guard не узнавал проверку после `env A-B=x`. Пятый пункт, номер ADR с нелатинским именем, не подтвердился.

- Требование: [Что получает человек](../issues/606-скрипты-harness-pr-двух-repositories.md#что-получает-человек)

## 2. Номер без repository не называет PR

Code: `harness/bin/wave-brief:302-302` · key lines: 302

```js
const byPr = (p) => lastOf((t) => prsOf(t).some((q) => q.number === p.number && (p.repo === null || q.repo === p.repo || (q.repo === null && reposOf(t).length === 0))))
```

- Что делает: PR подходит Ticket-у, если совпал номер и назван его repository. Голый номер подходит любому PR, только когда у Ticket-а нет ни одной строки `Repo:`. В Project-е одного repository (`p.repo === null`) хватает номера.
- Почему здесь: ticket называет эту строку; правило взято из `src/shared/pr-inbox/rows.ts`.
- Без него: Ticket, к которому никто не приступал, числится в работе и не попадает в следующую Wave.
- Требование: [Что строить](../issues/606-скрипты-harness-pr-двух-repositories.md#что-строить)
- Риски и пробелы test-ов: `workflow_read` Assistant-а получил то же правило, но не знает, один ли repository в Project-е: при двух строках `Repo:` номера не будет и там.

## 3. Commit документов идёт без hook-ов

Code: `harness/bin/land:1926-1929` · key lines: 1928

```js
        // Without the hooks of the project: this new worktree has none of the files its install step makes, and a hook that
        // reads one (husky 8: .husky/_/husky.sh) would stop a commit of the tickets root alone, which land has checked above.
        git(["-c", "core.hooksPath=/dev/null", "commit", "-q", "-m", title], tree)
        git(["push", "-q", "-f", remote, `HEAD:refs/heads/${d.branch}`], tree)
```

- Что делает: `land` делает commit в новом worktree и отключает для него все hook-и сразу.
- Почему здесь: ticket просит отключить их только у этого commit-а, если test на настоящем hook-е покажет отказ. Он показал: `.husky/_/husky.sh: No such file or directory`.
- Без него: PR документов не открывается, и Ticket-ы влитых PR остаются открытыми.
- Требование: [Что строить](../issues/606-скрипты-harness-pr-двух-repositories.md#что-строить)
- Риски и пробелы test-ов: `pre-push` того же вида по-прежнему останавливает push документов; ticket ограничил правку commit-ом.

## 4. Проверка, которая осталась без cmd.exe

Code: `harness/lib/heavy-queue.cjs:180-191` · key lines: 182

```js
        let holds = age < HOLDS_MS && (record === null || runs(record.pid) || runs(record.child) || runs(record.check))
        if (!holds && age < HOLDS_MS) {
            const check = leftBehind(record.child, since)
            holds = check !== null
            try {
                if (holds) fs.writeFileSync(file, JSON.stringify({ check, label: record.label }))
            } catch {
                /* the file is busy: the next look asks again */
            }
        }
        if (holds) holders.push({ age, label: record?.label ?? "a check" })
        else drop(file)
```

- Что делает: когда нет ни держателя места, ни его `cmd.exe`, `leftBehind` один раз спрашивает Windows о процессе, чей родитель — этот `cmd.exe`, и записывает его в файл места. Дальше хватает обычной проверки pid.
- Почему здесь: ticket называет этот файл. Раньше предел был записан в его заголовке: момент, когда спрашивать, никто не сообщает. Здесь этот момент — первый взгляд на осиротевшее место.
- Без него: после жёсткой остановки `heavy` рядом с идущей проверкой запускается следующая, и памяти может не хватить.
- Требование: [Что строить](../issues/606-скрипты-harness-pr-двух-repositories.md#что-строить)
- Риски и пробелы test-ов: на Mac вместо PowerShell отвечает программа test-а, сам запрос на Windows не запускался. Без ответа за 10 секунд место свободно, как раньше.

## 5. После env имя может быть любым

Code: `harness/hooks/guard.mjs:466-470` · key lines: 466

```js
        const assigns = programName(w[0]) === "env" ? ENV_ASSIGNMENT : ASSIGNMENT
        w = w.slice(1)
        while (w.length && (/^-/.test(w[0]) || assigns.test(w[0]) || /^\d+(\.\d+)?[smhd]?$/.test(w[0])))
            w = w.slice(valued.test(w[0]) ? 2 : 1)
    }
```

- Что делает: после `env` пропускается любое слово с `=`, кроме опций; после других обёрток — только имя, которое принимает shell.
- Почему здесь: ticket называет эту функцию. Через неё guard читает и команды merge, поэтому исправлен и запрет `gh pr merge --admin`.
- Без него: `env A-B=x tsc` идёт мимо очереди, а `env A-B=x gh pr merge 1 --admin` — мимо запрета.
- Требование: [Что строить](../issues/606-скрипты-harness-pr-двух-repositories.md#что-строить)
- Риски и пробелы test-ов: тот же образец в `src/main/agent/product-guard.ts` остался: файл вне Ticket-а.

## 6. Что сознательно не меняли

`preflight` не менялся: git берёт имя в кавычки, но номер после последней косой черты читается. Новый test это закрепляет. `land` в двух местах сравнивает имена, которые оба в кавычках, поэтому и там ничего не меняли.

## 7. Как проверено

Shell test-ы Harness, которые называют изменённый файл, — 55 файлов, exit code 0. Vitest: 252 файла, которые называют изменённый файл или сканируют репозиторий, exit code 0 с `WORFY_TEST_TIMEOUT_SCALE=6`. Проверка типов и eslint изменённых файлов — exit code 0. Новые test-ы на прежнем коде красные, кроме закрепляющего test-а для `preflight`; 13 mutant-ов красные. Windows, e2e, платный eval, весь `pnpm test` и `gate fast` не запускались.

- Требование: [Готово, когда](../issues/606-скрипты-harness-pr-двух-repositories.md#готово-когда)

## Проверить себя

1. Почему для commit-а документов не хватило `--no-verify`?
   - Ответ: он отключает `pre-commit` и `commit-msg`, но не `prepare-commit-msg`, а тот в новом worktree падает так же. `core.hooksPath` отключает все.
   - Строки: `harness/bin/land:1928`
2. Почему Windows спрашивают об осиротевшем месте один раз, а не при каждом взгляде?
   - Ответ: найденный pid записывается в файл места, и дальше его видит обычная проверка `runs`. Когда он закончится, в записи уже нет `child`, и спрашивать не о чем.
   - Строки: `harness/lib/heavy-queue.cjs:180-185`
