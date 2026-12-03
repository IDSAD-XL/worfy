# 188 — PR без кода не требует Code story

Type: task
Status: done 2026-12-03T01:40Z
PR: #2550
Blocked by: None — can start immediately
Source: решение владельца 2026-12-01 (Q3 раунда вопросов, «1-4 все да»): PR, который меняет только `.scratch/` и
`evals-history/`, освобождён от Code story, и `land` не должен её требовать. Повод — worfy-harness-eval 05 (PR #2463):
PR без единой строки кода (план, запись платного прогона, «Итог») `land` остановил с причиной «no Code story of
ticket worfy-harness-eval 05», и story пришлось дописывать агентом ради одного `land`.

Кто: агент. Глубина review — `medium` (меняется условие merge в `land`).

## Что происходит

- Code story (`<tickets root>/<epic>/stories/<NN>-<slug>.md`) — рассказ о коде PR-а, проверяемый `story-check` по
  head-у. `land` требует её у каждого PR-а с epic и ticket, пока в профиле `code_stories.pr` = `on`:
  `harness/bin/land`, функция `storyGreen` (около `:1013`), включатель `storiesOn` (около `:983`), причина ожидания
  «no Code story of ticket …» (около `:1038`). Комментарий в шапке `land` — около `:30-36`.
- У PR-а, который меняет только документы ticket-а и записи прогонов, рассказывать о коде нечего: story получается
  пересказом «Итог»-а, а `story-check` проверяет в ней только ссылки на файлы.
- В `land` уже есть понятие «PR только с документами» — `docs_only` (шапка, около `:94` и `:224`): команда профиля,
  которая по изменённым путям PR-а говорит, документы ли это. Его можно переиспользовать, если подходит; если нет —
  свой список путей.

## Что строить

1. `land` не требует Code story у PR-а, все изменённые пути которого (от точки ответвления, как для `docs_only`)
   лежат под `.scratch/` или `evals-history/`. В log — одна строка: «no Code story needed: the PR changes only
   .scratch/ and evals-history/».
2. Список путей — не зашит в код `land`: поле профиля (например `code_stories.exempt_paths`, по умолчанию пусто) или
   `docs_only`; выбор и причина — в «Итог». Профиль worfy получает `.scratch/` и `evals-history/`.
3. PR, который меняет хоть один путь вне списка, по-прежнему требует story — поведение не меняется.
4. Текст правила: `harness/bin/TICKETS.md`, раздел «Code story», и skill-ы, которые говорят «land requires a Code
   story» (`ship-ticket`, `epic-wave`), — одна фраза об исключении.

## Где в коде

- `harness/bin/land` — `storiesOn`, `storyGreen`, шапка.
- Контракт-test-ы `land` (поиск: `grep -rln "Code story" harness/test`): новый случай «PR только `.scratch/` +
  `evals-history/` — merge без story» и «тот же PR плюс один файл `src/` — ждёт story».
- `harness/profiles/README.md` — новое поле, если оно появится.
- Профиль worfy (`bin/profile` печатает путь) — значение поля.
- `harness/bin/TICKETS.md`, `harness/skills/ship-ticket/SKILL.md`, `harness/skills/epic-wave/SKILL.md`.

## Готово, когда

- [ ] Сначала красный test: PR только с `.scratch/` и `evals-history/` без story — `land` ждёт; после правки — нет.
  - evidence: test-run pass · `bash harness/bin/tests/land-story.test.sh` exit 0 (59 passed; red before the change: 4 failed) · mac - · 31de989935400ebab4602ea7a243a5ed42111a01
  - evidence: test-run pass · `bash harness/bin/tests/land-story.test.sh` exit 0 (63 passed) · mac - · 3ac9cff6eb9d25c5f50adad43a4d5c81de33fef4
  - evidence: review pass · PR #2550 · - - · 9f633b4c9aa61d8df0a3e0a82e09fe863c914595
- [ ] Test: PR с теми же путями плюс один файл кода без story — `land` ждёт, как раньше.
  - evidence: test-run pass · `bash harness/bin/tests/land-story.test.sh` exit 0 (59 passed) · mac - · 31de989935400ebab4602ea7a243a5ed42111a01
  - evidence: test-run pass · `bash harness/bin/tests/land-story.test.sh` exit 0 (63 passed) · mac - · 3ac9cff6eb9d25c5f50adad43a4d5c81de33fef4
  - evidence: review pass · PR #2550 · - - · 9f633b4c9aa61d8df0a3e0a82e09fe863c914595
- [ ] Правило в `TICKETS.md` и skill-ах — одна фраза, без расхождения с кодом.
  - evidence: test-run pass · `bash harness/bin/tests/agents-text.test.sh` exit 0 · mac - · 31de989935400ebab4602ea7a243a5ed42111a01
  - evidence: review pass · PR #2550 · - - · 9f633b4c9aa61d8df0a3e0a82e09fe863c914595
- [ ] Все unit- и contract-test-ы `harness/` зелёные — exit code в «Итог».
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/harness-scripts-1.test.ts test/contract/harness-scripts-2.test.ts test/contract/harness-scripts-3.test.ts test/contract/harness-scripts-4.test.ts` exit 0, HARNESS_SCRIPTS_PART 1/2 and 2/2 · mac - · bd8cada5a0ed3ae60afc20539174e1e9728c8d2c
  - evidence: review pass · PR #2550 · - - · 9f633b4c9aa61d8df0a3e0a82e09fe863c914595
- [ ] `pnpm lint` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/47004513205/job/143935480025 · ci - · 9f633b4c9aa61d8df0a3e0a82e09fe863c914595

## Итог

`land` вливает PR ticket-а без Code story, если PR от точки ответвления только добавляет или меняет обычные файлы в папках
поля Profile-а `code_stories.exempt_paths`. В log — `no Code story needed: the PR changes only .scratch/ and
evals-history/`. По умолчанию список пуст: в других Project-ах ничего не меняется.

**Значение для Profile-а worfy ставит Orchestrator** (Profile не файл этого репозитория, implementer его не трогал):
`code_stories.exempt_paths` = `[".scratch/", "evals-history/"]`. Команда — `bin/profile-set --field
code_stories.exempt_paths --expect <fingerprint из --read> --set '{"code_stories.exempt_paths":[".scratch/","evals-history/"]}'`
из Harness с этой правкой: прежний `profile-set` такого поля не знает. До обновления Stable поле ничего не меняет.

Условие merge, ослаблено только для этого. Story требуется, если в PR есть: файл вне папок; перенос в папку, из неё или внутри
неё; удалённый файл; symlink или submodule (до или после правки, в том числе submodule с `ignore = all`); путь с `..`, `.` или
`\`; путь, который только начинается с тех же букв; ни одного изменения. Так же — если не прочитан Profile, diff или точка
ответвления, и если список в Profile не список `<папка>/`.

Выбор там, где ticket молчит:
- Своё поле, не `docs_only`: `docs_only` — команда state-файла, а не Profile-а; без неё это весь tickets root, и исключение
  появилось бы во всех Project-ах; у worfy она считает документами больше двух названных папок.
- Story, которая в PR есть, проверяется как раньше: исключение — только для её отсутствия.
- Удаление и перенос внутри папок требуют story (слово брифа: fail closed).
- Файлы вне раздела «Где в коде»: `harness/profiles/draft.schema.json` — без него `profile-set` поле не пишет, с ним test в
  `profile-set.test.sh`; фраза skill-а `ship-ticket` — в `step-8-pr-and-ci.md`, `story-pr.md` и `implementer-finish.md`, в
  `SKILL.md` её нет; английские страницы `docs/features/code-stories.md` и `docs/features/projects.md`,
  русская `docs/features/ru/projects.md` (последние две — по слову review).
- `changedEntries` читает diff с `--ignore-submodules=none`; его же читает проверка путей проверки, и она стала строже.

Проверки:
- красный test сначала: `bash harness/bin/tests/land-story.test.sh` — exit 1, 4 failed (исключение; «влит только он»; строка
  log о плохом списке; Silent mode). После правки — exit 0, 59 passed; после раунда 2 — 63. Случаи «ждёт story» до правки зелёные: их держат
  мутанты.
- `node scripts/vitest-electron.mjs test/contract/harness-scripts-1.test.ts … -4.test.ts`, `HARNESS_SCRIPTS_PART` 1/2 и 2/2 —
  exit 0 (62 и 61 passed); 28 файлов `test/contract/harness-*.test.ts` (все, кроме
  `harness-codex-binary.test.ts`: бриф запрещает настоящий Codex) и соседние (17 файлов — 1310 passed; 18 файлов — 636
  passed; 15 файлов — 627 passed) — exit 0. После них менялись только `land-story.test.sh` и страницы
  `docs/features` (раунд 2).
- `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.
- 19 мутантов — все красные: без `--ignore-submodules`; удалённый файл обычный; старый mode не читается; `plain` не
  спрошен; пустой diff; `..` и `\`; только `\`; `some` вместо `every`; папка без `/`; список не проверен; непрочитанный diff
  пропускает; story, которая есть, не проверена; без запоминания; переносы распознаются; точка
  ответвления — `head~1`; она же — конец main; submodule до правки обычный; регистр букв не важен; путь проверки в trail без
  отметки владельца.
- Раунд 2 (review: точка ответвления не проверена): код `land` не менялся, в test добавлены PR из двух commit-ов, ветка ниже
  конца main, submodule, заменённый файлом, `.SCRATCH/` и путь проверки в trail. `land-story`, `land`,
  `land-verification` — exit 0; 6 файлов test-ов о `docs/features` — exit 0, 143 passed.
- gate fast и `pnpm test` целиком не запускались (слово брифа: Mac занят eval-ом). `ci-ok` на head PR ждёт Orchestrator.
