# Code story — mutation-2026-12-13-r4 17: Первые test-ы логики epic-board

Kind: pr · Epic: mutation-2026-12-13-r4 · Ticket: 17 · PR: - · Language: ru

## 1. Что было не так

Скрипт Harness `harness/bin/epic-board` строит HTML страницу всех Epic-ов и Ticket-ов: main — база, живые невлитые
ветки — отметки на Ticket-ах. Своего test-файла у него не было: его запускали только `silent-mode.test.sh` и
`harness-home.test.sh`, и логику страницы они не проверяли. Mutation testing нашёл три выживших mutant-а: blocker с
номером, которого нет в Epic-е, считался done (`:197`); Epic показывался `closed` при одном done Ticket-е (`:229`);
влитые в main ветки давали отметки «… in branch <ветка>» (`:55`).

- Требование: [Что происходит](../issues/17-первые-test-ы-логики-epic-board.md#что-происходит)

## 2. Fixture: три Epic-а и две ветки

Code: `harness/bin/tests/epic-board.test.sh:47-70` · key lines: 54, 64, 65, 68

```bash
# --- fixture ---------------------------------------------------------------------------
# half:  01 done, 02 open and blocked by 09, a number the epic does not have.
# whole: 01 and 02 done.
# marks: two open tickets; merged-br changes 01 and is merged into main, then main changes 01 again;
#        live-br changes 02 and is not merged.
git init -q -b main "$R"
tk half  01-first.md  'Half first'   done '—'
tk half  02-second.md 'Half second'  open '09'
tk whole 01-first.md  'Whole first'  done '—'
tk whole 02-second.md 'Whole second' done '—'
tk marks 01-first.md  'Marks first'  open '—'
tk marks 02-second.md 'Marks second' open '—'
g add -A && g commit -q -m init
g checkout -q -b merged-br
tk marks 01-first.md 'Marks first' 'claimed 2026-01-02T10:00Z' '—'
g commit -q -am 'merged-br: claim marks 01'
g checkout -q main
g merge -q --no-ff -m 'merge merged-br' merged-br
tk marks 01-first.md 'Marks first' done '—'
g commit -q -am 'main: marks 01 done'
g checkout -q -b live-br
tk marks 02-second.md 'Marks second' 'claimed 2026-01-03T10:00Z' '—'
g commit -q -am 'live-br: claim marks 02'
g checkout -q main
```

- Что делает: строит временный репозиторий с `.scratch/<epic>/issues/` на main. В Epic-е `half` Ticket 02 ждёт
  blocker 09, которого нет. `whole` — оба Ticket-а done. Ветка `merged-br` влита в main, после чего main сменил
  статус Ticket-а 01 на done, так что в `merged-br` статус отличается от main. `live-br` не влита.
- Почему здесь: Ticket просит именно такой fixture в разделе «Что делаем», пункты 1–3; окружение (временные `HOME`,
  `HARNESS_HOME`, свой registry и profile Full mode) — по образцу `silent-mode.test.sh`, как Ticket и называет.
- Без него: влитая ветка с тем же статусом, что и у main, не дала бы отметки и при mutant-е `:55`, и test его бы не
  поймал; поэтому main меняет статус Ticket-а 01 уже после merge.
- Требование: [Что делаем](../issues/17-первые-test-ы-логики-epic-board.md#что-делаем)
- Риски и пробелы test-ов: фильтр по давности (`--days`) не проверен: все commit-ы fixture-а свежие.

## 3. Проверки по HTML одного Epic-а и одной строки Ticket-а

Code: `harness/bin/tests/epic-board.test.sh:89-109` · key lines: 91, 97, 100, 105, 108

```bash
# --- 1. a blocker the epic does not have keeps the ticket blocked ---------------------------
row="$(block half 02)"
if [[ "$row" == *'blocker 09 not found'* ]] && [[ "$row" == *'data-ready="0"'* ]] && [[ "$row" != *'unblocked'* ]]; then
    ok "a blocker number the epic does not have: \"blocker 09 not found\", data-ready=\"0\""
else bad "unknown blocker: row: ${row:0:400}"; fi

# --- 2. an epic is closed only when all its tickets are done --------------------------------
ep="$(block half)"
[[ "$ep" == *'<span class="stage">/implement</span>'* ]] && ok "one done ticket of two: the epic is /implement, not closed" \
    || bad "half done epic: ${ep:0:300}"
ep="$(block whole)"
[[ "$ep" == *'<span class="stage">closed</span>'* ]] && ok "every ticket done: the epic is closed" \
    || bad "all done epic: ${ep:0:300}"

# --- 3. marks come only from branches not merged into main ----------------------------------
row="$(block marks 01)"
[ -n "$row" ] && [[ "$row" != *'in branch merged-br'* ]] && ok "a branch merged into main gives no mark, though its status differs from main" \
    || bad "merged branch mark: row: ${row:0:400}"
row="$(block marks 02)"
[[ "$row" == *'in progress in branch live-br'* ]] && ok "a live branch not merged into main gives its mark" \
    || bad "live branch mark: row: ${row:0:400}"
```

- Что делает: `block` вырезает из страницы HTML одного Epic-а или одной строки Ticket-а, и каждая проверка смотрит
  только туда. Строка `half/02` должна нести `blocker 09 not found` и `data-ready="0"`; стадия `half` — `/implement`,
  `whole` — `closed`; у `marks/01` нет отметки `merged-br`, у `marks/02` есть `in progress in branch live-br`.
- Почему здесь: Ticket просит запуск `epic-board --no-open --out` и проверки `grep` по HTML; вырезка по Epic-у и строке
  нужна, потому что на странице несколько Ticket-ов с `data-ready="1"` и несколько стадий, и `grep` по всей странице
  не отличил бы нужный Ticket.
- Без него: каждый из трёх mutant-ов оставлял все test-ы зелёными.
- Требование: [Готово, когда, п. 1](../issues/17-первые-test-ы-логики-epic-board.md#готово-когда)
- Риски и пробелы test-ов: проверка `[ -n "$row" ]` в пункте 3 нужна, чтобы пропавшая строка Ticket-а не прошла как
  «отметки нет». Стадии `/to-tickets`, `/to-spec`, `/wayfinder` не проверены.

## 4. Как проверено

Команда `bash harness/bin/tests/epic-board.test.sh`, каждый mutant отдельно, снят `git checkout -- harness/bin/epic-board`.

- С mutant-ом в строке 197 (`if (st === null) {}`) — exit 1, красная проверка 1.
- С mutant-ом в строке 229 (`done >= 1`) — exit 1, красная проверка «one done ticket of two».
- С mutant-ом в строке 229, где `closed` не возвращается никогда, — exit 1, красная проверка «every ticket done».
- С mutant-ом в строке 55 (без `notMerged.has(b.name)`) — exit 1, красная проверка «a branch merged into main gives no mark».
- Без mutant-а — exit 0, 7 проверок. `bash harness/bin/tests/plugin-neutral.test.sh` — exit 0;
  `node scripts/vitest-electron.mjs test/contract/ci-workflow.test.ts test/contract/windows-tests-workflow.test.ts` — exit 0;
  `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.

## Проверить себя

1. Зачем main меняет статус Ticket-а 01 уже после merge ветки `merged-br`?
   Ответ: отметка появляется, только если статус в ветке отличается от main; без этого шага влитая ветка не дала бы
   отметки и при mutant-е, который берёт влитые ветки, и test его не поймал бы.
   Строки: `harness/bin/tests/epic-board.test.sh:64-66`
2. Почему проверка `data-ready="0"` идёт по строке Ticket-а, а не по всей странице?
   Ответ: у других Ticket-ов (`marks/02` в main открыт и без blocker-ов) на странице есть `data-ready="1"`, и поиск
   по всей странице не говорил бы ничего о Ticket-е `half/02`.
   Строки: `harness/bin/tests/epic-board.test.sh:90-91`
