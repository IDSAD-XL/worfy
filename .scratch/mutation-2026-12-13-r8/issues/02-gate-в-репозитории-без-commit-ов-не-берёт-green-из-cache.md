# 02 — Gate в репозитории без commit-ов не берёт green из cache

Type: task
Status: done 2026-12-13T08:26Z
PR: #3006
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — HIGH», находка H2

Кто: агент. Глубина review — `medium`.

## Что происходит

На коммите `a0102fac3` `harness/hooks/gate.mjs` хранит green каждого пакета в cache: файл (`cacheFile`, `:1124`)
держит fingerprint содержимого, при котором скрипты пакета прошли. Fingerprint (`fingerprint`, `:545`) строится от HEAD;
без HEAD он пустой (`:547`): «отпечаток ничего» кэшировать нельзя. Поэтому проверка cache (`:1133`) —
`if (fp && green === fp)`: пустой fingerprint никогда не совпадает.

Выживший mutant: убрано `fp &&` на `:1133`. В репозитории без commit-ов `fp` пустой, файла cache нет, и `green`
остаётся `""` (`:1129`–`:1132`). `"" === ""`, и gate печатает «[gate] green … (cache)», не запустив ни одного скрипта.
Test-ы остаются зелёными: все репозитории test-ов gate создаются с commit-ом (`newrepo`,
`harness/hooks/tests/gate-verdict-world.sh:112`).

По чтению это достижимо: gate не отказывает репозиторию без HEAD. `settle` (`:274`) пишет `head` `null`, без
origin scope становится «все пакеты» (`:1025`), план запускается. Так выглядит новый проект сразу после
`git init`, до первого commit-а: Stop hook запускает gate fast после хода агента, и с mutant-ом красный проект
получил бы зелёный verdict. Прогоном это не проверено, поэтому первый шаг ниже — проверить поведение без mutant-а.

## Что делаем

1. В `harness/hooks/tests/gate-verdict-world.sh` дописать репозиторий без commit-ов: `git init -q -b main` и
   `package.json` со скриптом `check`, без `git add` и `commit`, и его запись в registry (`:153`–`:169`) с новым
   ключом и `root: {fast: ["check"], full: ["check"]}`. Существующие репозитории и записи не меняются.
2. Добавить test в `harness/hooks/tests/gate-verdict.test.sh`, рядом с разделом 1 (green и cache hit, `:24`):
   `mode bad` (скрипт отвечает exit 1, `gate-verdict-world.sh:91`), `GATE_SCOPE=all node "$GATE" fast` в этом
   репозитории → exit 2, строка `[gate] red`, нет `(cache)`. Второй такой же запуск — снова exit 2.

Если без mutant-а gate на репозитории без commit-ов отвечает не red по другой причине (отказ, «not verified»), это
записывается в «Итог», и test проверяет то, что gate делает на самом деле: главное — не `[gate] green`. Если test
покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

Это изменение скриптов Harness: кроме `ci-ok`, должен быть зелёным CI job Windows harness-scripts. Если новому test-у
нужна ветка по платформе (darwin, win32), он подставляет платформу сам, а не зависит от runner-а.

## Готово, когда

- [ ] Новый test в `harness/hooks/tests/gate-verdict.test.sh`: с mutant-ом «убрать `fp &&`»
      (`harness/hooks/gate.mjs:1133`) он красный, без mutant-а — зелёный. Исполнитель ставит mutant в своём worktree,
      запускает файл (`bash harness/hooks/tests/gate-verdict.test.sh`), снимает mutant
      (`git checkout -- harness/hooks/gate.mjs`) и записывает оба exit code как evidence.
  - evidence: test-run pass · `bash harness/hooks/tests/gate-verdict.test.sh` exit 1 with the mutant (fp && removed at harness/hooks/gate.mjs:1133; 4 failed, all in section 1a), exit 0 without it (passed 66, failed 0) · mac - · 32dde3d6b271516d1b0c24ad382cbbbd4697f907
  - evidence: review pass · PR #3006 · - - · b0bdd8ecd287852d0fab0139b08aef54c829c3a1
