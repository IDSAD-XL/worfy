# 03 — Scope gate: зависимый пакет, его fingerprint и корневые скрипты при `GATE_SCOPE=all`

Type: task
Status: done 2026-12-13T08:51Z
PR: #3027
Branch: mutation-2026-12-13-r8/03
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — HIGH», находки H3 и H4; раздел «Выжившие — MED», находка M1

Кто: агент. Глубина review — `medium`.

## Что происходит

На коммите `a0102fac3` `harness/hooks/gate-resolve.mjs` строит план gate: какие пакеты (workspace-ы) и корневые
скрипты проверять и по каким путям считать fingerprint cache каждого пакета. Режим «всё» (`GATE_ALL=1`, `:100`) gate
ставит при `GATE_SCOPE=all` и при сомнительной базе diff-а (`harness/hooks/gate.mjs:1058`).

- Граф зависимостей между пакетами (`depsOf`, `:183`; `closure`, `:193`): пакет, который зависит от изменённого,
  добавляется в scope (`:206`–`:215`): `from` (`:210`) — изменённые пакеты среди его зависимостей, и при `from.length`
  (`:211`) он в scope.
- Fingerprint пакета в плане (`:235`) — сам пакет и все его зависимости, чтобы незакоммиченная правка в `shared`
  меняла fingerprint каждого пакета, который от него зависит. Gate берёт эти пути в `harness/hooks/gate.mjs:1125`.
- Корневые скрипты запускаются, если `rootApplies` (`:112`): режим «всё», или у записи registry нет `root_if`, или
  `root_if` совпал с изменённым путём.

Выжившие mutant-ы:

1. H3: `from.length` → `from.length > 1` на `:211`. Пакет, который зависит ровно от одного изменённого пакета, в scope
   не попадает: gate зелёный, а зависимый пакет сломан правкой в `shared`.
2. H4: на `:235` fingerprint = `[dir]`, без зависимостей. После green run незакоммиченная правка в `shared` оставляет
   fingerprint `api` прежним, и gate отдаёт старый green `api` из cache.
3. M1: убрано `ALL ||` на `:112`. С `GATE_SCOPE=all` корневые скрипты пропускаются, если `root_if` не совпал ни с
   одним изменённым путём. wave-gate запускает каждый run как `GATE_SCOPE=all gate full`, и набор PR только с
   документами получает «nothing ran» вместо прогона корневых скриптов.

Test-ы остаются зелёными: в `harness/hooks/tests/gate-scope.test.sh` пакеты `newrepo` (`:69`) друг от друга не
зависят, ни один случай не запускает gate с `GATE_SCOPE=all`, а `root_if` есть только у репозитория `edge`
(`:121`, `:137`), который проверяется без `GATE_SCOPE=all` и только не на Windows.

## Что делаем

Добавить test-ы в `harness/hooks/tests/gate-scope.test.sh`, новым разделом между разделами 9 (`:234`) и 10
(`:271`), со своими репозиториями (их `newrepo` — рядом с остальными, `:111`–`:125`) и своими записями в registry
(`:127`–`:138`; существующие записи не меняются). Helper-ы: `newrepo` (`:69`), `commit` (`:66`), `gate` (`:86`),
`scoped` (`:91`).

1. H3: `newrepo` с `packages/shared` и `packages/api`; в `packages/api/package.json` зависимость
   `"pkg-shared": "workspace:*"` (имена пакетов `newrepo` даёт как `pkg-<папка>`), закоммитить и перенести
   `origin/main` на этот commit (как для `edge`, `:121`–`:125`). Правка только в `packages/shared/mod.ts` →
   `scoped` находит в строке scope и `packages/shared`, и `packages/api`.
2. H4: в том же или таком же репозитории `GATE_SCOPE=all` gate → green; потом незакоммиченная правка в
   `packages/shared/mod.ts` и снова `GATE_SCOPE=all` gate → green, и `packages/api:check` назван среди запущенных
   скриптов, а не после `(cache:` (строки verdict, `harness/hooks/gate.mjs:1262`–`:1264`). Проверка по строке gate,
   а не по `npm.log`: на Windows stub npm его не пишет (`:52`–`:59`).
3. M1: репозиторий с корневым скриптом `check` и записью registry `root: {fast: ["check"]}`, `root_if: "\\.ts$"`,
   `workspace: {}`; изменён только файл `notes.md`; `GATE_SCOPE=all` gate → exit 0, строка `[gate] green` называет
   корневой `check` (`<ключ>/.:check`). Имя файла без пробелов, чтобы случай шёл и на Windows.

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

