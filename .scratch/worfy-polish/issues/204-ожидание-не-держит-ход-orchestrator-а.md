# 204 — Ожидание CI не держит ход: долгая foreground-команда в главной Session отказывается

Type: bug
Status: done 2026-12-03T13:18Z
PR: #2575
Branch: worfy-polish/204
Blocked by: 177
Source: владелец 2026-12-03: «подобные команды очень часто подвешивают сессию оркестратора» (screenshot: Bash «Wait up to
nine minutes for the CI run» идёт, комментарий владельца — «Waiting to send»).

Кто: агент. Глубина review — `medium`.

## Что происходит

- `harness/skills/ship-ticket/step-8-pr-and-ci.md` («Wait for CI with one long command») и тот же блок в `epic-wave` велят
  ждать CI одной командой с `timeout` 600000 в foreground и повторять её. Пока она идёт, ход занят: сообщение человека ждёт
  до 10 минут и дольше.
- В разделе 3 `epic-wave` сказано `run_in_background: true`, а сам блок команды говорит про `timeout` 600000 — тексты спорят.
- Guard (`harness/hooks/guard.mjs`, «8. An implementer waits for no CI», `ciPoll`) отказывает в таком ожидании только
  implementer-у; главной Session — нет.

## Что строить

1. Skill-ы: каждое ожидание главной Session (CI, lock, `land --watch`) — `run_in_background: true`, ход кончается, конец команды
   приходит уведомлением. Фраза «The Bash call has timeout 600000 … repeat the same command» уходит. Текст говорит, что
   делать, когда Session умерла во время ожидания (команда повторяется).
2. Guard, только Claude Code, только главная Session (любая роль), только вызов Bash без `run_in_background: true`:
   - `gh run watch`, `gh pr checks --watch`, `watch … gh …`, `land … --watch` — отказ;
   - цикл `while`, `until`, `for` с `sleep` внутри при `timeout` вызова больше 120000 — отказ.
   Сообщение называет правку: «run the same command with run_in_background: true and end the turn».
   Цикл без `sleep` (`for p in 1 2; do gh pr view …`), короткий `sleep` вне цикла, Subagent-ы, Codex — как раньше.
3. Headless-run без уведомлений (`claude -p`, eval-run-ы) не должен потерять ожидание: выяснить, приходит ли там уведомление о
   фоновой команде, и записать ответ; если нет — guard там молчит.

## Где в коде

- `harness/hooks/guard.mjs`, `harness/hooks/tests/guard-pipe.test.sh`
- `harness/skills/ship-ticket/step-8-pr-and-ci.md`, `harness/skills/ship-ticket/step-9-merge.md`
- `harness/skills/epic-wave/SKILL.md`, `harness/skills/epic-wave/step-4-local-merge-and-queue.md`,
  `harness/skills/epic-wave/step-3-verification-gate.md`, `harness/skills/epic-wave/step-4-push-run-and-batch-ci.md`
- `harness/skills/gate-queue/SKILL.md`, `harness/skills/orchestrator-rules/SKILL.md`
- `docs/features/harness.md`, `docs/features/gate-and-github.md`
- `.scratch/worfy-polish/issues/204-ожидание-не-держит-ход-orchestrator-а.md`
- `.scratch/worfy-polish/stories/204-ожидание-не-держит-ход-orchestrator-а.md`

## Готово, когда

- [ ] Сначала красные test-ы guard-а: четыре формы ожидания главной Session в foreground отказаны, с `run_in_background: true`
  проходят; обычные команды, циклы без `sleep`, Subagent-ы и Codex проходят как раньше.
  - evidence: test-run pass · `bash harness/hooks/tests/guard-pipe.test.sh` exit 0 · mac - · 3f80cd4c6b0dad9852e46466af87dbdbc74d9d6b
  - evidence: test-run pass · `bash harness/hooks/tests/guard-pipe.test.sh` exit 0 · mac - · 14477a46661a5354f330bba0a47603f52d9b5cf4
  - evidence: test-run pass · `bash harness/hooks/tests/guard-pipe.test.sh` exit 0 · mac - · da17f7a2b94e5d8df3f5611924bf1829380c47e1
  - evidence: test-run pass · `bash harness/hooks/tests/guard-pipe.test.sh` exit 0 · mac - · 0fa71dc0f710eb41c0e96b4e6bb550d43947ae9b
  - evidence: review pass · PR #2575 · - - · c878bcfb05ffbb937395f8370e4994787d615394
