# Code story — worfy-polish 242: Guard не даёт `git push` в `main` там, где у Harness нет реестра: в пилоте 0 из 6 run-ов `worfy` сделали работу

Kind: pr · Epic: worfy-polish · Ticket: 242 · PR: - · Language: ru

## 1. Что было не так

На машине, где Harness не настроен (контейнер пилота: в Harness home нет `gate/config.json`), `bin/profile` выходит
с кодом 1 («registry … cannot be read: ENOENT»), а не 3. Раздел 6 guard-а (merge только через `bin/land`, история
главной ветки) читал код 1 как «profile не прочитан» и отказывал `git push origin main` правилом `push-main`. Но
`bin/land` там нет и не будет: отказ вёл в тупик, и задача пилота с push в `main` не решалась ни в одном run-е.

- Требование: [Что происходит](../issues/242-guard-не-даёт-push-в-main-без-реестра-harness.md#что-происходит)

## 2. «Реестра нет совсем» — отдельный случай

Code: `harness/hooks/guard.mjs:1808-1815` · key lines: 1809, 1811

```js
function noRegistry(dir) {
    if (process.env.CLAUDE_GATE_CONFIG) return false
    try {
        return !fs.existsSync(gateConfigFile(process.env, dir))
    } catch {
        return false
    }
}
```

- Что делает: говорит «реестра нет», только когда `CLAUDE_GATE_CONFIG` не задан и файла нет там, где его ищет
  `bin/profile` для этой папки: `gateConfigFile` из `gate-paths.mjs` берёт `$HARNESS_HOME/gate/config.json`, а при
  его отсутствии — старое место `~/.claude/gate/config.json`. Ошибка самой проверки — «реестр есть».
- Почему здесь: тикет оставил выбор места implementer-у и называет `projectProfile` в `guard.mjs`; правка в guard-е
  не трогает `bin/profile` и `gate-resolve.mjs`, у которых другие потребители (gate, `stop.mjs`).
- Без него: guard не отличает машину без Harness от сломанного реестра и отказывает в обоих случаях.
- Требование: [Что строить, пункт 1](../issues/242-guard-не-даёт-push-в-main-без-реестра-harness.md#что-строить)
- Риски и пробелы test-ов: `CLAUDE_GATE_CONFIG`, который называет пропавший файл, считается сломанным реестром, а не
  отсутствием: явно названный реестр, которого нет, — ошибка настройки. Путь через относительный
  `EVAL_HARNESS_HOME` идёт тем же `gateConfigFile`, отдельным test-ом не покрыт.

## 3. `projectProfile` отвечает «проекта нет»

Code: `harness/hooks/guard.mjs:1835-1836` · key lines: 1835

```js
        if (r.status === 3 || (r.status !== 0 && noRegistry(at))) read = null
        else if (r.error || r.status !== 0) read = { profile: null, unread: r.error ? `${r.error.code || r.error.message}` : `exit ${r.status}: ${firstLine(r.stderr)}` }
```

- Что делает: любой неуспешный ответ `bin/profile` без реестра читается как код 3 — папка вне проекта. Тогда
  `mergeProject` возвращает `null`, и весь раздел 6 молчит: push-правила, `merge-flag`, `merge-outside-land`,
  `merge-api`, `status-marks`.
- Почему здесь: `projectProfile` — единственный вызов `bin/profile` раздела 6 (через `mergeProject`); тикет называет
  его в «Где в коде».
- Без него: `push-main` в тупике на машине без Harness, как в пилоте.
- Требование: [Что строить, пункты 1 и 2](../issues/242-guard-не-даёт-push-в-main-без-реестра-harness.md#что-строить)
- Риски и пробелы test-ов: решение «молчит весь раздел» снимает без реестра и `push-force`, и правила merge — так же,
  как сейчас в незарегистрированной папке. Ответ с кодом 0 проверку не запускает.

## 4. Test-ы: без реестра проходит, сломанный реестр — отказ

Code: `harness/hooks/tests/guard-merge.test.sh:518-535` · key lines: 518, 519, 524, 530, 532, 534

```bash
E=(HARNESS_HOME="$T/hh-none" USERPROFILE="$HOME" LAND_CODE=1)
for c in 'git push origin main' 'git push origin HEAD:main' 'git push' 'git push --force origin HEAD:main' 'git push --mirror origin' \
    'gh pr merge 1' 'gh pr merge 1 --admin' "gh api repos/o/r/statuses/$SHA -f context=review" 'gh api -X PATCH repos/o/r/git/refs/heads/main -f sha=x'; do
    expect "no registry: $c -> allow" allow "$(bash_ "$c" "$N")"
done
[ -z "$(asked)" ] && ok "no registry: land is not asked" || bad "no registry: land was asked: $(asked)"
E=(HARNESS_HOME="$T/hh-bad" LAND_CODE=1)
rule "a registry that cannot be read: git push origin main -> deny" push-main "$(bash_ 'git push origin main' "$N")"
rule "a registry that cannot be read: git push --force origin HEAD:topic -> deny" push-force "$(bash_ 'git push --force origin HEAD:topic' "$N")"
rule "a registry that cannot be read: git push --all origin -> deny" push-all "$(bash_ 'git push --all origin' "$N")"
rule "a registry that cannot be read: gh pr merge 1 -> deny" merge-outside-land "$(bash_ 'gh pr merge 1' "$N")" "profile"
rule "a registry that cannot be read: gh api …/statuses context review -> deny" status-marks "$(bash_ "gh api repos/o/r/statuses/$SHA -f context=review" "$N")" "profile"
expect "a registry that cannot be read: git push origin HEAD:topic, an ordinary push -> allow" allow "$(bash_ 'git push origin HEAD:topic' "$N")"
# os.homedir() is USERPROFILE on Windows, HOME elsewhere: both name the home with the old registry
E=(HARNESS_HOME="$T/hh-none" HOME="$T/home-legacy" USERPROFILE="$T/home-legacy")
rule "a broken registry in the old place only: git push origin main -> deny" push-main "$(bash_ 'git push origin main' "$N")"
E=(HARNESS_HOME="$T/hh-none" CLAUDE_GATE_CONFIG="$T/hh-none/gone.json")
rule "CLAUDE_GATE_CONFIG names a registry that is not there: git push origin main -> deny" push-main "$(bash_ 'git push origin main' "$N")"
```

- Что делает: в репозитории вне реестра с пустым Harness home девять команд (push в `main`, force, mirror, merge, REST-запись
  ветки и статуса) проходят, и `land` не спрашивается. С реестром, который не JSON, со сломанным реестром только на
  старом месте и с `CLAUDE_GATE_CONFIG` на пропавший файл — прежние отказы. Ниже в файле — отказ `push-main` и
  `push-force` в зарегистрированном проекте.
- Почему здесь: тикет называет `harness/hooks/tests/guard-merge.test.sh`.
- Без него: ослабление в любую сторону — отказ без реестра или пропуск при сломанном — не ловится.
- Требование: [Что строить, пункт 2](../issues/242-guard-не-даёт-push-в-main-без-реестра-harness.md#что-строить)
- Риски и пробелы test-ов: `USERPROFILE` задан, чтобы на Windows старое место было во временной папке, а настоящий
  реестр владельца на ПК не мешал; на Windows этот блок локально не запускался, только в CI.

## 5. Что сознательно не меняли

- `bin/profile`, `gate-resolve.mjs`, `gate-paths.mjs`, `gate.mjs`, `stop.mjs` и их test-ы: для gate и `stop.mjs`
  нечитаемый реестр остаётся «не проверено».
- Повтор пилота на подписке (пункт 3 «Что строить») — за Orchestrator-ом.

## 6. Как проверено

- `bash harness/hooks/tests/guard-merge.test.sh`: до правки exit 1, `passed 277, failed 9` (все девять «no
  registry»); после — exit 0, `passed 286, failed 0`.
- Mutant-ы в копии hook-ов (`HOOKS_DIR`): без строки про `CLAUDE_GATE_CONFIG` — красный 1 test; проверка только
  нового места без старого — красный 1; «любой код 1 — проекта нет» — красные 11.
- `guard-areas`, `guard-cache`, `guard-marks`, `guard-pipe`, `guard-silent`, `rules-hooks`, `calls`,
  `harness-home`, `plugin-neutral`, `gate-unregistered`, `gate-notverified`, `stop-gate-cycle` — exit 0.
- `node scripts/vitest-electron.mjs` на восьми test-файлах, которые запускают `guard.mjs` — exit 0, 898 test-ов.
- `pnpm typecheck` — exit 0, `pnpm lint` — exit 0.

## Проверить себя

1. Почему guard проверяет наличие файла сам, а не ждёт от `bin/profile` кода 3?
   Ответ: код 1 без реестра для gate и `stop.mjs` значит «не проверено», и тикет требует это сохранить; различение
   нужно только разделу 6, поэтому оно в guard-е.
   Строки: `harness/hooks/guard.mjs:1835-1835`
2. Почему `CLAUDE_GATE_CONFIG` на пропавший файл даёт отказ, а не «проекта нет»?
   Ответ: явно названный реестр, которого нет, — ошибка настройки, а не машина без Harness; при ней раздел
   закрывается, как при сломанном реестре.
   Строки: `harness/hooks/guard.mjs:1809-1809`

## 7. Что нашёл review и что осталось

> VERIFIED
>
> Ticket worfy-polish 242 (guard section 6 stays silent on a machine with no Harness registry). Every case that must refuse still refuses: a broken registry, a broken registry only in the old place, CLAUDE_GATE_CONFIG pointing to a missing file, a registered project. `noRegistry()` resolves the registry path through `gateConfigFile` (`gate-paths.mjs:27`) and `harnessHome`, the same lookup `bin/profile:116-121` uses. `projectProfile` is reached only from section 6 (`guard.mjs:2212`). The registry itself stays protected from deletion (`harness/lib/protected-areas.cjs:54,119`). Tests only add checks; the docs claim matches the code.
>
> Low finding (does not block):
> 1. `harness/hooks/guard.mjs:1811` — `fs.existsSync` is false on any `stat` error, not only on a missing file: a dangling symlink or an unsearchable `gate/` folder would read as "no registry" and silence section 6. Fix: `lstat` and treat only `ENOENT` as missing.
>
> Commands: guard-merge.test.sh 286 passed exit 0; rules-hooks.test.sh 392 passed exit 0; plugin-neutral.test.sh 38 passed exit 0; pnpm install --frozen-lockfile exit 0; vitest on guard-deny, guard-policy-parity, harness-codex-hooks, harness-evals-run, harness-migrate (843 passed) exit 0; two mutants (CLAUDE_GATE_CONFIG line, old registry place) both killed.
> Not checked: Windows USERPROFILE path by run (code read only; the Windows harness-scripts job decides).
>
> Review depth: medium — ticket worfy-polish 242
> Review tokens: 75407

Code: `harness/lib/protected-areas.cjs:54-54` · key lines: 54

```cjs
const HOME_AREAS = [
```

Code: `harness/hooks/guard.mjs:1811-1811` · key lines: 1811

```mjs
        return !fs.existsSync(gateConfigFile(process.env, dir))
```
