# 02 — Gate в репозитории без commit-ов не берёт green из cache

Type: task
Status: claimed 2026-12-13T07:28Z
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
- [ ] Ни один существующий test не изменён (в `gate-verdict-world.sh` только дописан новый репозиторий и его запись
      в registry); остальные test-ы файла зелёные.
- [ ] CI job Windows harness-scripts зелёный на head PR.
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `harness/hooks/tests/gate-verdict.test.sh` — критерии 1 и 2 (extend: рядом с разделом 1, `:24`)

## Где в коде

- `harness/hooks/gate.mjs` — `settle` (`:274`), `fingerprint` (`:545`, пустой без HEAD `:547`), scope «все пакеты» (`:1022`), `cacheFile` (`:1124`), `fp` (`:1125`), проверка cache (`:1133`).
- `harness/hooks/tests/gate-verdict.test.sh` — раздел 1 (`:24`).
- `harness/hooks/tests/gate-verdict-world.sh` — режимы скрипта (`:89`), `newrepo` (`:112`), registry (`:153`).
