# 06 — story-check: имя хоста, exit code нескольких story, story вне work tree, длина блока

Type: task
Status: done 2026-12-13T08:51Z
PR: #3027
Branch: mutation-2026-12-13-r4/06
Blocked by: —
Source: [spec.md](../spec.md), разделы «Выжившие — HIGH» и «Выжившие — MED», находки H7, M11, M12 и M13

Кто: агент. Глубина review — `medium`.

## Что происходит

На коммите `7e9837745` скрипт Harness `harness/bin/story-check` проверяет Code story (рассказ о PR с фрагментами кода)
против кода head PR: exit 0 — story зелёная, 2 — в ней проблемы, 1 — проверить нельзя. Четыре места не защищены
test-ами (`harness/bin/tests/story-check.test.sh`):

- `:709` — `privacyOptions = { hostname: os.hostname(), deny: … }`: имя этой машины в тексте story — личные данные.
  Test подменяет имя хоста stand-in-ом (`fixtures/fake-hostname.cjs`, `story-check.test.sh:46`), но ни одна story в
  test-е его не содержит.
- `:724` — при нескольких story в одном вызове exit code — худший из них: `if (result.code > code && code !== 1)`.
- `:616` (`defaultAnchor`, с `:604`) — HEAD на вершине main отказывается и для story вне work tree кода
  (`--repo <dir>`, Silent mode): `(inHead || !inside)`.
- `:506` (`compare`, с `:495`) — цикл сравнения идёт до `Math.max(want.length, fragment.code.length)`, так что блок
  кода в story длиннее своего диапазона строк — проблема.

Четыре выживших mutant-а, test-ы остаются зелёными:

- H7 — из `privacyOptions` убрано `hostname` (`:709`): имя машины автора уходит в PR со story.
- M11 — условие на `:724` теряет `result.code > code`: в `story-check red.md ok.md` зелёная story после красной
  сбрасывает exit code в 0, и красная story проходит gate.
- M12 — `(inHead || !inside)` → `inHead` (`:616`): story вне work tree при HEAD на вершине main проверяется против
  main, а не head PR, и не отказывает.
- M13 — цикл только до `want.length` (`:506`): лишние строки блока в story не замечаются.

## Что делаем

Добавить test-ы в `harness/bin/tests/story-check.test.sh` (helpers `run`, `check`, `line_has`; образец — случай
«personal data in the story», `:147`):

1. Раздел 3 (`:113`): строка story с stand-in именем хоста (`$FAKE_HOSTNAME`, `:47`) → exit 2, строка с
   `personal data (host)` (правило `host`, `harness/lib/privacy.cjs:194`; отчёт прогона называл его `hostname`), имени целиком в выводе нет.
2. Раздел 3: один вызов с красной story первой и зелёной второй → exit 2.
3. Раздел 8 (`:342`): HEAD detached на вершине main, story вне work tree (`--repo "$R"`, как в разделе 9, `:374`) →
   exit 1, причина «tip of the main branch».
4. Раздел 3: фрагмент с диапазоном 3–4 и блоком из 3 строк, первые две совпадают с кодом → exit 2, «the block has 3
   lines».

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

Это изменение скриптов Harness: кроме `ci-ok`, должен быть зелёным CI job Windows harness-scripts.

## Готово, когда

- [ ] Новые test-ы в `harness/bin/tests/story-check.test.sh` убивают каждый свой mutant: «убрать `hostname` из
      `privacyOptions`» (`harness/bin/story-check:709`), «убрать `result.code > code` из условия» (`:724`),
      «`(inHead || !inside)` → `inHead`» (`:616`) и «цикл до `want.length`» (`:506`). Исполнитель ставит каждый mutant
      отдельно в своём worktree, запускает файл (`bash harness/bin/tests/story-check.test.sh`), снимает mutant
      (`git checkout -- harness/bin/story-check`) и записывает exit code каждого из четырёх прогонов с mutant-ом (не 0)
      и прогона без mutant-а (0) как evidence.
  - evidence: test-run pass · `bash harness/bin/tests/story-check.test.sh` exit 1 with each mutant alone (H7 no hostname, M11 no result.code > code, M12 inHead only, M13 loop to want.length), exit 0 without · mac - · 8354d8ec7e87e5a8bbc5626c2735ab292dbd7177
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
  - evidence: test-run pass · `bash harness/bin/tests/story-check.test.sh` exit 0, passed 64 failed 0; only new cases added · mac - · 8354d8ec7e87e5a8bbc5626c2735ab292dbd7177
- [ ] CI job Windows harness-scripts зелёный на head PR.
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: test-run pass · `pnpm lint` exit 0, `pnpm typecheck` exit 0 · mac - · 8354d8ec7e87e5a8bbc5626c2735ab292dbd7177

## Тесты

- `harness/bin/tests/story-check.test.sh` — критерии 1 и 2 (extend: разделы 3, `:113`, и 8, `:342`)

## Где в коде

- `harness/bin/story-check` — `compare` (`:495`), длина блока (`:506`), `defaultAnchor` (`:604`), вершина main (`:616`), `privacyOptions` (`:709`), exit code (`:724`).
- `harness/bin/tests/story-check.test.sh` — stand-in имени хоста (`:46`), helper `run` (`:52`), раздел 3 (`:113`), personal data (`:147`), разделы 8 (`:342`) и 9 (`:368`).
- `harness/bin/tests/fixtures/fake-hostname.cjs` — подмена `os.hostname()` в test-е.

## Итог

- Четыре новых случая в `harness/bin/tests/story-check.test.sh`, код `harness/bin/story-check` не менялся: без
  mutant-ов файл зелёный (exit 0, passed 64, failed 0), значит код верен и сейчас.
- `:157`–`:163`, раздел 3: строка story со stand-in именем хоста (`$FAKE_HOSTNAME`) → exit 2, строка
  `personal data (host)`, имени целиком нет ни в stdout, ни в stderr. Mutant H7 (из `privacyOptions` убрано
  `hostname`, `story-check:709`) — exit 1, красный только этот случай.
- `:165`–`:171`, раздел 3: `story-check <красная> <зелёная>` в одном вызове → exit 2, у красной её фрагмент, у зелёной
  `ok`. Mutant M11 (условие на `:724` без `result.code > code`) — exit 1, красный только этот случай.
- `:173`–`:184`, раздел 3: фрагмент `src/cart.ts:3-4` с блоком из трёх строк, первые две совпадают с кодом → exit 2,
  «the block has 3 lines, the range 2». Mutant M13 (цикл `compare` только до `want.length`, `:506`) — exit 1, красный
  только этот случай.
- `:378`–`:383`, раздел 8: HEAD detached на вершине main, story вне work tree (`--repo "$R"`) → exit 1, «tip of the
  main branch (main)». Mutant M12 (`(inHead || !inside)` → `inHead`, `:616`) — exit 1, красный только этот случай:
  с ним story проверяется против main и выходит с exit 2.
- Каждый mutant ставился отдельно в своём worktree и снимался `git checkout -- harness/bin/story-check`; после
  снятия последнего файл снова зелёный (exit 0). Существующие test-ы не менялись, к шапке файла добавлено описание
  новых случаев.
- `pnpm lint` и `pnpm typecheck` — exit 0. CI job Windows harness-scripts и `ci-ok` на head PR — не проверены
  исполнителем, их ждёт orchestrator.
