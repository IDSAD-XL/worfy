# 179 — guard: glob и `/` в конце источника `cp`/`mv`; общий helper папки Ticket-ов и base branch для guard и `land`

Type: task
Status: done 2026-12-03T03:44Z
PR: #2559
Branch: worfy-polish/179
Blocked by: None — can start immediately
Source: решение владельца 2026-11-28 (Q4 «ок») по долгу review round 3 PR #2386 (worfy-harness-guarantees 03, guard:
путь проверки — только по trail-у) и по замечанию review round 1 того же PR о дубле разрешения папки Ticket-ов.

Кто: агент. Глубина review — `medium`; reviewer делает mutation testing новых правил. Платформенный PR (ADR-0056, пункт
2): hook Harness и скрипт `harness/bin/land`, shell test-ы идут и в Git Bash; verdict Windows — CI job `check/windows`.

## Что происходит

- Guard (`harness/hooks/guard.mjs`, функция `shellTargets`, строка 1099; комментарий над ней — строки 1088-1098) читает
  shell-команду Subagent-а лексически. Папку-источник `cp -r`/`-R`/`-a`, `mv` и `rsync` он проверяет по её буквальному
  имени. Два случая проходят мимо, хотя пишут папку над путём проверки:
  - источник-glob: `cp -r tmpl/* .github/`, `cp -r tmpl/* .github`, `mv tmpl/* .github/` (в `tmpl` лежит `workflows/`,
    значит пишется `.github/workflows`);
  - источник `cp` с `/` в конце: `cp -R tmpl/ .github`, `cp -R tmpl/ .github/`, `cp -r tmpl/ .github`. BSD `cp` на
    macOS копирует содержимое такой папки, как `rsync` (review round 3 воспроизвёл запись `.github/workflows/evil.yml`).
  На head round 2 (1fbd3a296) все шесть команд получали отказ. При merge такой PR ловит `land` (он смотрит diff PR), и
  spec принимает лексические обходы («Риски», «Лексический guard обходится»), поэтому в PR #2386 это осталось долгом.
- Test на rebase с backend-ом apply (`rebase-apply/head-name`, `guard.mjs:1303`) отсутствует: проверен только
  `rebase-merge`. Мутант, который убирает `rebase-apply/head-name`, проходит все test-ы.
- Guard и `land` по отдельности решают, где папка Ticket-ов и какая base branch:
  - guard: `ticketsPlace` (`guard.mjs:1322`), `baseOf` (`:1334`), `trailOf` (`:1347`);
  - `land`: `profileTicketsRoot` (`harness/bin/land:1473`), разрешение base branch в `land --check`
    (`harness/bin/land:1517-1525`), папка Ticket-ов через `bin/ticket root`.
  Правила уже расходятся: при `worktree.base` без `/` guard читает trail на локальной ветке, а `land` отказывает.

## Что строить

1. В `shellTargets` считать записью в саму цель источник-glob (слово с `*`, `?` или `[`, которое guard не раскрывает) и
   источник `cp` с `/` в конце: проверка папки над путём проверки идёт по цели, как уже для `rsync src/` и `-T`. Обычный
   glob файлов (`mv *.md .github/`) остаётся разрешён, если цель — не путь проверки и не папка над ним.
2. Test на rebase с backend-ом apply: остановленный на конфликте `git rebase --apply` — путь, который trail называет,
   разрешён; путь вне trail-а — обычный отказ.
3. Общий helper в `harness/lib/` (папка Ticket-ов внутри репозитория и base branch по Profile-у): guard и `land` зовут
   его, их копии удаляются. Поведение `land` не меняется; поведение guard при `worktree.base` без `/` — как у `land`
   (вызов проходит: сбой guard открывает проход, страховка — `land`).
4. Комментарий над `shellTargets` и feature page (`docs/features/skills-agents-and-hooks.md`, абзац о том, что guard не
   раскрывает glob) — по новому поведению. Новый файл `harness/lib/` — в `harness/evals/lib/coverage.json`.

## Где в коде

- `harness/hooks/guard.mjs`
- `harness/lib/` — новый helper
- `harness/bin/land`
- `harness/hooks/tests/guard-verification.test.sh`
- `harness/bin/tests/land-verification.test.sh`
- `harness/evals/lib/coverage.json`
- `docs/features/skills-agents-and-hooks.md`
- `.scratch/worfy-polish/issues/179-guard-glob-и-слэш-в-источнике-cp-общий-helper-с-land.md`
- `.scratch/worfy-polish/stories/179-guard-glob-и-слэш-в-источнике-cp-общий-helper-с-land.md`

## Готово, когда