- [ ] В skill-ах нет ожидания в foreground дольше двух минут: test на тексты.
  - evidence: test-run pass · `bash harness/hooks/tests/guard-pipe.test.sh` exit 0 · mac - · 3f80cd4c6b0dad9852e46466af87dbdbc74d9d6b
  - evidence: test-run pass · `bash harness/hooks/tests/guard-pipe.test.sh` exit 0 · mac - · 14477a46661a5354f330bba0a47603f52d9b5cf4
  - evidence: test-run pass · `bash harness/hooks/tests/guard-pipe.test.sh` exit 0 · mac - · da17f7a2b94e5d8df3f5611924bf1829380c47e1
  - evidence: test-run pass · `bash harness/hooks/tests/guard-pipe.test.sh` exit 0 · mac - · 0fa71dc0f710eb41c0e96b4e6bb550d43947ae9b
  - evidence: review pass · PR #2575 · - - · c878bcfb05ffbb937395f8370e4994787d615394
- [ ] Ответ пункта 3 — в «Итог», с проверкой.
  - evidence: review pass · PR #2575 · - - · c878bcfb05ffbb937395f8370e4994787d615394
- [ ] Время hook-а на вызов не выросло заметно (число в «Итог»).
  - evidence: test-run pass · `bash harness/hooks/tests/hook-cost.test.sh` exit 0 · mac - · 3f80cd4c6b0dad9852e46466af87dbdbc74d9d6b
  - evidence: test-run pass · `bash harness/hooks/tests/hook-cost.test.sh` exit 0 · mac - · 14477a46661a5354f330bba0a47603f52d9b5cf4
  - evidence: test-run pass · `bash harness/hooks/tests/hook-cost.test.sh` exit 0 · mac - · da17f7a2b94e5d8df3f5611924bf1829380c47e1
  - evidence: test-run pass · `bash harness/hooks/tests/hook-cost.test.sh` exit 0 · mac - · 0fa71dc0f710eb41c0e96b4e6bb550d43947ae9b
  - evidence: review pass · PR #2575 · - - · c878bcfb05ffbb937395f8370e4994787d615394
- [ ] `pnpm lint`, `pnpm typecheck`, shell test-ы `harness/hooks/tests/` и `harness/bin/tests/` затронутых модулей — exit 0;
  `pnpm eval:harness -- --changed origin/main --dry-run` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: test-run pass · `pnpm lint`, `pnpm typecheck`, the shell tests and `pnpm eval:harness -- --changed origin/main --dry-run` exit 0 · mac - · 3f80cd4c6b0dad9852e46466af87dbdbc74d9d6b
  - evidence: test-run pass · `pnpm lint`, `pnpm typecheck`, the shell tests and `pnpm eval:harness -- --changed origin/main --dry-run` exit 0 · mac - · 14477a46661a5354f330bba0a47603f52d9b5cf4
  - evidence: test-run pass · `pnpm lint`, `pnpm typecheck`, the shell tests and `pnpm eval:harness -- --changed origin/main --dry-run` exit 0 · mac - · da17f7a2b94e5d8df3f5611924bf1829380c47e1
  - evidence: test-run pass · `pnpm lint`, `pnpm typecheck`, the shell tests and `pnpm eval:harness -- --changed origin/main --dry-run` exit 0 · mac - · 0fa71dc0f710eb41c0e96b4e6bb550d43947ae9b
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/47091514478/job/144210625676 · ci - · c878bcfb05ffbb937395f8370e4994787d615394

## Итог