- [ ] Ни один существующий test не изменён (в `gate-verdict-world.sh` только дописан новый репозиторий и его запись
      в registry); остальные test-ы файла зелёные.
  - evidence: test-run pass · `bash harness/hooks/tests/gate-verdict.test.sh` exit 0, `bash harness/hooks/tests/gate-verdict-signals.test.sh` exit 0, `bash harness/hooks/tests/gate-verdict-inside.test.sh` exit 0; the world file gains only the new repository and its registry entry · mac - · 32dde3d6b271516d1b0c24ad382cbbbd4697f907
  - evidence: review pass · PR #3006 · - - · b0bdd8ecd287852d0fab0139b08aef54c829c3a1
- [ ] CI job Windows harness-scripts зелёный на head PR.
  - evidence: review pass · PR #3006 · - - · b0bdd8ecd287852d0fab0139b08aef54c829c3a1
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: test-run pass · `pnpm lint` exit 0, `pnpm typecheck` exit 0 (ci-ok on the PR head is not part of this line) · mac - · 32dde3d6b271516d1b0c24ad382cbbbd4697f907
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/49082606189/job/150983760695 · ci - · b0bdd8ecd287852d0fab0139b08aef54c829c3a1

## Итог

- Проверено прогоном: без mutant-а gate на репозитории без commit-ов отвечает red (exit 2, «[gate] red (fast):
  e/.:check»), verdict-файл — `outcome` `red`, `head` `null`. Код верен и сейчас: правки в `harness/hooks/gate.mjs` нет.
- `harness/hooks/tests/gate-verdict-world.sh` — новый репозиторий `$E` (`git init`, `package.json` без commit-а и без
  origin) и его запись `e` в registry. Чтобы дописать запись, у последней прежней записи `x` появилась запятая, а в
  вызов `jq` — аргумент `--arg e`; сами прежние записи и репозитории не изменены.
- `harness/hooks/tests/gate-verdict.test.sh`, раздел 1a: `mode bad`, два запуска `GATE_SCOPE=all gate fast` подряд —
  каждый exit 2, строка `[gate] red`, нет `(cache)` и `[gate] green`; verdict-файл red, exit 2, `head` `null`.
- Mutant H2 (убрано `fp &&`, `gate.mjs:1133`) — exit 1, 4 failed, все в разделе 1a (gate отвечал «green … (cache)»).
  Mutant «`settle` пишет `""` вместо `null` без HEAD» (`gate.mjs:274`) — exit 1, 2 failed (проверка `head == null`).
  Без mutant-ов — exit 0, 66 passed. `gate-verdict-signals.test.sh` (71 passed) и `gate-verdict-inside.test.sh`
  (35 passed), которые тоже читают этот world-файл, — exit 0.
- Mutant «запись cache без `fp`» (`gate.mjs:1190`, `wsOk && fp` → `wsOk`) этот test не ловит: при `mode bad` запись
  green не происходит, а чтение cache всё равно защищено `fp &&`.

## Тесты

- `harness/hooks/tests/gate-verdict.test.sh` — критерии 1 и 2 (extend: рядом с разделом 1, `:24`)

## Где в коде

- `harness/hooks/gate.mjs` — `settle` (`:274`), `fingerprint` (`:545`, пустой без HEAD `:547`), scope «все пакеты» (`:1022`), `cacheFile` (`:1124`), `fp` (`:1125`), проверка cache (`:1133`).
- `harness/hooks/tests/gate-verdict.test.sh` — раздел 1 (`:24`).
- `harness/hooks/tests/gate-verdict-world.sh` — режимы скрипта (`:89`), `newrepo` (`:112`), registry (`:153`).
