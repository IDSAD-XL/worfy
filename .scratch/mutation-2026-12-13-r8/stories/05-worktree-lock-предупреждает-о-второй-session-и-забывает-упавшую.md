# Code story — mutation-2026-12-13-r8 05: worktree-lock предупреждает о второй Session и забывает упавшую

Kind: pr · Epic: mutation-2026-12-13-r8 · Ticket: 05 · PR: - · Language: ru

## 1. Что было не так

`harness/bin/worktree-lock` ведёт registry Session-ов каждого рабочего дерева и через hook-и SessionStart (`claim`) и
Stop (`beat`) предупреждает, когда в одном дереве работают две Session. Единственный test-файл скрипта проверял prune
и поле `root`, но не текст, который `claim` и `beat` пишут в stdout. Mutation testing нашёл три выживших mutant-а:
H6 (`describe` молчит при одной другой Session), M2 (`beat` не сообщает о Session, пришедшей позже) и M7 (запись
упавшей Session живёт без TTL).

- Требование: [Что происходит](../issues/05-worktree-lock-предупреждает-о-второй-session-и-забывает-упавшую.md#что-происходит)

## 2. Правила, которые охраняют новые test-ы

Code: `harness/bin/worktree-lock:339-341` · key lines: 341

```js
    const describe = (all) => {
        const others = Object.entries(all).filter(([id]) => id !== me)
        if (!others.length) return null
```

- Что делает: `describe` молчит только когда в дереве нет ни одной другой живой Session; уже одна другая даёт текст
  предупреждения. Рядом действуют ещё два правила: `beat` говорит, когда отпечаток набора других Session (`told`)
  изменился (`:431`), а `sane` считает запись живой не дольше `TTL_MS` после `seen` (`:245`). Код не менялся: новые
  test-ы на нём зелёные.
- Почему здесь: Ticket называет строки `:341`, `:431` и `:245` местами выживших mutant-ов H6, M2 и M7.
- Без него: вторая Session в дереве не узнаёт о первой, и обе правят одни файлы; последнее изменение затирает
  предыдущее.
- Требование: [Что происходит](../issues/05-worktree-lock-предупреждает-о-второй-session-и-забывает-упавшую.md#что-происходит)
- Риски и пробелы test-ов: текст для трёх и более Session (обрезка списка до трёх) по-прежнему без test-а; Ticket
  его не просит.

## 3. Вторая Session получает предупреждение о первой

Code: `harness/bin/tests/worktree-lock-prune.test.sh:229-235` · key lines: 232, 235

```bash
H="$T/c6b"; A="$T/c6b-trees/a"
tree "$A"
outA="$(claim "$H" "$A" aaaa1111-first 2>&1)"
outB="$(claim "$H" "$A" bbbb2222-second 2>&1)"
check "the first session in a tree: claim prints nothing" [ -z "$outA" ]
check "a second session in the same tree: claim warns 'held by session' about the first" \
    holds '[ "${outB#*held by session aaaa1111}" != "$outB" ]'
```

- Что делает: две Session по очереди делают `claim` в одном дереве со своим временным `HARNESS_HOME`; первая молчит,
  вторая получает «held by session» с коротким id первой.
- Почему здесь: Ticket просит новый раздел перед разделом 7 этого файла, с его helper-ами `claim` и `tree`.
- Без него: mutant H6 (`others.length < 2`) проходит незамеченным.
- Требование: [Готово, когда, п. 1](../issues/05-worktree-lock-предупреждает-о-второй-session-и-забывает-упавшую.md#готово-когда)
- Риски и пробелы test-ов: проверяется подстрока текста, а не JSON hook-а целиком.

## 4. beat называет Session, пришедшую позже

Code: `harness/bin/tests/worktree-lock-prune.test.sh:237-245` · key lines: 240, 242, 245

```bash
H="$T/c6c"; A="$T/c6c-trees/a"
tree "$A"
beatA() { (cd "$A" && printf '{"session_id":"%s","cwd":"%s"}' aaaa1111-first "$A" | wl "$H" beat); }
out1="$(beatA 2>&1)"
claim "$H" "$A" bbbb2222-second >/dev/null 2>&1
out2="$(beatA 2>&1)"
check "beat of a session alone in its tree prints nothing" [ -z "$out1" ]
check "a session told of no one: its next beat names the session that came after it, 'are here too'" \
    holds '[ "${out2#*bbbb2222}" != "$out2" ] && [ "${out2#*are here too}" != "$out2" ]'
```

- Что делает: первый `beat` Session A создаёт её запись с `told` `""`; потом приходит Session B; второй `beat` A
  должен назвать B и сказать «are here too» — A держит дерево, потому что пришла раньше.
- Почему здесь: Ticket описывает именно этот порядок: `told` уже записан, поэтому `prev === undefined` ложно и
  говорить заставляет только сравнение `prev !== ids`.
- Без него: mutant M2 (убрано `|| prev !== ids`) проходит незамеченным.
- Требование: [Готово, когда, п. 2](../issues/05-worktree-lock-предупреждает-о-второй-session-и-забывает-упавшую.md#готово-когда)
- Риски и пробелы test-ов: случай «набор не изменился — `beat` молчит» без своего test-а; Ticket его не просит.

## 5. Запись упавшей Session старше TTL никого не предупреждает

Code: `harness/bin/tests/worktree-lock-prune.test.sh:247-255` · key lines: 250, 254, 255

```bash
H="$T/c6d"; REG="$H/worktree-sessions"; A="$T/c6d-trees/a"
tree "$A"; mkdir -p "$REG"
top="$(git -C "$A" rev-parse --show-toplevel)"
old="$(node -e 'process.stdout.write(String(Date.now() - 7200000))')"   # two hours ago, past the 60 min TTL
printf '{"aaaa1111-crashed":{"started":%s,"seen":%s,"cwd":"%s","root":"%s","branch":"main"}}\n' \
    "$old" "$old" "$top" "$top" >"$REG/$(slug "$top").json"
out="$(claim "$H" "$A" bbbb2222-second 2>&1)"
check "an entry last seen two hours ago (a crashed session): the next claim prints nothing" [ -z "$out" ]
check "that claim read the same registry file (no second file under another name)" [ "$(json_files "$REG")" = 1 ]
```

- Что делает: кладёт в файл registry дерева запись с `started` и `seen` два часа назад (TTL — 60 минут, `wl` снимает
  `WORKTREE_LOCK_TTL_MIN`); `claim` новой Session должен промолчать. Последняя проверка требует, чтобы файл в
  registry остался один: если бы имя файла в test-е разошлось с тем, что пишет скрипт, `claim` создал бы второй файл,
  и test прошёл бы впустую.
- Почему здесь: Ticket просит время, вычисленное в test-е, а не 1000, как в случаях prune; имя файла строит helper
  `slug` из корня дерева, который печатает git.
- Без него: mutant M7 (убрано `now - e.seen <= TTL_MS`) проходит незамеченным.
- Требование: [Готово, когда, п. 3](../issues/05-worktree-lock-предупреждает-о-второй-session-и-забывает-упавшую.md#готово-когда)
- Риски и пробелы test-ов: граница TTL (запись ровно 60 минут назад) не проверяется.

## 6. Как проверено

- Без mutant-а: `bash harness/bin/tests/worktree-lock-prune.test.sh` — exit 0, 42 passed, 0 failed.
- Mutant H6: та же команда — exit 1, красные test-ы `claim` второй Session и второго `beat`.
- Mutant M2: exit 1, красный только test второго `beat`.
- Mutant M7: exit 1, красный только test записи упавшей Session.
- `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.

## Проверить себя

1. Почему в test-е `beat` Session A вызывается дважды, а не один раз после `claim` B?
   Ответ: первый `beat` записывает `told` `""`; без него второй `beat` видел бы `prev === undefined` и говорил бы и с
   mutant-ом M2, так что test не отличил бы его от правильного кода.
   Строки: `harness/bin/worktree-lock:431`, `harness/bin/tests/worktree-lock-prune.test.sh:240-242`
2. Зачем в случае упавшей Session проверка, что файл registry один?
   Ответ: пустой stdout получился бы и тогда, когда `claim` не прочёл подложенную запись (другое имя файла); один файл
   доказывает, что `claim` читал и переписал именно его.
   Строки: `harness/bin/tests/worktree-lock-prune.test.sh:251-255`
