# 17 — Первые test-ы логики epic-board

Type: task
Status: done 2026-12-13T08:51Z
PR: #3027
Branch: mutation-2026-12-13-r4/17
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — MED», находка M17

Кто: агент. Глубина review — `low`.

## Что происходит

На коммите `7e9837745` скрипт Harness `harness/bin/epic-board` строит HTML страницу со всеми Epic-ами и Ticket-ами:
база — main, отметки — живые невлитые ветки; статусы он читает через `epic-status --json --ref <ref>`. Своего
test-файла у него нет: его запускают только `harness/bin/tests/silent-mode.test.sh:130` и
`harness/bin/tests/harness-home.test.sh`, и логику страницы они не проверяют. Три mutant-а из трёх выжили:

- `:197` — blocker, номера которого нет в Epic-е, держит Ticket: `if (st === null) row.unknown.push(n)`. Mutant
  считает такой blocker done: опечатка в «Blocked by» делает Ticket «unblocked» (`data-ready="1"`), и его берут в
  работу раньше настоящего blocker-а.
- `:229` (`stageOf`, с `:225`) — Epic `closed`, только когда done все его Ticket-ы: `if (done === all.length)`.
  Mutant показывает `closed` у Epic-а с одним done Ticket-ом из нескольких.
- `:55` (`pickRefs`, с `:45`) — в отметки идут только ветки, не влитые в main: `notMerged.has(b.name)`. Mutant берёт и
  влитые ветки, и на Ticket-ах появляются устаревшие отметки «… in branch <ветка>».

## Что делаем

Завести `harness/bin/tests/epic-board.test.sh` (shell test-ы находятся по маске `harness/{bin,hooks}/tests/*.test.sh`,
`test/harness-scripts-suite.ts:1`; образец окружения — `harness/bin/tests/silent-mode.test.sh`: временные `HOME` и
`HARNESS_HOME`, `:39`, свой registry и profile Full mode, `:47`). Fixture — временный репозиторий с
`.scratch/<epic>/issues/` на main:

1. Ticket 02 с `Blocked by: 09` (Ticket-а 09 в Epic-е нет) → на странице у Ticket-а 02 метка `blocker 09 not found`
   и `data-ready="0"`.
2. Epic из двух Ticket-ов, один `Status: done`, другой `open` → стадия Epic-а `/implement`, не `closed`; Epic, где
   done оба, → `closed`.
3. Ветка, где у Ticket-а другой статус, влитая в main (main ушёл дальше и сменил статус этого Ticket-а) → на странице
   нет метки `in branch <эта ветка>`; такая же невлитая ветка → метка есть.

Запуск — `epic-board --no-open --out <файл во временной папке>`, проверки — `grep` по HTML.

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

Это изменение скриптов Harness: кроме `ci-ok`, должен быть зелёным CI job Windows harness-scripts.

## Готово, когда

- [ ] Новый файл `harness/bin/tests/epic-board.test.sh` убивает каждый из трёх mutant-ов: «blocker без номера в
      Epic-е не попадает в `unknown`» (`harness/bin/epic-board:197`), «Epic `closed` уже при одном done Ticket-е» (условие `done === all.length`, `:229`) и
      «убрать `notMerged.has(b.name)`» (`:55`). Исполнитель ставит каждый mutant отдельно в своём worktree, запускает
      файл (`bash harness/bin/tests/epic-board.test.sh`), снимает mutant (`git checkout -- harness/bin/epic-board`) и
      записывает exit code каждого из трёх прогонов с mutant-ом (не 0) и прогона без mutant-а (0) как evidence.
  - evidence: test-run pass · `bash harness/bin/tests/epic-board.test.sh` with mutant harness/bin/epic-board:197 (if (st === null) {}) exit 1 · mac - · a625c3ecf1ff6e7c4b56b0addb7458964a9c86c7
  - evidence: test-run pass · `bash harness/bin/tests/epic-board.test.sh` with mutant harness/bin/epic-board:229 (done >= 1 instead of done === all.length) exit 1 · mac - · a625c3ecf1ff6e7c4b56b0addb7458964a9c86c7
  - evidence: test-run pass · `bash harness/bin/tests/epic-board.test.sh` with mutant harness/bin/epic-board:55 (notMerged.has(b.name) removed) exit 1 · mac - · a625c3ecf1ff6e7c4b56b0addb7458964a9c86c7
  - evidence: test-run pass · `bash harness/bin/tests/epic-board.test.sh` without a mutant exit 0 · mac - · a625c3ecf1ff6e7c4b56b0addb7458964a9c86c7
- [ ] Ни один существующий test не изменён; новый файл не трогает настоящие `HOME` и harness home (как
      `silent-mode.test.sh`).
  - evidence: test-run pass · `bash harness/bin/tests/epic-board.test.sh` exit 0 with its real-home snapshot check passing; the diff adds one new test file and changes no existing test · mac - · a625c3ecf1ff6e7c4b56b0addb7458964a9c86c7
- [ ] CI job Windows harness-scripts зелёный на head PR.
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `harness/bin/tests/epic-board.test.sh` — критерии 1 и 2 (new)

## Где в коде

- `harness/bin/epic-board` — `pickRefs` (`:45`), невлитые ветки (`:55`), неизвестный blocker (`:197`), `stageOf` (`:225`), `closed` (`:229`).
- `harness/bin/tests/epic-board.test.sh` — новый файл.
- `harness/bin/tests/silent-mode.test.sh` — образец окружения (`:39`, `:47`) и запуска epic-board (`:130`).

## Итог

- Новый `harness/bin/tests/epic-board.test.sh`: временные `HOME`, `HARNESS_HOME` и `CLAUDE_CONFIG_DIR`, свой
  registry и profile Full mode, fixture-репозиторий с тремя Epic-ами (`half`, `whole`, `marks`) и ветками
  `merged-br` (влита в main, потом main сменил статус Ticket-а 01) и `live-br` (не влита). Запуск —
  `epic-board --no-open --out`, проверки — по HTML одного Epic-а или одной строки Ticket-а. В конце сверяется снимок
  настоящего `~/.claude` (как в `silent-mode.test.sh`). 7 проверок, exit 0.
- Mutant-ы, каждый отдельно в своём worktree, снят `git checkout -- harness/bin/epic-board`:
  `:197` `if (st === null) {}` — exit 1; `:229` `done >= 1` — exit 1; `:229` `closed` никогда — exit 1; `:55` без
  `notMerged.has(b.name)` — exit 1 (и вариант, где из списка исключён только main, — тоже exit 1). Без mutant-а —
  exit 0.
- Код `epic-board` не менялся: на нём test зелёный, ошибки в логике страницы не нашлось.
- Файл находится по маске `harness/{bin,hooks}/tests/*.test.sh` (`test/harness-shell-tests.ts`), отдельной
  записи в CI ему не нужно; `test/contract/ci-workflow.test.ts` и `test/contract/windows-tests-workflow.test.ts` —
  exit 0. Время на Windows не измерено: в разбиении по job-ам он считается за 20 с (`UNMEASURED_SECONDS`).