- [ ] `cp -r tmpl/* .github/`, `cp -r tmpl/* .github`, `mv tmpl/* .github/`, `cp -R tmpl/ .github`, `cp -R tmpl/ .github/`
  и `cp -r tmpl/ .github` из Subagent-а без trail-а получают отказ; `mv *.md docs/` и `mv notes.md tools/` проходят.
  Test на каждый случай, красный до правки.
  - evidence: test-run pass · `bash harness/hooks/tests/guard-verification.test.sh` exit 0 (190 passed; red with the guard of the base: 20 failed) · mac - · 80718966e73e23bf57d22504eb7556bac9a506c4
  - evidence: test-run pass · `bash harness/hooks/tests/guard-verification.test.sh` exit 0 (201 passed; red with the guard of the base: 25 failed) · mac - · af9edbb0b043c8dc45e4d66641b60ce696c0a4fe
  - evidence: review pass · PR #2559 · - - · 040c3907670ef5477e92a3c467c851f1805a19ba
- [ ] Test на остановленный `git rebase --apply`: путь из trail-а разрешён, путь вне trail-а — отказ «does not name it».
  - evidence: test-run pass · `bash harness/hooks/tests/guard-verification.test.sh` exit 0 (190 passed; the mutant without rebase-apply/head-name: 2 failed) · mac - · 80718966e73e23bf57d22504eb7556bac9a506c4
  - evidence: test-run pass · `bash harness/hooks/tests/guard-verification.test.sh` exit 0 (201 passed) · mac - · af9edbb0b043c8dc45e4d66641b60ce696c0a4fe
  - evidence: review pass · PR #2559 · - - · 040c3907670ef5477e92a3c467c851f1805a19ba
- [ ] Guard и `land` берут папку Ticket-ов и base branch из одного helper-а в `harness/lib/`; копий в `guard.mjs` и
  `harness/bin/land` нет; `land.test.sh`, `land-verification.test.sh`, `guard-verification.test.sh` зелёные.
  - evidence: test-run pass · `bash harness/bin/tests/land.test.sh` exit 0, `bash harness/bin/tests/land-verification.test.sh` exit 0, `bash harness/hooks/tests/guard-verification.test.sh` exit 0 · mac - · 80718966e73e23bf57d22504eb7556bac9a506c4
  - evidence: test-run pass · `bash harness/bin/tests/land-verification.test.sh` exit 0 (86 passed), `bash harness/bin/tests/land.test.sh` exit 0, `bash harness/hooks/tests/guard-verification.test.sh` exit 0 · mac - · 61286944f65b0b6ca766fccf242e7784d21eac80
  - evidence: review pass · PR #2559 · - - · 040c3907670ef5477e92a3c467c851f1805a19ba
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR, Windows job-ы guard и `land` прошли.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/47026110666/job/143986298432 · ci - · 040c3907670ef5477e92a3c467c851f1805a19ba

## Итог

Guard считает записью в саму папку-цель источник-glob рекурсивного `cp`, `mv` и `rsync` и источник рекурсивного `cp` с `/` в
конце. Папку Ticket-ов и base branch guard и `land` берут из `harness/lib/tickets-place.cjs`; `ticketsPlace` и `baseOf` в
`guard.mjs`, `profileTicketsRoot` и разбор base branch в `land` удалены.

**Какие формы команд сменили ответ** (Subagent, путь проверки; test на каждую — в `guard-verification.test.sh`):
- разрешено → отказ: рекурсивный `cp` (`-r`, `-R`, `-a`, в том числе с `-t`), `mv` и `rsync`, у которых в последнем имени
  источника есть `*`, `?` или `[`, в существующую папку (или имя с `/`) над путём проверки — если имя из этого glob-а может стать
  именем на пути к нему: `cp -r tmpl/* .github/`, `cp -r tmpl/* .github`, `mv tmpl/* .github/`, `cp -r -t .github tmpl/*`,
  `mv tmpl/work?lows .github/`, `cp -a tmpl/[vw]orkflows .github/`, `rsync -a tmpl/* .github/`, `mv src/*.mjs tools/` (пути
  проверки `tools/check-*.mjs`), `mv src/*.mjs hk/hooks/`, `mv src/gu* hk/hooks/` (`hk/hooks/{guard,gate-*}.mjs`). Скобки рядом с
  glob-ом (`mv docs/*.{md,txt} tools/`) читаются по тому, что вне их, — тоже отказ, хотя файлы `.md`;
- разрешено → отказ: рекурсивный `cp` с `/` в конце источника в такую же папку: `cp -R tmpl/ .github`, `cp -R tmpl/ .github/`,
  `cp -r tmpl/ .github`, `cp -R notes.md docs/ tools/`, `cp -R tmpl/*/ .github`;
- в обеих формах корень репозитория — не такая папка: `cp -R tmpl/ .`, `mv tmpl/* ./`, `mv src/*.md .` проходят, как раньше, их
  ловит `land`;
- отказ → разрешено: `worktree.base` не вида `<remote>/<branch>` (`main`, `origin/`) при Ticket-ах в репозитории: guard не знает
  base branch и пропускает, `land` такой Profile отказывает.

