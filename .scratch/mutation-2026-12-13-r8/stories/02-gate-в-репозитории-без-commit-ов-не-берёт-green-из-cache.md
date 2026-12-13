# Code story — mutation-2026-12-13-r8 02: Gate в репозитории без commit-ов не берёт green из cache

Kind: pr · Epic: mutation-2026-12-13-r8 · Ticket: 02 · PR: - · Language: ru

## 1. Что было не так

Gate хранит green каждого пакета в cache: файл держит fingerprint содержимого, при котором скрипты прошли. Без HEAD
fingerprint пустой, а файла cache нет, и прочитанное значение тоже пустое. Mutation testing нашёл выжившего mutant-а:
если убрать `fp &&` из проверки cache, пустая строка равна пустой, и gate печатает «[gate] green … (cache)», не
запустив ни одного скрипта. Test-ы этого не видели: все репозитории test-ов gate создаются с commit-ом.

- Требование: [Что происходит](../issues/02-gate-в-репозитории-без-commit-ов-не-берёт-green-из-cache.md#что-происходит)

## 2. Проверка cache, которую охраняет test

Code: `harness/hooks/gate.mjs:1125-1133` · key lines: 1125, 1129, 1133

```js
        const fp = fingerprint(fpscope.length ? fpscope : [wsdir])
        // Before the cache answers and before a script starts: a gate that was told to stop
        // starts nothing.
        await stopIfTold()
        let green = ""
        try {
            green = fs.readFileSync(cacheFile, "utf8").trim()
        } catch {}
        if (fp && green === fp) {
```

- Что делает: берёт cache только когда fingerprint не пустой и совпал с записанным. Код не менялся: новый test на нём
  зелёный.
- Почему здесь: Ticket называет строку 1133 местом выжившего mutant-а H2.
- Без него: новый проект сразу после `git init` с красным скриптом получает от gate fast зелёный verdict.
- Требование: [Что происходит](../issues/02-gate-в-репозитории-без-commit-ов-не-берёт-green-из-cache.md#что-происходит)
- Риски и пробелы test-ов: запись cache (`wsOk && fp`) этот test не проверяет: при красном скрипте записи нет.

## 3. Репозиторий без commit-ов в окружении test-ов

Code: `harness/hooks/tests/gate-verdict-world.sh:133-138` · key lines: 135, 137

```bash
# registered, key "e": a repository with no commit, as a project is right after `git init`: no HEAD,
# no origin. Its fingerprint is empty, and an empty fingerprint must never count as a cache hit.
E="$T/nocommit"
mkdir -p "$E"
git -C "$E" init -q -b main
echo '{ "name": "fixture", "scripts": { "check": "true" } }' >"$E/package.json"
```

- Что делает: создаёт репозиторий без `git add` и `commit`, без origin; запись `e` в registry ниже даёт ему профили
  fast и full со скриптом `check`.
- Почему здесь: Ticket просит дописать репозиторий в этот файл, а не менять `newrepo`, который всегда делает commit.
- Без него: ни один test не запускает gate без HEAD.
- Требование: [Что делаем](../issues/02-gate-в-репозитории-без-commit-ов-не-берёт-green-из-cache.md#что-делаем)
- Риски и пробелы test-ов: файл общий для трёх test-ов gate-verdict; два других его репозиторий не используют.

## 4. Новый test

Code: `harness/hooks/tests/gate-verdict.test.sh:44-52` · key lines: 47, 50

```bash
mode bad
for i in 1 2; do
    out="$(cd "$E" && GATE_SCOPE=all node "$GATE" fast </dev/null 2>&1)"; rc=$?
    if [ "$rc" -eq 2 ] && [[ "$out" == *"[gate] red (fast): e/.:check"* ]] && [[ "$out" != *"(cache)"* ]] && [[ "$out" != *"[gate] green"* ]]; then
        ok "no commit, run $i: a failing script is red, not green from the cache"
    else bad "no commit, run $i: exit 2 and «[gate] red» expected (rc=$rc, out: ${out:0:300})"; fi
    verdict "no commit, run $i -> outcome red, exit 2, no head" "$E" '.outcome == "red" and .exit == 2 and .key == "e" and .head == null'
done
mode ok
```

- Что делает: скрипт отвечает exit 1; два запуска подряд должны дать exit 2, строку `[gate] red` и ни `(cache)`, ни
  `[gate] green`; verdict-файл — red с `head` `null`.
- Почему здесь: Ticket просит test рядом с разделом 1 (green и cache hit). Второй запуск нужен потому, что первый
  мог бы оставить cache, на который ответил бы второй.
- Без него: mutant H2 выживает.
- Требование: [Готово, когда, п. 1](../issues/02-gate-в-репозитории-без-commit-ов-не-берёт-green-из-cache.md#готово-когда)
- Риски и пробелы test-ов: проверен только профиль fast; full идёт тем же путём cache.

## 5. Как проверено

- Без mutant-а: `bash harness/hooks/tests/gate-verdict.test.sh` — exit 0, 66 passed, 0 failed.
- Mutant H2 (убрано `fp &&`, `gate.mjs:1133`): та же команда — exit 1, 4 failed, все в разделе 1a.
- Mutant `settle` (`|| null` → `|| ""`, `gate.mjs:274`): exit 1, 2 failed — проверка `head == null`.
- `gate-verdict-signals.test.sh` и `gate-verdict-inside.test.sh` — exit 0; `pnpm typecheck`, `pnpm lint` — exit 0.

## Проверить себя

1. Почему пустой fingerprint совпал бы с cache, которого нет?
   Ответ: при отсутствии файла `green` остаётся начальной пустой строкой, а без HEAD fingerprint тоже пустой.
   Строки: `harness/hooks/gate.mjs:1129-1133`
2. Зачем test запускает gate дважды?
   Ответ: если первый запуск оставил бы запись cache, только второй показал бы ответ из cache вместо запуска скрипта.
   Строки: `harness/hooks/tests/gate-verdict.test.sh:45-51`

## 6. Что нашёл review и что осталось

> VERIFIED: mutation-2026-12-13-r8/02 — the new test kills the ticket's mutant
>
> Review depth: medium (batch review, lens correctness). gate.mjs in a repo without commits answers red (exit 2, verdict head null) instead of a cache green: H2 (:1133 fp && removed) makes section 1a red (4 checks), a second mutant (:274 head "" instead of null) too. The shared fixture gate-verdict-world.sh gains repo $E and registry entry e: the other files look repos up by key and tag, never enumerate the registry, and their counts are the same as with the origin/main world file (signals 71, inside 35). Low note: a mutant at :1190 (cache written without fp) survives but cannot be read back, since the read at :1133 requires a non-empty fingerprint.
>
> Checked: the ticket's mutant applied to the source makes the new test red (exit 1); without it the file is green twice in a row (exit 0); the diff under test/ only adds; no sleeps or timing bounds; paths via join; «Итог» line numbers and counts match.