2026-12-03. Guard, раздел 9 (id отказа `foreground-wait`), отказывает главной Session Claude Code в foreground-ожидании: `gh run watch`,
`gh pr checks --watch`, `watch … gh …`, `land … --watch`, цикл с `sleep` при `timeout` больше 120000. Сообщение: «run the same
command with run_in_background: true and end the turn». Skill-ы запускают каждое ожидание в фоне и говорят, что делать, если Session
умерла: запустить ту же команду снова (блок, который ещё и вливает, — если merge-а нет).

**Пункт 3: приходит ли уведомление в headless-run.** Да, начиная с Claude Code 2.1.292; раньше — нет.
- Документация Claude Code (страница «Run Claude Code programmatically», «Background tasks at exit», прочитана 2026-12-03): run `claude -p`
  ждёт фоновую команду главного разговора до её конца или предела (30 минут, с `timeout` до 2 часов), и «Claude then takes one
  more turn with the outcome».
- Changelog Claude Code, 2.1.292: «Fixed one-shot `claude -p` and Agent SDK runs stopping a background command 5 seconds after the
  final result». С 2.1.163 до 2.1.292 команду останавливали, и ожидание терялось. Нижняя версия eval-ов — 2.1.269
  (`MIN_VERSION` в `scripts/eval-run-env.mjs`), pinned — 2.1.332.
- В pinned binary 2.1.332 прочитано: для `-p` ставится `CLAUDE_CODE_ENTRYPOINT=sdk-cli`, и при наследовании `cli` тоже; eval-run-ы эту
  переменную родителя вырезают (`SESSION_VARIABLES`).
- Решение: guard молчит при `sdk-cli` (старая версия потеряла бы ожидание, а сообщение человека там не ждёт) и при
  `CLAUDE_CODE_DISABLE_BACKGROUND_TASKS` (фоновых команд нет). Session worfy (Agent SDK, streaming input, `sdk-ts`) уведомление получает:
  снято в `test/fixtures/sdk-messages/background-tasks.jsonl` на 2.1.332.
- Настоящий `claude -p` не запускался (слово брифа).

**Время hook-а** (медиана 100 запусков, Mac под нагрузкой): `git status` — main 33,2 мс, ветка 33,2 мс; строка со словом `watch` — 32,1 и 32,4;
строка 4 KB с `sleep` — 35,4 и 36,3. Команда без `watch` и `sleep` не разбирается.

**Файлы вне «Где в коде»** — без них не выполняется «Готово, когда»; путей проверок среди них нет:
- `harness/skills/epic-wave/step-4-land-run-and-set.md`, `harness/skills/overnight-fix-loop/SKILL.md` — в них были foreground-ожидания
  (пункт «В skill-ах нет ожидания»);
- `harness/hooks/tests/guard-merge.test.sh` — один случай запускал `land --watch` в foreground; `--watch` убран, смысл случая прежний;
- `docs/features/skills-agents-and-hooks.md` — страница с таблицей отказов guard-а;
- `harness/skills/ship-ticket/step-10-production.md`, `harness/skills/epic-wave/step-4-order-deploy-and-documents.md`,
  `harness/skills/epic-wave/step-4-checks-before-merge.md`, `harness/skills/epic-wave/step-4-land.md` — review, раунд 1: первые два разрешены
  словом Orchestrator-а, в двух других — по одной строке (строгий test на тексты).

Выбор там, где ticket молчит:
- общее правило — в `orchestrator-rules`, в разделе «Long output»: новый раздел потребовал бы строки в `harness/hooks/rules/orchestrator.md`;
- test на тексты стоит в `guard-pipe.test.sh`: блоки skill-ов судит сам guard; исключение — команда для человека в `pr-fix`;
- `repeat` (zsh) считается циклом, как в разделе 8; `watch … gh` отказан с любой командой `gh`;
- foreground-вызов без `timeout` (предел 120000) с циклом и `sleep` проходит;
- ожидание batch CI: `timeout: 3600000` вместо шести вызовов по 10 минут;
- в разделе 8 поиск циклов вынесен в общий `firstOf`; циклы ищутся и после апострофа в комментарии.

