# Code story — mutation-2026-12-13-r8 06: silent-check видит переименование и большой untracked-файл

Kind: pr · Epic: mutation-2026-12-13-r8 · Ticket: 06 · PR: - · Language: ru

## 1. Что было не так

`harness/bin/silent-check` в проекте Silent mode ищет следы workflow (номера Ticket-ов, `<epic>/<NN>`, ADR, `.scratch`,
`HANDOFF`) в тексте, в diff-е и в untracked-файлах. Mutation testing нашёл два выживших mutant-а: M3 сужает фильтр
имён diff-а до добавленных файлов, и переименование `notes.md` в `HANDOFF.md` проходит проверку; M4 снижает порог
размера untracked-файла до 256 байт, и след внутри обычного файла не находится. Test-ы оставались зелёными: раздел 3
проверял индекс только с новыми файлами и не вызывал `--untracked`.

- Требование: [Что происходит](../issues/06-silent-check-видит-переименование-и-большой-untracked-файл.md#что-происходит)

## 2. Имена переименованных файлов в diff-е

Code: `harness/bin/silent-check:214-216` · key lines: 215

```js
        patch = git(["diff", "--no-color", "--no-ext-diff", "-U0", ...args])
        names = git(["diff", "--name-only", "--diff-filter=ACR", ...args])
    } catch (e) {
```

- Что делает: берёт имена добавленных (`A`), скопированных (`C`) и переименованных (`R`) файлов diff-а; их проверяют
  те же правила следов, что и добавленные строки. Код не менялся: новые test-ы на нём зелёные.
- Почему здесь: Ticket называет эту строку местом выжившего mutant-а M3.
- Без него: переименование без правки содержимого не даёт ни одной добавленной строки, и его новое имя не видит
  никто — след уходит в commit проекта, который просил его не показывать.
- Требование: [Что происходит](../issues/06-silent-check-видит-переименование-и-большой-untracked-файл.md#что-происходит)
- Риски и пробелы test-ов: копирование (`C`) отдельного test-а не получило; Ticket его не просит.

## 3. Порог размера untracked-файла

Code: `harness/bin/silent-check:192-198` · key lines: 195

```js
        for (const f of list) {
            try {
                const p = path.join(dir, f)
                if (fs.statSync(p).size > 1 << 20) continue
                const text = fs.readFileSync(p, "utf8")
                if (text.includes("\0")) continue // binary
                text.split(/\r?\n/).forEach((t, i) => lines.push([`${f}:${i + 1}`, t]))
```

- Что делает: пропускает untracked-файл больше 1 MiB и бинарный файл, а строки остальных отдаёт поиску с номером
  строки. Код не менялся.
- Почему здесь: Ticket называет строку 195 местом выжившего mutant-а M4; почему порог именно 1 MiB — not recorded.
- Без него: при меньшем пороге обычный текстовый файл не читается, и след в нём проходит.
- Требование: [Что происходит](../issues/06-silent-check-видит-переименование-и-большой-untracked-файл.md#что-происходит)
- Риски и пробелы test-ов: граница ровно в 1 MiB и пропуск бинарного файла по-прежнему без своего test-а.

## 4. Новые test-ы раздела 3

Code: `harness/bin/tests/silent-mode.test.sh:165-183` · key lines: 167, 171, 177, 181

```bash
# A rename with the content unchanged adds no line: only the file names of the diff carry its new name.
echo 'Plain notes about the release' >"$R/notes.md"; git -C "$R" add notes.md && git -C "$R" commit -q -m "add notes"
git -C "$R" mv notes.md HANDOFF.md
out="$("$SC" -C "$R" --cached 2>&1)"; rc=$?
[ "$rc" -eq 1 ] && [[ "$out" == *'index file names HANDOFF.md: HANDOFF'* ]] \
    && ok "silent-check finds a trace in the new name of a renamed file" || bad "silent-check rename to HANDOFF.md: exit $rc, out: ${out:0:300}"
mkdir -p "$R/checkout-flow"; git -C "$R" mv HANDOFF.md checkout-flow/03.md
out="$("$SC" -C "$R" --cached 2>&1)"; rc=$?
[ "$rc" -eq 1 ] && [[ "$out" == *'index file names checkout-flow/03.md: epic/NN "checkout-flow/03"'* ]] \
    && ok "silent-check finds <epic>/<NN> in the new name of a renamed file" || bad "silent-check rename to checkout-flow/03.md: exit $rc, out: ${out:0:300}"
git -C "$R" reset -q --hard HEAD~1; rm -rf "$R/checkout-flow"
# An untracked file of about 2 KB is read whole: a trace in its middle is found.
{ for i in $(seq 1 30); do echo "plain line $i of the release notes for the next build"; done
  echo "Ticket 05"
  for i in $(seq 31 40); do echo "plain line $i of the release notes for the next build"; done; } >"$R/notes.txt"
out="$("$SC" -C "$R" --untracked 2>&1)"; rc=$?
[ "$rc" -eq 1 ] && [[ "$out" == *'untracked notes.txt:31: ticket number'* ]] && [ "$(wc -c <"$R/notes.txt")" -gt 2000 ] \
    && ok "silent-check --untracked reads an untracked file of about 2 KB" || bad "silent-check --untracked 2 KB: exit $rc, out: ${out:0:300}"
rm -f "$R/notes.txt"
```

- Что делает: коммитит `notes.md` с чистым текстом и переименовывает его сначала в `HANDOFF.md`, потом в
  `checkout-flow/03.md`; оба раза `--cached` должен дать exit 1 и назвать новое имя. Затем кладёт untracked
  `notes.txt` больше 2000 байт с `Ticket 05` в строке 31 и требует от `--untracked` exit 1 со ссылкой на эту строку.
  После каждого случая репозиторий возвращается в прежнее состояние.
- Почему здесь: Ticket просит test-ы в разделе 3 после уборки за проверкой `--diff <rev>`. Имена выбраны так, чтобы
  в diff-е они были следом: голое имя Epic-а там не след, а `<epic>/<NN>` с `/` и `HANDOFF` — след.
- Без него: оба сужения кода проходят незамеченными.
- Требование: [Готово, когда](../issues/06-silent-check-видит-переименование-и-большой-untracked-файл.md#готово-когда)
- Риски и пробелы test-ов: test переименования опирается на обнаружение переименований в `git diff`, которое
  включено по умолчанию; с `diff.renames=false` в конфигурации git оно дало бы `A` и `D`, и test не отличил бы
  mutant M3.

## 5. Как проверено

- Без mutant-а: `bash harness/bin/tests/silent-mode.test.sh` — exit 0, 104 passed, 0 failed.
- Mutant M3 (`--diff-filter=ACR` → `--diff-filter=A`): та же команда — exit 1, красные оба test-а переименования.
- Mutant M4 (`1 << 20` → `1 << 8`): та же команда — exit 1, красный только test 2 KB-файла.
- `bash harness/bin/tests/plugin-neutral.test.sh` — exit 0; `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.

## Проверить себя

1. Почему для переименования мало проверять добавленные строки diff-а?
   Ответ: переименование без правки содержимого не даёт ни одной добавленной строки; новое имя есть только в списке
   имён, который фильтр `ACR` включает, а фильтр `A` теряет.
   Строки: `harness/bin/silent-check:215`, `harness/bin/tests/silent-mode.test.sh:167`
2. Почему test-файл должен быть больше 256 байт, а не просто содержать след?
   Ответ: mutant M4 пропускает файлы больше 256 байт; маленький файл читался бы и с mutant-ом, и test его не отличил бы.
   Строки: `harness/bin/silent-check:195`, `harness/bin/tests/silent-mode.test.sh:181`