Остались разрешены (тоже test-ы): `mv *.md docs/`, `mv *.md .github/`, `mv *.md tools/`, `cp -r *.md .github`,
`cp -r src/a.* tools/`, `rsync -a *.md .github/`, `cp` без рекурсии, `cp -r tmpl/* .`, `mv docs/ .github/`, `mv notes.md tools/`,
и то, что trail называет папкой (`tools/**`: `mv src/*.mjs tools/`, `cp -R src/ tools/`). Раздел 5 guard-а (защищённые области)
прежний: `cp -r x/* ~/` и `cp -R x/ ~/` он читает по имени источника, как раньше.

Выбор там, где ticket молчит или спорит сам с собой:
- `mv *.md .github/` — ticket требует и «glob — запись в саму цель», и «обычный glob файлов остаётся разрешён». Guard сравнивает
  имя glob-а с именем на пути к пути проверки: начало до первого wildcard-а и конец после последнего (`globLands`). `*` может быть
  `workflows`, `*.md` — нет. Отказов меньше, чем при буквальном чтении; шесть команд ticket-а отказаны.
- Старая проверка «источник под своим именем» осталась рядом с новой: GNU `cp -R tmpl/.claude/ .` пишет `.claude`.
- `land` не изменён ни в одном ответе: его правило перенесено как есть. Новые случаи `land-verification.test.sh` зелёные и со
  старым `land`. Поэтому у guard-а сменился разбор редких `tickets.root`: сам репозиторий (`.`) и `../x` он, как `land`,
  считает папкой вне git (раньше — git на base branch); `~` в Full mode — именем внутри репозитория, git на base branch (раньше —
  домашней папкой); абсолютный путь внутри репозитория в другом регистре букв на Mac или вида
  `/c/…` на Windows — папкой вне репозитория; `worktree.base` с пробелом по краям — не прочитан (раньше пробел обрезался).
- Скобки без glob-а (`cp -r tmpl/{a,b} .github/`) и glob того, что удаляет `rm` или `mv`, guard по-прежнему не раскрывает — в `shortcut:`.
- `mainBranches` в разделе 6 guard-а (какую ветку не пушить) не тронут: ticket его не называет.
- `harness/lib/README.md` — строка о новом файле.

Проверки (числа раунда 1; раунд 2 — ниже):
- `bash harness/hooks/tests/guard-verification.test.sh` — exit 0, 190 passed; с guard-ом base branch — exit 1, 20 failed. Test на
  `rebase --apply` до правки зелёный: код работал, его держит мутант без `rebase-apply/head-name` (2 failed).
- `guard-areas`, `guard-cache`, `guard-merge`, `guard-silent`, `guard-pipe`, `rules-hooks`, `hook-cost`, `land`, `land-verification`
  (83 passed), `land-stage`, `land-story`, `land-epic-story`, `land-docs-hold`, `land-docs-queue`, `tickets-root`, `plugin-neutral`,
  `agents-text` — exit 0 (`land-*`, кроме `land` и `land-verification`, и `tickets-root` — на первом commit-е; `land` и helper с
  тех пор не менялись).
- `node scripts/vitest-electron.mjs` — 20 файлов (1223 passed), 11 из них ещё раз на последнем коде (955 passed), 4 файла о
  `docs/features` (72 passed) — exit 0.
- `pnpm lint`, `pnpm typecheck` — exit 0.
- 23 мутанта, 22 красные: без условия рекурсии; раздел 5 учтён; `/` у `cp` не учтён; `/` и у `mv`; только `*`; без `[`; без `?`;
  любой glob; без начала; без конца; половина сравнения начала; половина сравнения конца; регистр начала; регистр конца;
  `**` — да; trail по самой папке; корень репозитория роняет проверку; без `rebase-apply`; `origin/` принят; `..` внутри;
  `.` внутри; Silent mode внутри репозитория. Зелёный один: без явной проверки
  `base.remote` в guard-е git не читает `refs/remotes/null/null`, и ответ тот же — пропуск.
- Не запускались: gate fast и `pnpm test` целиком (слово брифа), `harness-scripts-1..4` (их shell test-ы прогнаны по одному),
  `harness-guarantees.test.ts` (настоящий Claude Code) — их прогонит CI. Windows — чтением: пути через `path.*` и `normalizePath`.
- Раунд 2 (review: страница неверна про корень репозитория; три непроверенных правила): код не менялся, только комментарий
  `shortcut:`. Страница называет корень репозитория и скобки без glob-а. Test-ы: путь проверки глубже и со скобками, `land --check`
  с `tickets.root` `work/tickets` и в Silent mode, `upstream/main`, голый `~`, `cp -R src/ hk/`, ticket из подпапки.
  `guard-verification` — exit 0, 201 passed (с guard-ом base branch 25 failed); `land-verification` — exit 0, 86 passed (столько же со
  старым `land`); `guard-areas`, `guard-merge`, `land`, `plugin-neutral` — exit 0; 6 файлов vitest (798 passed), `pnpm lint` — exit 0.
  8 мутантов красные: `depth = 1`; без `{`; без `}`; `tickets_root: ".scratch"`; remote всегда `origin`; `"*"` вместо `"*/*"`;
  `ticketsPlace` от `cwdOf()`; голый `~` как домашняя папка.
