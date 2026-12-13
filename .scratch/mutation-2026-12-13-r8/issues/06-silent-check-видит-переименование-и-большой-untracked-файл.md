# 06 — silent-check видит переименование и большой untracked-файл

Type: task
Status: done 2026-12-13T08:51Z
PR: #3027
Branch: mutation-2026-12-13-r8/06
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — MED», находки M3 и M4

Кто: агент. Глубина review — `low`.

## Что происходит

На коммите `a0102fac3` `harness/bin/silent-check` в проекте Silent mode (проект, где следы workflow — номера Ticket-ов,
`<epic>/<NN>`, ADR, `.scratch`, `HANDOFF` — не должны попадать в git и GitHub) ищет такие следы в тексте, в diff-е и в
untracked-файлах. Что считается следом, решает `harness/lib/workflow-traces.cjs`; в diff-е голое имя Epic-а следом
не считается (`:88`, `diff: false`), а `<epic>/<NN>` (`:87`), `ADR-<4 цифры>` (`:89`), `.scratch` (`:94`) и
`HANDOFF` (`:95`) — считаются.

- С `--cached` и `--diff <rev>` проверяются добавленные строки и имена файлов diff-а. Имена берёт
  `git diff --name-only --diff-filter=ACR` (`:215`): добавленные, скопированные и переименованные файлы.
  Переименование без правки содержимого не даёт ни одной добавленной строки, так что его новое имя проверяет только
  этот список (`:230`).
- С `--untracked` (`:89`) проверяются имена untracked-файлов и их строки (`:184`–`:204`). Файл больше 1 MiB
  пропускается (`:195`, `1 << 20`), бинарный тоже (`:197`).

Выжившие mutant-ы:

1. M3: `--diff-filter=ACR` → `--diff-filter=A` на `:215`. `git mv notes.md HANDOFF.md` проходит Silent check: след
   уходит в commit проекта, который просил его не показывать.
2. M4: порог `1 << 20` → `1 << 8` на `:195`. Untracked-файл больше 256 байт не читается, и след внутри него не
   находится.

Test-ы остаются зелёными: раздел 3 (`harness/bin/tests/silent-mode.test.sh:134`) проверяет индекс с новыми файлами
(`:159`), но не переименование, и не вызывает `--untracked` вовсе.

Отчёт прогона предлагал для M3 имя `<epic>-03.md`. Такое имя в diff-е следом не считается (голое имя Epic-а,
`harness/lib/workflow-traces.cjs:88`; `<epic>/<NN>` требует `/`), и test с ним остался бы зелёным и с mutant-ом.
Поэтому ниже имена, которые в diff-е — след.

## Что делаем

Добавить test-ы в `harness/bin/tests/silent-mode.test.sh`, в раздел 3, после проверки `--diff <rev>` и уборки за
ней (`:162`–`:164`), в репозитории проекта Silent mode `$R` (`:46`; Epic `checkout-flow`, `:56`):

1. M3: закоммитить `notes.md` с чистым текстом, `git mv notes.md HANDOFF.md`, `silent-check -C "$R" --cached` →
   exit 1, вывод называет `index file names HANDOFF.md`. Второй случай: `git mv` в `checkout-flow/03.md` → exit 1,
   след `epic/NN`. После — вернуть репозиторий в прежнее состояние, как делает `:164`.
2. M4: untracked-файл `notes.txt` (имя без следов) размером около 2 KB, где одна строка — `Ticket 05`, а остальное —
   чистый текст; `silent-check -C "$R" --untracked` → exit 1, вывод называет `untracked notes.txt:<строка>`. Потом
   файл убрать.

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

Это изменение скриптов Harness: кроме `ci-ok`, должен быть зелёным CI job Windows harness-scripts. Если новому test-у
нужна ветка по платформе (darwin, win32), он подставляет платформу сам, а не зависит от runner-а.

## Готово, когда

- [ ] Test 1 в `harness/bin/tests/silent-mode.test.sh`: с mutant-ом M3 «`--diff-filter=ACR` → `--diff-filter=A`»
      (`harness/bin/silent-check:215`) он красный, без mutant-а — зелёный. Исполнитель ставит mutant в своём
      worktree, запускает файл (`bash harness/bin/tests/silent-mode.test.sh`), снимает mutant
      (`git checkout -- harness/bin/silent-check`) и записывает оба exit code как evidence.
  - evidence: test-run pass · `bash harness/bin/tests/silent-mode.test.sh` with mutant M3 (--diff-filter=A) exit 1, 2 failed; without it exit 0, 104 passed · mac - · 070520b2f04b2ab561fe04692f2245901be649af
- [ ] Test 2 там же: с mutant-ом M4 «`1 << 20` → `1 << 8`» (`:195`) он красный, без mutant-а — зелёный; оба exit code
      записаны как evidence тем же порядком.
  - evidence: test-run pass · `bash harness/bin/tests/silent-mode.test.sh` with mutant M4 (1 << 8) exit 1, 1 failed; without it exit 0, 104 passed · mac - · 070520b2f04b2ab561fe04692f2245901be649af
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
  - evidence: test-run pass · `bash harness/bin/tests/silent-mode.test.sh` exit 0, 104 passed 0 failed; the diff only adds lines after section 3 cleanup · mac - · 070520b2f04b2ab561fe04692f2245901be649af
- [ ] CI job Windows harness-scripts зелёный на head PR.
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `harness/bin/tests/silent-mode.test.sh` — критерии 1–3 (extend: раздел 3, `:134`, после `:164`)

## Где в коде

- `harness/bin/silent-check` — `--untracked` (`:89`), untracked-файлы (`:184`, порог `:195`), имена diff-а (`:215`, `:230`).
- `harness/lib/workflow-traces.cjs` — правила `epic/NN` (`:87`), голое имя Epic-а (`:88`), `.scratch` и `HANDOFF` (`:94`–`:95`); только читается.
- `harness/bin/tests/silent-mode.test.sh` — `$R` (`:46`), Epic `checkout-flow` (`:56`), раздел 3 (`:134`), индекс (`:159`), уборка (`:164`).

## Итог

- Три новых test-а в `harness/bin/tests/silent-mode.test.sh:165-183`, сразу после уборки за проверкой `--diff <rev>`,
  в репозитории проекта Silent mode `$R`: `git mv notes.md HANDOFF.md` → `--cached` exit 1 с
  `index file names HANDOFF.md: HANDOFF`; `git mv` дальше в `checkout-flow/03.md` → exit 1 с
  `epic/NN "checkout-flow/03"`; untracked `notes.txt` больше 2000 байт с `Ticket 05` в строке 31 → `--untracked`
  exit 1 с `untracked notes.txt:31: ticket number`. После каждого случая репозиторий возвращён в прежнее состояние.
- Код верен и сейчас: правки в `harness/bin/silent-check` нет. Существующие test-ы не тронуты; файл — 104 passed, 0 failed.
- Mutant M3 (`--diff-filter=ACR` → `--diff-filter=A`, `silent-check:215`) — exit 1, красные оба test-а
  переименования. Mutant M4 (`1 << 20` → `1 << 8`, `silent-check:195`) — exit 1, красный только test 2 KB-файла.
  Без mutant-а — exit 0.
