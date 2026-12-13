# Code story — mutation-2026-12-13-r8 03: Scope gate: зависимый пакет, его fingerprint и корневые скрипты при `GATE_SCOPE=all`

Kind: pr · Epic: mutation-2026-12-13-r8 · Ticket: 03 · PR: - · Language: ru

## 1. Что было не так

`harness/hooks/gate-resolve.mjs` строит план gate: какие пакеты и корневые скрипты проверять и по каким путям
считать fingerprint cache. Mutation testing нашёл три выживших mutant-а: H3 (пакет, зависящий ровно от одного
изменённого пакета, не попадает в scope), H4 (fingerprint пакета без его зависимостей, и gate отдаёт старый green из
cache) и M1 (с `GATE_SCOPE=all` корневые скрипты пропускаются, если `root_if` не совпал). Test-ы их не видели: пакеты
в `gate-scope.test.sh` друг от друга не зависят, `GATE_SCOPE=all` нигде не задан, а `root_if` есть только у
репозитория `edge`. Код не менялся: все три новых test-а на нём зелёные.

- Требование: [Что происходит](../issues/03-scope-gate-зависимый-пакет-его-fingerprint-и-корневые-скрипты-при-gate-scope-all.md#что-происходит)

## 2. Репозитории с зависимым пакетом и с корневым скриптом

Code: `harness/hooks/tests/gate-scope.test.sh:137-149` · key lines: 139, 146, 147

```bash
deprepo() {
    newrepo "$1" packages/shared packages/api
    jq '. + {dependencies: {"pkg-shared": "workspace:*"}}' "$1/packages/api/package.json" >"$T/api.json" && mv "$T/api.json" "$1/packages/api/package.json"
    git -C "$1" -c user.email=t@t -c user.name=t commit -q -a --amend --no-edit
    git -C "$1" update-ref refs/remotes/origin/main HEAD
}
deprepo "$D"
deprepo "$F"
# The root of «rootall» has a "check" script and no workspaces.
newrepo "$R"
jq '. + {scripts: {check: "true"}}' "$R/package.json" >"$T/rootall-root.json" && mv "$T/rootall-root.json" "$R/package.json"
git -C "$R" -c user.email=t@t -c user.name=t commit -q -a --amend --no-edit
git -C "$R" update-ref refs/remotes/origin/main HEAD
```

- Что делает: `deprepo` даёт репозиторий, где `packages/api` зависит от `pkg-shared`, и переносит `origin/main` на
  этот commit; `rootall` — корень со скриптом `check` и без workspace-ов. Записи `d`, `f`, `r` в registry ниже; у `r`
  — `root_if: "\\.ts$"` и `workspace: {}`.
- Почему здесь: Ticket просит свои репозитории рядом с остальными `newrepo` и свои записи в registry, существующие не
  меняя; приём с `--amend` и `update-ref` взят у репозитория `edge`, как Ticket и называет.
- Без него: ни в одном репозитории test-а нет зависимости между пакетами и корня с `root_if`, который идёт и на Windows.
- Требование: [Что делаем](../issues/03-scope-gate-зависимый-пакет-его-fingerprint-и-корневые-скрипты-при-gate-scope-all.md#что-делаем)
- Риски и пробелы test-ов: два репозитория `d` и `f` вместо одного, чтобы cache test-а H3 не влиял на test H4.

## 3. Зависимый пакет в scope и его fingerprint

Code: `harness/hooks/tests/gate-scope.test.sh:301-318` · key lines: 303, 315, 316

```bash
echo 'export const more = 1' >>"$D/packages/shared/mod.ts"
gate "$D"
scoped "an edit in packages/shared alone: packages/api, which depends on it, is in the scope too" packages/shared packages/api
if [[ "$scope" == *"added as dependents: packages/api (from packages/shared)"* ]]; then ok "an edit in packages/shared alone: the scope line says packages/api was added as its dependent"
else bad "an edit in packages/shared alone: packages/api is not named as its dependent: $scope"; fi

# Green under GATE_SCOPE=all, then an uncommitted edit in shared: the fingerprint of api covers
# shared, so the script of api runs again instead of coming from the cache. The check reads the
# green line, not npm.log: on Windows the fake npm writes no log.
out="$(cd "$F" && GATE_SCOPE=all node "$GATE" fast </dev/null 2>&1)"; rc=$?
first="$(green_line)"
echo 'export const more = 1' >>"$F/packages/shared/mod.ts"
out="$(cd "$F" && GATE_SCOPE=all node "$GATE" fast </dev/null 2>&1)"; rc=$?
second="$(green_line)"
fresh="${second%% (cache*}"
if [ -n "$first" ] && [ "$rc" -eq 0 ] && [ -n "$second" ] && [[ "$fresh" == *" f/packages/api:check"* ]] && [[ "$fresh" == *" f/packages/shared:check"* ]]; then
    ok "GATE_SCOPE=all, an uncommitted edit in packages/shared after a green run: the script of packages/api runs again, not from the cache"
else bad "GATE_SCOPE=all, an edit in packages/shared after a green run: first green «${first}», then rc=$rc, «${second}», out: ${out:0:600}"; fi
```

- Что делает: первая часть требует `packages/api` в строке scope и в списке «added as dependents»; вторая сравнивает
  строку green до `(cache:` — там названы только скрипты, которые реально запустились.
- Почему здесь: Ticket требует проверку по строке gate, а не по `npm.log`, потому что stub npm на Windows его не пишет.
- Без него: mutant H3 (`from.length > 1`, `gate-resolve.mjs:211`) и mutant H4 (fingerprint = `[dir]`,
  `gate-resolve.mjs:235`) выживают.
- Требование: [Готово, когда, п. 1–2](../issues/03-scope-gate-зависимый-пакет-его-fingerprint-и-корневые-скрипты-при-gate-scope-all.md#готово-когда)
- Риски и пробелы test-ов: транзитивная зависимость (пакет через пакет) не проверяется; закоммиченная правка в
  `shared` меняет HEAD, а с ним fingerprint всех пакетов, так что cache проверен только для незакоммиченной.

## 4. Корневой скрипт при `GATE_SCOPE=all`

Code: `harness/hooks/tests/gate-scope.test.sh:322-326` · key lines: 324

```bash
printf 'notes\n' >"$R/notes.md"
out="$(cd "$R" && GATE_SCOPE=all node "$GATE" fast </dev/null 2>&1)"; rc=$?
if [ "$rc" -eq 0 ] && [ "$(green_line)" = "[gate] green (fast): r/.:check" ]; then
    ok "GATE_SCOPE=all with only notes.md changed and root_if on .ts: the root script runs"
else bad "GATE_SCOPE=all with only notes.md changed and root_if on .ts: rc=$rc, out: ${out:0:600}"; fi
```

- Что делает: меняется только `notes.md`, `root_if` смотрит на `.ts`, и всё же с `GATE_SCOPE=all` строка green должна
  назвать корневой `check`.
- Почему здесь: Ticket объясняет: wave-gate запускает каждый run как `GATE_SCOPE=all gate full`, и набор PR только с
  документами иначе получает «nothing ran».
- Без него: mutant M1 (убрано `ALL ||`, `gate-resolve.mjs:112`) выживает: gate печатает scope `none` и «nothing ran».
- Требование: [Готово, когда, п. 3](../issues/03-scope-gate-зависимый-пакет-его-fingerprint-и-корневые-скрипты-при-gate-scope-all.md#готово-когда)
- Риски и пробелы test-ов: проверен профиль fast; full идёт той же строкой `rootApplies`.

## 5. Как проверено

- Без mutant-ов: `bash harness/hooks/tests/gate-scope.test.sh` — exit 0, 34 passed, 0 failed.
- Mutant H3: та же команда — exit 1, 2 failed (оба test-а зависимого пакета).
- Mutant H4: exit 1, 1 failed — строка green называет `f/packages/api:check` после `(cache:`.
- Mutant M1: exit 1, 1 failed — scope `none`, корневой скрипт не запущен.
- `pnpm typecheck`, `pnpm lint` — exit 0.

## Проверить себя

1. Почему test fingerprint-а смотрит на часть строки green до `(cache:`, а не на всю строку?
   Ответ: скрипт из cache тоже назван в строке green, но после `(cache:`; запущенные заново стоят до неё.
   Строки: `harness/hooks/tests/gate-scope.test.sh:314-316`
2. Почему без `ALL ||` набор PR только с документами не получил бы прогона корневых скриптов?
   Ответ: `root_if` на `.ts` не совпадает с `notes.md`, план остаётся пустым, и gate отвечает «nothing ran».
   Строки: `harness/hooks/tests/gate-scope.test.sh:322-324`