**Review, раунд 1** (REJECTED, коммит 14477a466):
- Раздел 8 стал мягче main: вырезание комментариев не знало вложенных кавычек, `$'…'`, обратных кавычек и `\ ` перед `#`. Теперь команды берёт
  `lex` из исходного текста, а для поиска циклов забивается по длине то, что сам lexer счёл комментарием, строкой, экранированным
  символом или подстановкой. Раздел 8 сверх этого держит и циклы, и script-ы main. Сверка с guard-ом main (30edb2f5f): 578 команд (все
  случаи test-а, sample, corpus) от имени implementer-а — main отказал 67, мягче main 0, строже 4 (цикл после апострофа в комментарии, в
  `"$(…)"` и в `$'…'`).
- Раздел 9 читает подстановку только вне одинарных кавычек и неэкранированную; слово данных с `|` не читается. Настоящая
  подстановка в двойных кавычках судится.
- Молчащее ожидание длиннее часа останавливало run Autopilot (`background-stalled`): `gh run watch` без `| tail` и раз в минуту; цикл e2e
  lock-а и заблокированного экрана печатают строку; lock main, `gate-queue` и `wave-gate check` — `timeout: 3500000` с повтором;
  `land --watch` — `LAND_WATCH_S=3000` с повтором (до конца он ничего не печатает).
- Deploy: вместо «Repeat it until…» — один фоновый вызов с циклом (строка раз в минуту, не больше 50 минут). Выбор: «готово» — в выводе
  `deploy.ci_run_check` есть `completed` и нет `in_progress` и `queued`; вывод команды profile не описывает.
- Test на тексты: слова о фоне — в том же абзаце или пункте списка; ловит и `gh run watch` без `--watch`, и «Repeat it until».
- `bash /…/land … --watch` отказан; тексты говорят, что guard знает перечисленные формы и молчит в любой версии `claude -p`.
- Короткий цикл со `sleep` при `timeout` больше 120000 отказан по-прежнему (слово Orchestrator-а).
- Красное до правки: `guard-pipe.test.sh` exit 1, 33 failed; после — exit 0, 469 passed. 35 мутантов (26 на guard, 9 на тексты), все
  красные, контроль зелёный: `#` внутри слова; вырезание без кавычек; кавычки (обе, одинарные, двойные), `\`, `$'…'` и `$( )`, обратные кавычки,
  комментарии не забиты; забито пробелами; перенос строки забит знаком; раздел 8 без циклов main, без новых циклов, со script-ами раздела 9;
  раздел 9 со script-ами раздела 2; подстановка из одинарных кавычек, экранированные `` ` `` и `$(`; потеряны `$( )` в кавычках и без,
  обратные кавычки (три места), `-c` и `eval`; слово с `|`; `land` через shell; тексты: «Repeat it until», deploy в foreground, `tail`, цикл
  без строки, два lock-а на 2 часа, deploy без печати, CI check и docs flush без слов о фоне. Мутант «в step 9 слова про `land` убраны» жив:
  в том же абзаце остаётся «in the background».
- Время hook-а (медиана 100, main/ветка): `git status` 29,4/29,2 мс, строка с `watch` 30,0/30,1, 4 KB со `sleep` 45,9/46,9.
- Те же файлы test-ов, что ниже, прогнаны заново на 14477a466: 51 shell-файл, 18 файлов vitest (1130 passed, 4 skipped), `pnpm lint`,
  `pnpm typecheck`, eval `--dry-run`, `check-feature-docs`, `story-check`, `evidence-check` — exit 0. Один промежуточный run до
  коммита был красным (`skill-blocks`, `wave-gate`, `plugin-neutral`: строка в lock-циклах и путь `scripts/` в случае test-а) — исправлено.

**Review, раунд 2** (correctness VERIFIED, tests REJECTED; коммит da17f7a2b):
- `LAND_WATCH_S` ограничивает только ожидание CI, а lock main `land` ждёт до 90 минут и молчит. Каждый вызов `land --watch` в skill-ах теперь
  имеет `timeout: 3500000` (`step-4-land-run-and-set`, `step-9-merge`, `step-1-preflight`, `step-5-report`, `step-4-land`); после предела —
  та же команда, с места в state-файле, и только когда первая кончилась. `harness/bin/land` не тронут; фраза в `harness.md` исправлена.