Это изменение скриптов Harness: кроме `ci-ok`, должен быть зелёным CI job Windows harness-scripts. Если новому test-у
нужна ветка по платформе (darwin, win32), он подставляет платформу сам, а не зависит от runner-а.

## Готово, когда

- [ ] Test 1 в `harness/hooks/tests/gate-scope.test.sh`: с mutant-ом H3 «`from.length` → `from.length > 1`»
      (`harness/hooks/gate-resolve.mjs:211`) он красный, без mutant-а — зелёный. Исполнитель ставит mutant в своём
      worktree, запускает файл (`bash harness/hooks/tests/gate-scope.test.sh`), снимает mutant
      (`git checkout -- harness/hooks/gate-resolve.mjs`) и записывает оба exit code как evidence.
  - evidence: test-run pass · `bash harness/hooks/tests/gate-scope.test.sh` exit 1 with mutant H3 (from.length > 1 in gate-resolve.mjs:211), exit 0 without it · mac - · 81b10861293ee7445d188bf2c54b92a59dad5d94
- [ ] Test 2 там же: с mutant-ом H4 «fingerprint = `[dir]`» (`:235`) он красный, без mutant-а — зелёный; оба exit
      code записаны как evidence тем же порядком.
  - evidence: test-run pass · `bash harness/hooks/tests/gate-scope.test.sh` exit 1 with mutant H4 (fingerprint = [dir] in gate-resolve.mjs:235), exit 0 without it · mac - · 81b10861293ee7445d188bf2c54b92a59dad5d94
- [ ] Test 3 там же: с mutant-ом M1 «убрать `ALL ||`» (`:112`) он красный, без mutant-а — зелёный; оба exit code
      записаны как evidence тем же порядком.
  - evidence: test-run pass · `bash harness/hooks/tests/gate-scope.test.sh` exit 1 with mutant M1 (ALL || removed in gate-resolve.mjs:112), exit 0 without it · mac - · 81b10861293ee7445d188bf2c54b92a59dad5d94
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
  - evidence: test-run pass · `bash harness/hooks/tests/gate-scope.test.sh` exit 0 (passed: 34, failed: 0); the diff adds lines and three --arg to the registry jq call, no test changed · mac - · 81b10861293ee7445d188bf2c54b92a59dad5d94
- [ ] CI job Windows harness-scripts зелёный на head PR.
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Итог

- Код верен и сейчас: все три новых test-а зелёные без правки `harness/hooks/gate-resolve.mjs`.
- `harness/hooks/tests/gate-scope.test.sh`: три новых репозитория — `d` и `f` (`packages/api` зависит от
  `pkg-shared`, helper `deprepo`) и `r` (корневой `check`, `root_if: "\\.ts$"`, `workspace: {}`) — и их записи в
  registry; в вызов `jq` добавлены `--arg d`, `--arg f`, `--arg r`, прежние записи и test-ы не изменены. Новый раздел
  9a между разделами 9 и 10; все случаи идут и на Windows.
- Test-ы 9a: правка только в `packages/shared` ставит `packages/api` в scope как зависимый; `GATE_SCOPE=all` green,
  затем незакоммиченная правка в `shared` — `f/packages/api:check` стоит в строке green до `(cache:`; с
  `GATE_SCOPE=all` и изменённым только `notes.md` строка green — `[gate] green (fast): r/.:check`.
- Mutant H3 (`from.length > 1`, `:211`) — exit 1, 2 failed; mutant H4 (fingerprint = `[dir]`, `:235`) — exit 1,
  1 failed; mutant M1 (убрано `ALL ||`, `:112`) — exit 1, 1 failed. Без mutant-ов — exit 0, 34 passed.
- Транзитивная зависимость (пакет через пакет) и профиль full этими test-ами не проверены.

## Тесты

- `harness/hooks/tests/gate-scope.test.sh` — критерии 1–4 (extend: новый раздел между разделами 9 и 10, `:234`, `:271`; helper-ы `:66`, `:69`, `:86`, `:91`)

## Где в коде

- `harness/hooks/gate-resolve.mjs` — `ALL` (`:100`), `rootApplies` (`:112`), `depsOf` (`:183`), `closure` (`:193`), зависимые пакеты (`:206`–`:215`), fingerprint (`:235`).
- `harness/hooks/gate.mjs` — `GATE_ALL` (`:1058`), fingerprint из плана (`:1125`), строки green (`:1262`–`:1264`); только читается.
- `harness/hooks/tests/gate-scope.test.sh` — stub npm (`:52`), `commit` (`:66`), `newrepo` (`:69`), `gate` (`:86`), `scoped` (`:91`), `edge` (`:121`), registry (`:127`).
