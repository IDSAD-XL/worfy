# Code story — mutation-2026-12-13-r4 05: preflight: устаревший main, дубликат ADR в Full mode, номер migration ветки

Kind: pr · Epic: mutation-2026-12-13-r4 · Ticket: 05 · PR: - · Language: ru

## 1. Что было не так

Скрипт Harness `harness/bin/preflight` перед работой Session печатает вердикт `GO` или `BLOCKED: <причины>`. Три его
проверки не держал ни один test: mutation testing убрал блок «работа на устаревшем main» (H5), убрал блок «дубликат
номера ADR на базе в Full mode» (H6) и заменил `brMax >= next` на `brMax > next` в проверке номера migration (M9) —
`harness/bin/tests/preflight.test.sh` остался зелёным все три раза.

- Требование: [Что происходит](../issues/05-preflight-устаревший-main-дубликат-adr-в-full-mode-номер-migration-ветки.md#что-происходит)

## 2. Устаревший main: блок на main, предупреждение на другой ветке

Code: `harness/bin/tests/preflight.test.sh:275-290` · key lines: 284, 287, 289

```bash
# A stale main: a second clone pushes a commit after the first clone, the first fetches it, and the session works on
# main itself -> BLOCKED: working on a stale main (behind by 1), exit 1. The same tree on another branch: only a warning, GO.
git init -q --bare -b main "$T/stale-origin.git"
git clone -q "$T/stale-origin.git" "$T/stale-seed" 2>/dev/null
git -C "$T/stale-seed" commit -q --allow-empty -m first && git -C "$T/stale-seed" push -q origin main 2>/dev/null
git clone -q "$T/stale-origin.git" "$T/stale" 2>/dev/null
git -C "$T/stale-seed" commit -q --allow-empty -m "pushed after the clone" && git -C "$T/stale-seed" push -q origin main 2>/dev/null
git -C "$T/stale" fetch -q origin
out="$(cd "$T/stale" && CLAUDE_GATE_CONFIG="$T/j.json" CLAUDE_SESSION_ID= node "$PF" --no-fetch 2>&1)"; rc=$?
[ "$rc" -eq 1 ] && [ "$(printf '%s\n' "$out" | tail -n 1)" = "BLOCKED: working on a stale main (behind by 1)" ] \
    && ok "on main one commit behind origin/main -> BLOCKED: working on a stale main (behind by 1), exit 1" \
    || bad "stale main: exit $rc, out: ${out:0:600}"
git -C "$T/stale" checkout -q -b work
out="$(cd "$T/stale" && CLAUDE_GATE_CONFIG="$T/j.json" CLAUDE_SESSION_ID= node "$PF" --no-fetch 2>&1)"; rc=$?
[ "$rc" -eq 0 ] && [ "$(printf '%s\n' "$out" | tail -n 1)" = GO ] && [[ "$out" == *"! main is behind origin/main by 1 — "* ]] \
    && ok "a stale main while working on another branch -> a warning, GO" || bad "stale main, other branch: exit $rc, out: ${out:0:600}"
```

- Что делает: строит репозиторий, у которого локальный main на один commit позади `origin/main` (второй clone пушит
  после первого, первый делает `git fetch`), и запускает preflight на самой ветке main: ждёт exit 1 и последнюю строку
  ровно `BLOCKED: working on a stale main (behind by 1)`. Потом то же дерево на ветке `work`: только предупреждение и GO.
- Почему здесь: Ticket просит test рядом с проектом `reg` или в своей копии; отдельный репозиторий взят, чтобы не
  менять состояние `reg`, на котором стоят остальные случаи. Контрольный случай на ветке `work` в Ticket-е не назван:
  он держит условие `BRANCH === MAIN`, без него блок мог бы срабатывать на любой ветке.
- Без него: Session на устаревшем main получает GO и строит работу на старом коде; конфликты всплывают только при merge.
- Требование: [Что делаем, п. 1](../issues/05-preflight-устаревший-main-дубликат-adr-в-full-mode-номер-migration-ветки.md#что-делаем)
- Риски и пробелы test-ов: подсказка после `—` (какой командой догнать main) проверена только по префиксу; ветка
  «main разошёлся с базой» (ahead и behind сразу) этим test-ом не проверена.

## 3. Дубликат ADR на базе и номер migration, взятый веткой

Code: `harness/bin/tests/preflight.test.sh:291-313` · key lines: 298, 302, 307, 311

```bash
# Numbers: origin/main holds two ADR files 0005 and a journal ending at idx 2; the branch origin/feat/m took idx 3, the
# next number the local journal (idx 2) would give. The duplicate ADR on the base -> BLOCKED: duplicate ADR 0005 on
# origin/main, exit 1; the migration number -> a warning naming the branch, though no file on origin/main has it.
N="$T/num"
git init -q --bare -b main "$T/num-origin.git"
git init -q -b main "$N"
mkdir -p "$N/docs/adr" "$N/drizzle/meta"
touch "$N/docs/adr/0005-a.md" "$N/docs/adr/0005-b.md"
printf '{"entries":[{"idx":0},{"idx":1},{"idx":2}]}\n' >"$N/drizzle/meta/_journal.json"
git -C "$N" add -A && git -C "$N" commit -q -m init && git -C "$N" remote add origin "$T/num-origin.git" && git -C "$N" push -q origin main
git -C "$N" checkout -q -b feat/m
printf '{"entries":[{"idx":0},{"idx":1},{"idx":2},{"idx":3}]}\n' >"$N/drizzle/meta/_journal.json"
git -C "$N" commit -q -am "migration 3" && git -C "$N" push -q origin feat/m
git -C "$N" checkout -q -b work main && git -C "$N" branch -q -D feat/m && git -C "$N" fetch -q origin
out="$(cd "$N" && CLAUDE_GATE_CONFIG="$T/j.json" CLAUDE_SESSION_ID= node "$PF" --no-fetch 2>&1)"; rc=$?
printf '%s\n' "$out" >"$T/num.out"
[ "$rc" -eq 1 ] && [[ "$(tail -n 1 "$T/num.out")" == "BLOCKED: duplicate ADR 0005 on origin/main"* ]] \
    && ok "full mode: two ADR files 0005 on origin/main -> BLOCKED: duplicate ADR 0005 on origin/main, exit 1" \
    || bad "full-mode ADR dup: exit $rc, out: $(cat "$T/num.out")"
grep -qxF 'migrations: last 0002 on origin/main, 0003 in origin/feat/m, locally 0002 → next locally 0003' "$T/num.out" \
    && grep -qxF '! migration number 0003 taken in origin/feat/m — a rebase will not free it: wait for origin/feat/m to merge or agree on the number' "$T/num.out" \
    && ok "migrations: the next local number is exactly the one a branch took -> a warning naming the branch" \
    || bad "migration taken in a branch: $(grep migration "$T/num.out")"
```

- Что делает: один репозиторий Full mode, где на `origin/main` два файла ADR с номером 0005 и journal до idx 2, а ветка
  `origin/feat/m` дописала idx 3. Локальная ветка `feat/m` удалена, поэтому номер в строке приписан `origin/feat/m`.
  Один прогон preflight проверяет две вещи: последняя строка начинается с `BLOCKED: duplicate ADR 0005 on origin/main`,
  и есть строка `! migration number 0003 taken in origin/feat/m — …`.
- Почему здесь: Ticket просит оба случая рядом с разделом 4h, который уже собирает проект Full mode с ADR и journal.
  Ветка взяла ровно следующий номер (3 при локальном 2) — это граница `>=`, на которой выживал mutant M9; на `origin/main`
  номера 3 нет, так что предупреждение может прийти только из проверки веток.
- Без него: дубликат номера ADR на базе проходит с GO; ветка, взявшая ровно следующий номер migration, не даёт
  предупреждения, и после merge одна из двух migration с этим номером молча не применяется.
- Требование: [Что делаем, п. 2 и 3](../issues/05-preflight-устаревший-main-дубликат-adr-в-full-mode-номер-migration-ветки.md#что-делаем)
- Риски и пробелы test-ов: дубликат ADR в Full mode проверен только на базе; дубликат внутри одной ветки (не базы) этот
  test не трогает.

## 4. Что проверяет новый test в коде

Code: `harness/bin/preflight:729-737` · key lines: 733

```js
    if (mainLast && Number(mainLast) >= next) {
        taken = `${fmt4(mainLast)} taken on ${BASE}`
        hint = `first rebase onto a fresh ${MAIN}, then ${MIG_GEN || "generate the migration"}`
    }
    if (brMax >= next) {
        taken = taken ? `${taken}, ${fmt4(brMax)} in ${brName}` : `${fmt4(brMax)} taken in ${brName}`
        hint = `${hint ? hint + " · " : ""}a rebase will not free it: wait for ${brName} to merge or agree on the number`
    }
    if (taken) warn(`migration number ${taken} — ${hint}`)
```

- Что делает: сравнивает высший номер migration в ветках со следующим локальным; номер, равный следующему, уже занят.
  Код не менялся: новый test на нём зелёный.
- Почему здесь: Ticket называет строку `:733` местом выжившего mutant-а M9.
- Без него: ветка, взявшая ровно следующий номер migration, проходит без предупреждения.
- Требование: [Готово, когда, п. 1](../issues/05-preflight-устаревший-main-дубликат-adr-в-full-mode-номер-migration-ветки.md#готово-когда)
- Риски и пробелы test-ов: строка, где номер занят и на базе, и в ветке сразу (обе подсказки через ` · `), новым test-ом
  не проверена.

## 5. Как проверено

- `bash harness/bin/tests/preflight.test.sh` без mutant-а — exit 0, 58 passed.
- Mutant H5 (убран `block(working on a stale main …)`) — exit 1; H6 (убран `block(duplicate ADR … on …)`) — exit 1;
  M9 (`brMax >= next` → `brMax > next`) — exit 1; дополнительный `if (BRANCH === MAIN)` → `if (true)` — exit 1.
  Каждый снят `git checkout -- harness/bin/preflight`.
- `bash harness/bin/tests/harness-home.test.sh` — exit 0; `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.

## Проверить себя

1. Зачем test запускает preflight второй раз на ветке `work`, если Ticket просит только случай на main?
   Ответ: без него блок держится только на тексте строки; mutant, который блокирует на любой ветке (`if (true)`),
   остался бы зелёным. Случай на `work` требует GO при том же устаревшем main.
   Строки: `harness/bin/tests/preflight.test.sh:287-290`
2. Почему ветка `feat/m` берёт idx 3, а не, например, 5?
   Ответ: локальный journal кончается на 2, следующий номер 3; только равенство `brMax == next` отличает `>=` от `>`,
   поэтому именно 3 убивает mutant M9.
   Строки: `harness/bin/tests/preflight.test.sh:302`, `harness/bin/preflight:733`
