# 177 — `epic-wave/SKILL.md` (163 KB) — на файлы шагов, как `ship-ticket`, без изменения поведения

Type: task
Status: done 2026-12-03T07:17Z
PR: #2564
Branch: worfy-polish/177
Blocked by: None — can start immediately
Source: решение владельца 2026-11-28 по worfy-harness-eval 06 (одноразовая статика SkillEvaluator по 35 skill-ам Harness,
PR #2350, «Итог», «Вопросы владельцу», вопрос 2: «да, делить `epic-wave/SKILL.md` на файлы шагов, как `ship-ticket`»).

Кто: агент. Глубина review — `medium`. Платформенный PR: правит shell test-ы `harness/bin/tests/`, они идут и на
Windows (Git Bash); verdict Windows — CI job `check/windows`.

## Что происходит

- `harness/skills/epic-wave/SKILL.md` — 162 984 байт, 2 103 строки, один файл. Разделы (байты на origin/main
  `0bfb5e57d`):
  - frontmatter и вступление, строки 1-23 — 1 906;
  - `## 0. Profile`, строки 24-140 — 8 900;
  - `## 1. Preflight`, 141-366 — 16 460;
  - `## 2. Dispatch`, 367-546 — 14 341;
  - `## 3. Verification gate`, 547-921 — 27 261;
  - `## 4. Merge by policy`, 922-1910 — около 81 000;
  - `## 5. Report`, 1911-2000 — 5 977;
  - `## How to resume a wave`, 2001-2103 — 7 085.
- SkillEvaluator 1.2.0 (`harness-check`, профиль Codex 0.166.0) дал на нём `CX-SHELL-READ`: файл ~40 746 tokens; если
  модель читает его через shell, Codex оставляет только начало и конец вывода сверх ~10K tokens. Совет SkillEvaluator —
  `SKILL.md` до ~40 000 байт, детали в отдельных файлах.
- `harness/skills/ship-ticket/` уже так устроен: `SKILL.md` (14 216 байт) — индекс шагов. В нужном месте стоит строка
  `` Read `${CLAUDE_PLUGIN_ROOT}/skills/ship-ticket/<file>.md` <когда> `` (например, `SKILL.md:200`, `:204`). Рядом — 27
  файлов шагов (`step-7-review.md`, `step-8-pr-and-ci.md`, …).
- Shell test-ы читают такой skill целиком через `skill_text` (`harness/bin/tests/skill-text.sh:16`). Helper ставит на
  место каждой строки `` Read `${CLAUDE_PLUGIN_ROOT}/skills/<skill>/<file>` `` текст этого файла без его строки
  заголовка и пустой строки после неё (regex — строка 26, описание — строки 1-14). Так
  `epic-wave-ship-ticket.test.sh:16` уже собирает `ship-ticket`.
- Текст `epic-wave` проверяют, читая `SKILL.md` напрямую:
  - shell: `harness/bin/tests/epic-wave-ship-ticket.test.sh` (`EW`, строка 10: description — строки 80-86, разделы
    `## 0.`…`## 5.` — строка 96, текст раздела 1 — строки 89-91, бриф и раздел 2 — строки 171-185),
    `skill-blocks-world.sh:89` (`WAVE`, блоки кода для `skill-blocks.test.sh` и `skill-blocks-gate.test.sh`),
    `wave-gate-world.sh:8` (`SKILL`, для `wave-gate*.test.sh`), `agents-text.test.sh`, `decision-log.test.sh`,
    `land.test.sh`, `max-review.test.sh`, `review-depth.test.sh`, `silent-mode.test.sh`, `wave-brief.test.sh`;
    `harness/hooks/tests/rules-hooks.test.sh`;
  - `harness/bin/tests/plugin-neutral.test.sh:52`: исключение `'skills/epic-wave/SKILL.md|tickets 05, 06'` привязано к
    пути файла;
  - TypeScript: `test/contract/harness-evals.test.ts:316` берёт из `SKILL.md` строки шаблона брифа (`Ticket: <F
    tickets.path for NN>`, `Files: <exact list>`, `Wave neighbours' files …`);
    `test/contract/harness-evals-run.test.ts` (карта покрытия), `test/contract/harness-plugin.test.ts:67`,
    `test/contract/ci-scope-e2e.test.ts:152`, `test/contract/ci-workflow.test.ts:1005`,
    `test/contract/e3-owner-check.test.ts:137`, `test/contract/harness-migrate.test.ts:292` — по пути файла.
- Другие файлы Harness ссылаются на разделы: `harness/skills/gate-queue/SKILL.md`, `harness/skills/ship-ticket/SKILL.md`,
  `step-7-review.md`, `step-9-merge.md`, `pipeline-stages.md`, `harness/skills/max-review/SKILL.md`,
  `harness/skills/overnight-fix-loop/SKILL.md`, `harness/lib/verdict.cjs`, `harness/profiles/README.md`. Grader-ы eval-ов
  `harness/evals/epic-wave-tickets/graders/02-dispatched.md:9` и `epic-wave-old-form/graders/02-dispatched.md` цитируют
  «skills/epic-wave/SKILL.md, section 2».
- `harness/evals/lib/coverage.json` связывает `skills/epic-wave/SKILL.md` с тремя case-ами: `epic-wave-tickets`,
  `epic-wave-old-form`, `reviewer-verdict`. Каждый файл под `harness/skills/` должен стоять в case-е или в `uncovered`
  (`test/contract/harness-evals-run.test.ts:680-697`).

## Что строить

1. `epic-wave/SKILL.md` — индекс, как у `ship-ticket`:
   - frontmatter (`name`, `description`) не меняется;
   - вступление и заголовки `## 0.`…`## 5.`, `## How to resume a wave` остаются в `SKILL.md`: на них ссылаются
     другие файлы, test-ы и grader-ы;
   - тело раздела (или его часть) уходит в файл шага рядом. На его месте — одна строка
     `` Read `${CLAUDE_PLUGIN_ROOT}/skills/epic-wave/<file>.md` <когда> `` в форме, которую узнаёт `skill_text`;
   - файл шага начинается строкой заголовка и пустой строкой, как файлы `ship-ticket`: `skill_text` их снимает.
2. Предел размера: `SKILL.md` ≤ 40 000 байт, каждый файл шага ≤ 40 000 байт (порог `CX-SHELL-READ`). Раздел 4
   (около 81 000 байт) — минимум на три файла, по его подразделам: например, local merge и merge в очередь, `land` и Evidence
   lines, Code story и epic story, push run и batch CI, deploy и cleanup. Имена — `step-<N>-<что>.md`, как у
   `ship-ticket`.
3. Без изменения поведения: собранный `skill_text` текст нового `SKILL.md` совпадает со старым `SKILL.md` байт в байт.
   Слова не правятся, разделы не переставляются. Новые строки `Read …` — единственное отличие нового `SKILL.md`, и
   `skill_text` их заменяет.
4. Test-ы, которые читают `SKILL.md` напрямую, читают собранный текст (`skill_text`) или нужный файл шага. Ни одна
   проверка не удаляется и не ослабляется. Исключение `plugin-neutral.test.sh:52` идёт за текстом в его новый файл.
   `harness-evals.test.ts:316` читает строки брифа из файла, где они теперь лежат.
5. `coverage.json`: каждый файл шага — в тех case-ах из трёх, чей run его читает (как у файлов `ship-ticket`), или в
   `uncovered` с причиной.
6. Ссылки на разделы в других файлах остаются верными: заголовки не уходят из `SKILL.md`. Ссылку на текст, который
   ушёл в файл шага, — поправить на файл шага, если она называет строку или подраздел.

## Где в коде

- `harness/skills/epic-wave/SKILL.md` и новые `harness/skills/epic-wave/step-*.md`.
- `harness/skills/ship-ticket/SKILL.md` — образец индекса.
- `harness/bin/tests/skill-text.sh` — `skill_text`.
- Test-ы из «Что происходит»; `harness/evals/lib/coverage.json`.

## Test-ы

- Проверки, что сторожат текст skill-а, — все exit 0:
  - `bash harness/bin/tests/plugin-neutral.test.sh`;
  - `bash harness/bin/tests/epic-wave-ship-ticket.test.sh`, `skill-blocks.test.sh`, `skill-blocks-gate.test.sh`,
    `wave-gate.test.sh`, `wave-gate-heartbeat.test.sh`, `wave-gate-lock.test.sh`, `wave-brief.test.sh`,
    `agents-text.test.sh`, `decision-log.test.sh`, `land.test.sh`, `max-review.test.sh`, `review-depth.test.sh`,
    `silent-mode.test.sh`; `bash harness/hooks/tests/rules-hooks.test.sh`;
  - `test/contract/harness-evals.test.ts`, `harness-evals-run.test.ts`, `harness-plugin.test.ts`,
    `ci-scope-e2e.test.ts`, `ci-workflow.test.ts`, `e3-owner-check.test.ts`, `harness-migrate.test.ts`.
- Новая проверка (в `epic-wave-ship-ticket.test.sh`): размер `SKILL.md` и каждого `step-*.md` — ≤ 40 000 байт; каждая
  строка `Read …` ведёт к существующему файлу. Красная на нынешнем `SKILL.md`.
- Сверка без изменения поведения: `skill_text` нового `SKILL.md` против `git show origin/main:harness/skills/epic-wave/SKILL.md`
  — `cmp` exit 0. Команда и exit code — в «Итог» и в описании PR.
- Eval — по `~/.claude/worfy-harness/projects/worfy/rules-merge.md` («Платный `eval --changed` перед мержем PR с
  правками правил Harness — только с одобрения владельца на этот PR»):
  - `pnpm eval:harness -- --changed origin/main --dry-run` бесплатно — exit 0 и план в описании PR. Сейчас он выберет
    три case-а: `epic-wave-tickets`, `epic-wave-old-form`, `reviewer-verdict`;
  - платный run без «да» владельца на этот PR не запускается;
  - описание PR называет полным run-ом этой правки worfy-harness-eval 05 (точка отсчёта: первый полный run 28 case-ов).
- SkillEvaluator: `harness-check` по `harness/skills/epic-wave` в окружении, как в worfy-harness-eval 06 (venv из
  `mktemp -d`, без extra `llm`, `env -i`, `--no-llm`; удалить после) — без `CX-SHELL-READ`. Модель не вызывается.

## Готово, когда

- [ ] `epic-wave/SKILL.md` — индекс с заголовками разделов и строками `Read …`; он и каждый файл шага ≤ 40 000 байт;
      размеры до и после — в «Итог».
  - evidence: test-run pass · `bash harness/bin/tests/epic-wave-ship-ticket.test.sh` exit 0 (737 passed; red on the old SKILL.md: 2 failed) · mac - · 2a7ba98a5d3fc4fe81c3dbfd33930fdf458be3cc
  - evidence: test-run pass · `bash harness/bin/tests/epic-wave-ship-ticket.test.sh` exit 0 (751 passed; the timing pins red before the rewording: 12 failed) · mac - · 48710b8ccb91eebc4bed6e8b63b790155b6bc96f
  - evidence: review pass · PR #2564 · - - · a0e23ca1bf7dc5ba46762b0c8c6ca8820a3607ea
- [ ] `skill_text` нового `SKILL.md` байт в байт равен старому `SKILL.md` (`cmp` exit 0 в «Итог»).
  - evidence: test-run pass · `skill_text` of the new SKILL.md against `git show origin/main:harness/skills/epic-wave/SKILL.md`: `cmp` exit 0 (181071 bytes both) · mac - · 2a7ba98a5d3fc4fe81c3dbfd33930fdf458be3cc
  - evidence: test-run pass · `skill_text` of the new SKILL.md against `git show origin/main:harness/skills/epic-wave/SKILL.md`: `cmp` exit 0 (181071 bytes both) · mac - · 48710b8ccb91eebc4bed6e8b63b790155b6bc96f
  - evidence: review pass · PR #2564 · - - · a0e23ca1bf7dc5ba46762b0c8c6ca8820a3607ea
- [ ] Все test-ы из «Test-ы» — exit 0; новая проверка размера красная до правки; ни одна проверка не удалена.
  - evidence: test-run pass · `bash <test>` of the 15 shell tests of the ticket one at a time, exit 0 each; `node scripts/vitest-electron.mjs` of its 7 contract files and harness-evals-story exit 0 (1236 passed) · mac - · 2a7ba98a5d3fc4fe81c3dbfd33930fdf458be3cc
  - evidence: test-run pass · review round 1: `bash <test>` of epic-wave-ship-ticket, plugin-neutral, agents-text, review-depth, start-context, skill-blocks exit 0; `node scripts/vitest-electron.mjs` of harness-evals, harness-evals-run, harness-plugin exit 0 (768 passed) · mac - · 48710b8ccb91eebc4bed6e8b63b790155b6bc96f
  - evidence: review pass · PR #2564 · - - · a0e23ca1bf7dc5ba46762b0c8c6ca8820a3607ea
- [ ] `coverage.json` знает каждый файл шага; `pnpm eval:harness -- --changed origin/main --dry-run` — exit 0, план в
      описании PR; описание PR называет worfy-harness-eval 05 полным run-ом; платного run-а без «да» владельца нет.
  - evidence: test-run pass · `pnpm eval:harness -- --changed origin/main --dry-run` exit 0; `node scripts/vitest-electron.mjs test/contract/harness-evals-run.test.ts` exit 0 · mac - · 2a7ba98a5d3fc4fe81c3dbfd33930fdf458be3cc
  - evidence: test-run pass · `pnpm eval:harness -- --changed origin/main --dry-run` exit 0; `node scripts/vitest-electron.mjs test/contract/harness-evals-run.test.ts` exit 0 · mac - · 48710b8ccb91eebc4bed6e8b63b790155b6bc96f
  - evidence: review pass · PR #2564 · - - · a0e23ca1bf7dc5ba46762b0c8c6ca8820a3607ea
- [ ] `harness-check` по `epic-wave` — без `CX-SHELL-READ`, exit code и вывод в «Итог».
  - evidence: test-run pass · `skillevaluator harness-check harness/skills/epic-wave -v` (1.2.0) exit 0, no CX-SHELL-READ; the old SKILL.md gives it · mac - · 2a7ba98a5d3fc4fe81c3dbfd33930fdf458be3cc
  - evidence: test-run pass · `skillevaluator harness-check harness/skills/epic-wave -v` (1.2.0) exit 0, no CX-SHELL-READ · mac - · 48710b8ccb91eebc4bed6e8b63b790155b6bc96f
  - evidence: review pass · PR #2564 · - - · a0e23ca1bf7dc5ba46762b0c8c6ca8820a3607ea
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/47052351408/job/144078737025 · ci - · a0e23ca1bf7dc5ba46762b0c8c6ca8820a3607ea

## Итог

`epic-wave/SKILL.md` — индекс: frontmatter, вступление, раздел 0, заголовки всех разделов и 13 строк `Read …`. Тела разделов 1–5
и «How to resume a wave» — в 13 файлах `step-*.md` рядом, слово в слово.

**Размеры, байты.** До: `SKILL.md` — 181 071 (в ticket-е 162 984 на `0bfb5e57d`, с тех пор skill вырос). После: `SKILL.md` — 14 724;
`step-1-preflight.md` — 19 104; `step-2-dispatch.md` — 19 547; `step-3-verification-gate.md` — 15 748;
`step-3-findings-and-rework.md` — 14 157; `step-4-local-merge-and-queue.md` — 7 262; `step-4-checks-before-merge.md` — 18 242;
`step-4-land.md` — 15 601; `step-4-code-story.md` — 9 373; `step-4-land-run-and-set.md` — 13 803;
`step-4-push-run-and-batch-ci.md` — 13 273; `step-4-order-deploy-and-documents.md` — 12 085; `step-5-report.md` — 8 840;
`step-resume.md` — 7 952.

**Без изменения поведения.** `skill_text harness/skills/epic-wave/SKILL.md new.md` — exit 0; `cmp` с `git show
origin/main:harness/skills/epic-wave/SKILL.md` — exit 0, оба 181 071 байт (origin/main `dab484189`).

**`harness-check`.** SkillEvaluator 1.2.0 (`uv pip install skillevaluator==1.2.0`, Python 3.12, venv в `node_modules/` worktree-а),
`env -i PATH=/usr/bin:/bin skillevaluator harness-check harness/skills/epic-wave -v` — exit 0, «6 of 6 load», Claude Code 2.1.316 и
Codex 0.166.0 — loads, `CX-SHELL-READ` нет (0 строк). Тот же запуск на старом `SKILL.md` — exit 0, `CX-SHELL-READ` есть.
Новая заметка только у Hermes: `HM-LINKED-LAYOUT` (файлы вне `references/`) — раскладка та же, что у `ship-ticket`.

Выбор там, где ticket молчит:
- Раздел 0 остался в `SKILL.md`: он нужен в начале каждой Wave. Вступления разделов 3 и 4 тоже: они говорят, когда раздел идёт.
- Раздел 3 — на два файла (gate; находки, verdict и rework), раздел 4 — на семь, разрез только перед заголовком жирным или целым
  абзацем. Каждая строка `Read …` раздела 4 называет подразделы файла их заголовками, чтобы ссылка вида «section 4, "Merge with
  land"» находила файл. «How to resume a wave» — `step-resume.md`: номера у раздела нет, имя — под маску `step-*.md`.
- Строка `Plugin root:` в файлах шагов называет `/skills/epic-wave/`. `start-context.test.sh` (в списке ticket-а его нет) требовал в
  ней `/skills/ship-ticket/` для любого skill-а; теперь — имя своего skill-а, проверка строже.
- Новая проверка шире просьбы: заголовки стоят в самом `SKILL.md`, каждый файл папки назван ровно одной строкой `Read`, файл шага
  начинается строкой заголовка и пустой строкой.
- `plugin-neutral.test.sh`: текст «tickets 05, 06» стоял в двух местах одного файла, теперь в двух файлах — исключений два.
- Проверки «этого текста нет» в shell test-ах читают собранный текст: на одном индексе они стали бы зелёными сами собой.
  `skill-positional-tokens.test.sh` читает только `SKILL.md`, как и у `ship-ticket`: Claude Code подставляет аргументы только в него.
- `coverage.json`: шаги 1, 2 и 5 — у `epic-wave-tickets` и `epic-wave-old-form` (grader-ы читают dispatch и ответ Wave);
  `step-3-verification-gate.md` — у `reviewer-verdict`: этот case проверяет ответ verifier-а, которого файл запускает; сам run файла не читает,
  но без этой связи правка раздела 3 перестала бы выбирать case. Остальные девять — в `uncovered` с причиной. Какие файлы run читает
  на деле, проверит только платный run.
- Ссылки, которые называют подраздел, блок или строку, названы файлом шага: `ship-ticket` (`SKILL.md`, `step-9`, `step-11`),
  `gate-queue`, `overnight-fix-loop`, `TICKETS.md`, комментарий `wave-gate`, `prompt.md` и `02-dispatched.md` двух case-ов, английские
  страницы `gate-and-github`, `projects`, `code-stories`, `evidence`. Ссылки на раздел целиком не тронуты: заголовок на месте.
  Из-за этих правок план `--changed` шире трёх case-ов ticket-а. Не тронуты `lib/verdict.cjs` (называет skill, а не подраздел;
  правка комментария добавила бы в план `pr-fix-*` и другие case-ы), комментарии `src/` и русские страницы (перевод может отставать).

Проверки:
- `epic-wave-ship-ticket.test.sh` на старом `SKILL.md` — exit 1, 2 failed (размер; нет строк `Read`); после — exit 0, 737 passed.
- По одному, exit 0: `plugin-neutral` (38), `skill-blocks` (87), `skill-blocks-gate` (101), `wave-gate` (80), `wave-gate-heartbeat`
  (25), `wave-gate-lock` (27), `wave-gate-merge` (60), `wave-gate-screen` (25), `wave-gate-lock-killed` (5), `wave-brief` (45),
  `agents-text` (660), `decision-log` (152), `land` (131), `max-review` (80), `review-depth` (105), `silent-mode` (101),
  `rules-hooks` (386), `start-context` (167), `skill-positional-tokens` (45), `gate-queue` (53), `verdict` (63), `tickets-root` (26),
  `skills-allowed` (15).
- `node scripts/vitest-electron.mjs`: семь файлов ticket-а и `harness-evals-story` — exit 0, 1236 passed, 9 skipped; десять файлов о
  страницах, trail-е и skill-ах — exit 0, 341 passed. `pnpm typecheck`, `pnpm lint` — exit 0.
- `pnpm eval:harness -- --changed origin/main --dry-run` — exit 0; платного run-а не было.
- 13 мутантов, 13 красные: `Read` на несуществующий файл; файл шага больше 40 000 байт; заголовок ушёл из `SKILL.md`; нет строки
  заголовка файла; лишний файл без `Read`; `Read` в другой форме; предложение правила выпало из файла шага; `Plugin root:` чужого
  skill-а; запрещённый текст в файле шага; изменён блок gate full; файла нет в `coverage.json`; нет строки брифа в `step-2`; номер
  ticket-а в другом файле.
- Не запускались: gate fast и `pnpm test` целиком (слово брифа) — пункт 6 за CI; Windows — CI job `check/windows`.

**Ревью, раунд 1** (test-ы — VERIFIED, поведение — REJECTED на c221574ba: часть строк `Read` давала текст позже, чем он нужен). Правлены
только слова строк `Read` (12 из 13); `skill_text` их снимает, `cmp` с `origin/main` — exit 0, 181 071 байт. `SKILL.md` — 16 569 байт,
файлы шагов не тронуты. Вопрос к каждой строке: какой более ранний момент, режим или остановка Wave требует абзаца этого файла.

| Файл | Когда нужен раньше своего шага или вне его |
|---|---|
| `step-1-preflight.md` | нигде раньше: раздел 1 идёт первым, resume кончается им же; строка не изменена |
| `step-2-dispatch.md` | «Model and effort» — до scout-а раздела 1; вопросы и остановки для владельца, ручные пункты — и в resume, до первого агента |
| `step-3-verification-gate.md` | «Gate depth» (аргумент, поле, цена) — до dispatch; `eco` — маленький ticket без implementer-а; resume — счёт раундов |
| `step-3-findings-and-rework.md` | `EARLY:`, красный CI до verifier-а, красный Check, передача маленького ticket-а (раздел 2), красный отчёт другой машины (раздел 1, `request`), resume |
| `step-4-local-merge-and-queue.md` | блок ожидания CI — в разделе 3 до verifier-а; max review, люди (`awaiting-merge`) и замок для commit-а документов — в Wave без merge |
| `step-4-checks-before-merge.md` | как только PR `VERIFIED` (без `agent-review` — зелёный CI), кто бы ни мержил; ответ Check после Wave; resume |
| `step-4-land.md` | flush очереди документов в разделах 1 и 5 с кодом не 0 или с задержанной записью; `batch`, `local-green`, `merge_gate` — не нужен |
| `step-4-code-story.md` | раньше не нужен (до первого run-а `land`); Silent — шаг дописывает orchestrator после run-а |
| `step-4-land-run-and-set.md` | `request` — gate full базы в разделе 1; Silent — Evidence lines до `ticket done`, кто бы ни мержил; resume — `land` на старом файле |
| `step-4-push-run-and-batch-ci.md` | красный push run после последнего merge (час на починку, rerun, revert); `batch` — после последнего merge кода |
| `step-4-order-deploy-and-documents.md` | конфликт и `mergeStateStatus` — до первого rework и ожидания CI; документы, Silent commit, cleanup — в Wave без merge (`awaiting-merge`, все отклонены) |
| `step-5-report.md` | любая остановка Wave (`wave-finished 'stopped: …'`), Update worfy |
| `step-resume.md` | новая сессия Wave — раньше любого другого файла (`wave-brief` — первая команда) |

- Ничего не вырезано в отдельный файл: «Gate depth» и «Model and effort» нужны почти каждой Wave, а файл целиком она всё равно
  прочтёт. Цена — раздел 3 (16 KB) читается до dispatch.
- Test-ы: слова момента всех 13 строк и порядок строк закреплены в `epic-wave-ship-ticket.test.sh`. До правки — exit 1, 739 passed,
  12 failed; после — exit 0, 751 passed. Порядок был верным, его сторожит мутант.
- Мутанты: 22 из 22 красные. В том числе оба из ревью: момент заменён на `later.` (по одному на каждую из 13 строк) и
  `step-4-land` переставлен с `step-4-land-run-and-set`. Ещё: перестановка шагов 1 и 2, выпавшие «before the dispatch», scout,
  «merges nothing», «stops for any other reason», `awaiting-merge`, `EARLY:`, `coverage.json` без gate у `epic-wave-tickets`.
- `coverage.json`: `step-3-verification-gate.md` теперь и у `epic-wave-tickets`, `epic-wave-old-form`: он читается до dispatch.
- Мелочи: комментарий `harness/bin/ticket` называет файл шага (из-за него в план `--changed` вошли case-ы, что идут через `bin/ticket`);
  `evidence.md` — второй файл (Silent mode); `skills-agents-and-hooks.md` говорит и об `epic-wave`. Не тронуты комментарии
  `harness/bin/land:188` и `:2390` (подразделы «The epic story», «Merge with land» без файла шага): `land` — verification path вне trail-а.
- Снова, exit 0: `epic-wave-ship-ticket` (751), `plugin-neutral`, `agents-text` (660), `review-depth` (105), `start-context`,
  `skill-blocks` (87), `skill-positional-tokens` (45), `ticket-evidence` (87), `ticket-header` (111), `ticket-mark` (57),
  `tickets-root` (26); vitest трёх contract-файлов — 768 passed, 4 skipped; `check-feature-docs`, `pnpm lint`, `pnpm typecheck`, dry-run
  eval-а, `harness-check` (без `CX-SHELL-READ`).