- Deploy-цикл ждёт при пустом выводе и пока есть `queued`, `in_progress`, `pending`, `waiting` или `requested`; нужный вывод
  `deploy.ci_run_check` назван в тексте. Цикл исполняется test-ом в bash (16 случаев); в zsh проверен руками.
- Test на тексты: предел `land --watch` читается (весь текст с прошлого блока; inline — абзац), слова о фоне — в том же предложении.
  Мутант «слова про `land` в step 9 убраны» теперь красный.
- `substs` без сброса между командами: случай добавлен, мутант красный.
- Файлы вне «Где в коде» сверх названных: `step-1-preflight.md`, `step-5-report.md` (слово review).
- `guard-pipe.test.sh` exit 0, 486 passed; 48 мутантов (35 прежних и 13 новых: 1 на guard, 12 на тексты), все красные, контроль зелёный. Сверка
  с main: 579 команд, мягче 0, строже 4. 51 shell-файл, 13 файлов vitest (976 passed, 4 skipped), `pnpm lint`, eval `--dry-run`,
  `pnpm typecheck`, `check-feature-docs`, `story-check`, `evidence-check` — exit 0.

**Review, раунд 3** (коммит 0fa71dc0f):
- Без run-а `gh run list --json` печатает `[]`, и deploy-цикл кончался на первом взгляде. Теперь он ждёт и при `[]`; случаи добавлены, мутант без
  `"[]"` красный в обоих файлах.
- `land` отпускает lock main только по сигналу, который может поймать; после SIGKILL lock считается брошенным через 90 минут — сказано в тексте.
- Контракт `deploy.ci_run_check` записан в `harness/profiles/README.md` (файл вне «Где в коде», слово review).
- `guard-pipe.test.sh` exit 0, 490 passed; 13 shell-файлов, 6 файлов vitest (833 passed, 1 skipped), `pnpm lint`, `pnpm typecheck`, eval
  `--dry-run`, `check-feature-docs`, `story-check`, `evidence-check` — exit 0.

Проверки (на 3f80cd4c6):
- красный test до правки: `bash harness/hooks/tests/guard-pipe.test.sh` — exit 1, 363 passed, 40 failed; после — exit 0, 401 passed;
- все 25 файлов `harness/hooks/tests/*.test.sh` — exit 0 (`guard-merge` 244, `guard-areas` 250, `guard-verification` 201, `rules-hooks` 386);
- 26 файлов `harness/bin/tests/`, которые читают тронутые skill-ы (`agents-text` 660, `epic-wave-ship-ticket` 751, `gate-queue` 53,
  `skill-blocks` 87, `skill-blocks-gate` 101, `start-context` 167, `plugin-neutral`, `wave-gate*`, `land`, `land-story` и другие) — exit 0;
- `node scripts/vitest-electron.mjs` на 18 файлах (страницы возможностей, guard, evals, plugin, dev-speed, agent-cost) — exit 0, 1130
  passed, 4 skipped;
- `pnpm lint`, `pnpm typecheck`, `pnpm eval:harness -- --changed origin/main --dry-run` — exit 0;
- 16 мутантов на `guard-pipe.test.sh`, все красные: без проверки `run_in_background`; без проверки Subagent-а; без проверки Codex; `sdk-cli`
  отказан; выключенные фоновые команды отказаны; Monitor отказан; предел `>=`; цикл без предела; `sleep` вне цикла; `land` без `--watch`
  (сначала был зелёным, получил test); без правила `land`; без `node … land`; без `watch gh`; без вырезания комментариев; раздел 8 без
  `gh run watch`; step 8 снова в foreground. Контроль без правки — exit 0;
- не запускались: gate fast, `pnpm test` целиком и e2e (слово брифа), платный eval, Windows — чтением: пути приводятся к `/`, `\r\n`
  убирается, `land.cmd` покрыт случаем.
