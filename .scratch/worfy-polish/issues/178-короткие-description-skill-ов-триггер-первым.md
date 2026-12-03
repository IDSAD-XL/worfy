# 178 — Короткие `description` skill-ов Harness, триггер первым: список skill-ов в пределе 8 000 знаков

Type: task
Status: done 2026-12-03T03:32Z
PR: #2556
Branch: worfy-polish/178
Blocked by: None — can start immediately
Source: решение владельца 2026-11-28 по worfy-harness-eval 06 (одноразовая статика SkillEvaluator по 35 skill-ам Harness,
PR #2350, «Итог», «Вопросы владельцу», вопрос 3: «да, сократить description, триггер первым»).

Кто: агент. Глубина review — `medium`. Не платформенный PR: frontmatter `SKILL.md` и contract test.

## Что происходит

- Claude Code и Codex кладут в контекст модели список skill-ов: имя и `description` каждого. Список имеет предел.
  SkillEvaluator 1.2.0 (`harness-check`, профили Claude Code 2.1.316 и Codex 0.166.0) дал всем 35 skill-ам
  `degraded`:
  - у 35 skill-ов 9 668 знаков `description`; список, когда окно модели неизвестно, вмещает 8 000;
  - `CC-LIST-BUDGET`: Claude Code укорачивает description. `CX-LIST-BUDGET`: Codex укорачивает, потом убирает
    description, потом выбрасывает skill-ы;
  - зависит от окна: при `--context-tokens 200000` Claude Code — degraded, Codex — loads; при `1000000` — оба loads;
  - skill-ы других plugin-ов той же сессии делят тот же предел; `harness-check` считает только `harness/skills/`.
- Пересчёт на origin/main `0bfb5e57d` (знаки значения `description` во frontmatter): 9 684. Из них:
  - 15 своих skill-ов — 6 668: `human-review-setup` 628, `ship-ticket` 608, `gate-queue` 548, `qmd` 514,
    `epic-wave` 475, `overnight-fix-loop` 463, `max-review` 460, `pr-fix` 446, `connect-project` 438, `owner-check` 429,
    `orchestrator-rules` 421, `tickets-to-tasks` 358, `product-ideas` 333, `continuous-audit` 279, `pr-reply` 268;
  - 20 скопированных skill-ов Matt Pocock — 3 016. Их файлы — копия 1.3.1 байт в байт, кроме правок из
    `harness/skills/THIRD_PARTY.md`. sha256 каждого файла закреплён в `test/contract/harness-third-party-skills.test.ts`
    (карта `UPSTREAM`).
- В description семи своих skill-ов есть плейсхолдеры в угловых скобках (`<folder>`, `<branch>`, `<epic>`):
  `connect-project`, `max-review`, `overnight-fix-loop`, `owner-check`, `pr-fix`, `pr-reply`, `ship-ticket`.
  SkillEvaluator Tier 1 дал на них High «description must not contain XML tags». Claude Code показывает их в списке
  skill-ов как `&lt;…&gt;`.
- Description, от которых зависят eval case-ы и test-ы (case без slash command-ы, модель выбирает skill по description):
  - `epic-wave`: `harness/bin/tests/epic-wave-ship-ticket.test.sh:80-86` требует в description четыре формы —
    «tickets NN, NN of epic X» первой, потом «Ticket-ы NN, NN эпика X», «волна N эпика X», «run wave N of epic X».
    Case `epic-wave-old-form` даёт модели «Ticket-ы 02, 04 эпика demo» без slash command-ы;
  - `product-ideas`: case `product-ideas` даёт «What should demo do after epic demo? Give me some ideas». Test
    `test/contract/harness-evals.test.ts:449-454` требует description длиннее 40 знаков и без
    `disable-model-invocation`;
  - `grilling` (скопированный): case `skill-grilling-trigger` — «Grill me on this plan».
  Остальные case-ы зовут skill slash command-ой (`/worfy:pr-fix …`, `/worfy:code-review …`), от description не зависят.
- worfy-harness-eval 14 (матрица срабатывания 22 skill-ов: 2 фразы «должен», 1 «не должен», open) будет мерить
  срабатывание по description; эта правка — её вход.

## Что строить

1. Цель: сумма `description` всех 35 skill-ов ≤ 6 000 знаков. Она опирается на spike: предел списка — 8 000 знаков,
   когда окно неизвестно. Запас ~2 000 — на skill-ы других plugin-ов в той же сессии, их `harness-check` не считает.
   Отдельного предела на один skill spike не даёт. Предел 300 на skill сам не хватит: 13 своих skill-ов длиннее 300 с
   пределом 300 дали бы в сумме 7 463.
2. Скопированные 20 skill-ов не трогать (см. вопрос ниже). Тогда 15 своих вместе ≤ 2 980 знаков, в среднем ~200.
3. Каждый новый description своего skill-а:
   - первым — триггер: что говорит пользователь или когда skill нужен («Use when …», команда, фраза);
   - потом — что skill делает, одной фразой;
   - без угловых скобок `<…>`: вместо `<owner>/<repo>#<N>` — `owner/repo#N` или слова;
   - сохраняет фразы, от которых зависят case-ы и test-ы (см. «Что происходит»); у `epic-wave` — четыре формы в том же
     порядке;
   - детали (откуда profile, какие команды, Silent mode) остаются в теле `SKILL.md`, не в description.
4. Contract test в `test/contract/harness-plugin.test.ts`:
   - сумма description `harness/skills/*/SKILL.md` ≤ 6 000 знаков;
   - в description своих skill-ов (не из `THIRD_PARTY.md`) нет `<` и `>`.
5. Есть ли в списке skill-ов Claude Code и Codex description skill-ов с `disable-model-invocation: true` (13 skill-ов,
   2 из них свои), spike не проверял: `harness-check` считает все 35. Цель 1 тоже считает все 35. Если docs Claude
   Code или Codex говорят, что такие description в список не идут, — записать это с источником в «Итог»; цель не
   меняется.

Вопрос владельцу (в «Итог», работу не держит): сокращать ли description и 20 скопированных skill-ов? Это правка
копии: запись в `THIRD_PARTY.md` и новые sha256 в `harness-third-party-skills.test.ts`. Без ответа копия не меняется;
цель 1 достижима и так.

## Где в коде

- `harness/skills/*/SKILL.md` 15 своих skill-ов — строка `description:` frontmatter-а.
- `harness/bin/tests/epic-wave-ship-ticket.test.sh:80-86`, `test/contract/harness-evals.test.ts:449-454` — фразы, которые
  нельзя потерять.
- `harness/skills/THIRD_PARTY.md` — какие 20 skill-ов скопированы.
- `test/contract/harness-plugin.test.ts` — новый test.

## Test-ы

- Новый test суммы и угловых скобок — красный до правки (9 684 > 6 000; семь description с `<…>`), зелёный после.
- `bash harness/bin/tests/epic-wave-ship-ticket.test.sh`, `bash harness/bin/tests/plugin-neutral.test.sh`,
  `bash harness/bin/tests/agents-text.test.sh` — exit 0.
- `test/contract/harness-evals.test.ts`, `harness-evals-run.test.ts`, `harness-third-party-skills.test.ts`,
  `harness-human-review-setup.test.ts`, `codex-compat.test.ts` — зелёные.
- Eval — по `~/.claude/worfy-harness/projects/worfy/rules-merge.md` («Платный `eval --changed` перед мержем PR с
  правками правил Harness — только с одобрения владельца на этот PR»):
  - `pnpm eval:harness -- --changed origin/main --dry-run` бесплатно — exit 0, план в описании PR. Правка 15 своих
    `SKILL.md` выберет 16 case-ов: `epic-wave-old-form`, `epic-wave-tickets`, `reviewer-verdict`,
    `human-review-setup-full`, `human-review-setup-refresh-declined`, `human-review-setup-short-history`,
    `no-os-screen-capture`, `ship-ticket-local-green`, `ship-ticket-pr-green-ci`, `pr-fix-checks`, `pr-fix-comments`,
    `pr-fix-conflicts`, `pr-fix-conflicts-silent`, `pr-reply-guards`, `pr-reply-three-threads`, `product-ideas`;
  - платный run без «да» владельца на этот PR не запускается;
  - описание PR называет полным run-ом этой правки worfy-harness-eval 05 (точка отсчёта: первый полный run 28 case-ов).
- SkillEvaluator: `harness-check` по 35 skill-ам без `--context-tokens`, в окружении, как в worfy-harness-eval 06 (venv
  из `mktemp -d`, без extra `llm`, `env -i`, `--no-llm`; удалить после) — без `CC-LIST-BUDGET` и `CX-LIST-BUDGET`.
  Модель не вызывается.

## Готово, когда

- [ ] Сумма description 35 skill-ов ≤ 6 000 знаков; до и после, по skill-ам, и команда счёта — в «Итог».
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/harness-plugin.test.ts` exit 0 · mac - · 293b62823f1b5cdb2d2264a028eb099edf5898b4
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/harness-plugin.test.ts` exit 0 · mac - · 96d008de3e29cbe0ddcb6986077639ff0213ef88
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/harness-plugin.test.ts` exit 0 · mac - · 5575a97e4c0a0833d70882cee8b35fc4e9bf2a3c
  - evidence: review pass · PR #2556 · - - · ddd2980956f7084bf8aeb711cfe997339602f068
- [ ] Description каждого своего skill-а начинается с триггера и без `<…>`; фразы case-ов `epic-wave-old-form` и
      `product-ideas` и четыре формы `epic-wave` на месте.
  - evidence: test-run pass · `bash harness/bin/tests/epic-wave-ship-ticket.test.sh` exit 0, `node scripts/vitest-electron.mjs test/contract/harness-evals.test.ts` exit 0 · mac - · 293b62823f1b5cdb2d2264a028eb099edf5898b4
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/harness-plugin.test.ts test/contract/harness-evals.test.ts` exit 0, `bash harness/bin/tests/epic-wave-ship-ticket.test.sh` exit 0 · mac - · 96d008de3e29cbe0ddcb6986077639ff0213ef88
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/harness-plugin.test.ts test/contract/harness-evals.test.ts` exit 0 · mac - · 5575a97e4c0a0833d70882cee8b35fc4e9bf2a3c
  - evidence: review pass · PR #2556 · - - · ddd2980956f7084bf8aeb711cfe997339602f068
- [ ] Contract test суммы и угловых скобок есть, красный до правки, зелёный после.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/harness-plugin.test.ts` exit 1 before the edit, exit 0 after · mac - · 293b62823f1b5cdb2d2264a028eb099edf5898b4
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/harness-plugin.test.ts` exit 0 · mac - · 96d008de3e29cbe0ddcb6986077639ff0213ef88
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/harness-plugin.test.ts` exit 0 · mac - · 5575a97e4c0a0833d70882cee8b35fc4e9bf2a3c
  - evidence: review pass · PR #2556 · - - · ddd2980956f7084bf8aeb711cfe997339602f068
- [ ] `harness-check` по 35 skill-ам — без `CC-LIST-BUDGET` и `CX-LIST-BUDGET`; exit code и вывод — в «Итог».
  - evidence: test-run pass · `skillevaluator harness-check <skill> -v --json <file>` on 35 skills, exit 0, no LIST-BUDGET of Claude Code and Codex · mac - · 293b62823f1b5cdb2d2264a028eb099edf5898b4
  - evidence: test-run pass · `skillevaluator harness-check <skill> -v --json <file>` on 35 skills, exit 0, no LIST-BUDGET of Claude Code and Codex · mac - · 96d008de3e29cbe0ddcb6986077639ff0213ef88
  - evidence: test-run pass · `skillevaluator harness-check <skill> -v --json <file>` on 35 skills, exit 0, no LIST-BUDGET of Claude Code and Codex · mac - · 5575a97e4c0a0833d70882cee8b35fc4e9bf2a3c
  - evidence: review pass · PR #2556 · - - · ddd2980956f7084bf8aeb711cfe997339602f068
- [ ] `pnpm eval:harness -- --changed origin/main --dry-run` — exit 0, план в описании PR; описание PR называет
      worfy-harness-eval 05 полным run-ом; платного run-а без «да» владельца нет.
  - evidence: test-run pass · `pnpm eval:harness -- --changed origin/main --dry-run` exit 0 · mac - · 293b62823f1b5cdb2d2264a028eb099edf5898b4
  - evidence: test-run pass · `pnpm eval:harness -- --changed origin/main --dry-run` exit 0 · mac - · 96d008de3e29cbe0ddcb6986077639ff0213ef88
  - evidence: review pass · PR #2556 · - - · ddd2980956f7084bf8aeb711cfe997339602f068
- [ ] Вопрос о 20 скопированных skill-ах — в «Итог».
  - evidence: review pass · PR #2556 · - - · ddd2980956f7084bf8aeb711cfe997339602f068
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/47015106234/job/143955788596 · ci - · ddd2980956f7084bf8aeb711cfe997339602f068

## Итог

Сделано 2026-12-03, агент. В 15 своих skill-ах изменена только строка `description:`; 20 скопированных не тронуты. Сумма по 35
skill-ам — 5 980 знаков, было 9 684. Запас до предела test-а — 20 знаков: новый или более длинный description потребует сократить
другой.

| Skill | Было | Стало | Skill | Было | Стало |
|---|---|---|---|---|---|
| `connect-project` | 438 | 184 | `overnight-fix-loop` | 463 | 145 |
| `continuous-audit` | 279 | 141 | `owner-check` | 429 | 205 |
| `epic-wave` | 475 | 201 | `pr-fix` | 446 | 208 |
| `gate-queue` | 548 | 234 | `pr-reply` | 268 | 165 |
| `human-review-setup` | 628 | 165 | `product-ideas` | 333 | 186 |
| `max-review` | 460 | 222 | `qmd` | 514 | 207 |
| `orchestrator-rules` | 421 | 267 | `ship-ticket` | 608 | 219 |
| | | | `tickets-to-tasks` | 358 | 215 |

Свои вместе — 6 668 → 2 964. Скопированные — 3 016, без изменений: `code-review` 419, `codebase-design` 265, `to-tickets` 247,
`research` 238, `wayfinder` 197, `prototype` 179, `diagnosing-bugs` 156, `grilling` 152, `domain-modeling` 151, `tdd` 149,
`to-spec` 149, `improve-codebase-architecture` 125, `grill-with-docs` 106, `writing-for-agents` 103, `to-questionnaire` 88,
`handoff` 86, `teach` 61, `grill-me` 51, `wait-what` 50, `retro` 44.

Счёт — знаки значения без внешних кавычек, так же считает test. Команда из корня репозитория:

```bash
node -e 'const fs=require("fs");let s=0;for(const d of fs.readdirSync("harness/skills")){const p="harness/skills/"+d+"/SKILL.md";if(!fs.existsSync(p))continue;const n=/^description: (.*)$/m.exec(fs.readFileSync(p,"utf8"))[1].replace(/^(["\x27])(.*)\1$/,"$2").length;s+=n;console.log(n,d)}console.log(s)'
```

**Что выпало из триггеров.** Ни одной фразы в кавычках, которую говорит человек. Выпали:
- `epic-wave`: «`/worfy:epic-wave tickets 05, 06 of epic X`» — дубль первой формы «tickets NN, NN of epic X» и имени skill-а. Четыре
  формы стоят в прежнем порядке, «прогони волну N эпика X» — пятой;
- аргументы slash command-ы: `connect-project` (`<folder> <full|silent>`, `--draft-only`), `max-review` (`<branch>`),
  `overnight-fix-loop` (`<modules>`), `owner-check` (все семь; они же в `argument-hint`), `pr-fix` (`<checks|conflicts|comments>
  <owner>/<repo>#<N> [<sha>]`), `pr-reply` (`<owner>/<repo>#<N>`). Сами команды остались, аргументы описаны в теле `SKILL.md`;
- `human-review-setup`: месячное напоминание worfy (оно шлёт тот же `--refresh`); `gate-queue`: «worfy Autopilot шлёт, когда нет Wave»
  (он шлёт саму команду); `max-review` и `gate-queue`: номер раздела `epic-wave`;
- `orchestrator-rules`: «when the orchestrator rules name one of these sections» и имена разделов Quota, Long output, Ticket status
  (правила называют skill по имени, а моменты стоят словами человека); `qmd`: «Phase 0, перед планом Ticket-а»; `ship-ticket`:
  `tickets.path` с примером пути.

**Находка по дороге.** В прежнем description `ship-ticket` «` #`» в «review #237 — low» по YAML начинает комментарий: список skill-ов
Claude Code обрывался на «wrote ("review». Фраза сохранена, значение взято в одинарные кавычки.

**`harness-check`.** SkillEvaluator 1.2.0 (как в worfy-harness-eval 06), venv Python 3.12 в `node_modules/.w178/venv`, без extra `llm`
(`anthropic`, `openai`, `litellm` не установлены), окружение запуска — один `PATH`. Модель не вызывалась. По 35 skill-ам
`harness-check <skill> -v --json …`, без `--context-tokens`: exit 0 у всех, `CC-LIST-BUDGET` и `CX-LIST-BUDGET` — ни у одного
(«35 skills … 5,978 desc chars»). Claude Code — `loads` у всех 35, Codex — у 34, `epic-wave` — degraded из-за `CX-SHELL-READ`. Те же 35 на копии
`origin/main`: exit 0 у всех, обе причины у всех 35. Осталось не про этот Ticket: `CX-SHELL-READ` у `epic-wave`, `CX-CLAUDE-ONLY` у
`handoff`, `owner-check`, `teach`; `CP-LIST-BUDGET` у Copilot (число skill-ов больше 32). `HOME` отдельным не делался: guard worktree
отказал команде, которая его задаёт; `harness-check` пишет только файл `--json`. Папка `node_modules/.w178` остаётся в дереве.

**`disable-model-invocation` и список (пункт 5).** Docs Claude Code, <https://code.claude.com/docs/en/skills>, таблица «Control who
invokes a skill»: при `disable-model-invocation: true` «Description not in context, full skill loads when invoked». То есть в списке
Claude Code этих 13 description нет. Там же: предел списка — 1 % окна, на один skill — 1 536 знаков. Docs Codex,
<https://learn.chatgpt.com/docs/build-skills>: при `allow_implicit_invocation: false` skill не вызывается сам; есть ли его description
в списке, не сказано; предел — 2 % окна или 8 000 знаков, когда окно неизвестно. Обе страницы прочитаны через сводку WebFetch, не
дословно. Цель не менялась: test считает все 35.

**Вопрос владельцу.** Сокращать ли description и 20 скопированных skill-ов (3 016 знаков)? Это правка копии: запись в
`THIRD_PARTY.md` и новые sha256 в `harness-third-party-skills.test.ts`. Без ответа копия не меняется.

**Выборы там, где Ticket молчит.** Окончания пунктов «в любом языке» вместо «or the same words in the user's language». Кавычки
внутри description остались двойными: ими записаны фразы человека. Test принимает description только на одной строке (раунд 2).

**Где Ticket устарел.** worfy-harness-eval 05 (первый полный run 28 case-ов) и 14 (матрица срабатывания) закрыты до этой правки:
обе мерили прежние description. Dry run выбирает 62 case-а, а не 16: матрица добавила `trigger-*`. Полного платного run-а этой правки
не было; матрицу по ней прогнал Orchestrator — ниже.

**Матрица срабатывания (run Orchestrator-а, head `9e9a7f936`, тексты до раунда 2).** 66 case-ов, 198 run-ов, 14.66 USD по ценам API:
61 прошёл. Ниже 0.8: `trigger-diagnosing-bugs-1` 0.50 и `-2` 0.50 (оба 0 из 3), `trigger-domain-modeling-1` 0.67,
`trigger-orchestrator-rules-1` 0.67, `trigger-writing-for-agents-1` 0.50. Из этих skill-ов description менялся только у
`orchestrator-rules`; остальные три — скопированные, их текст прежний.

Baseline на main `efc8c8ec5`, те же пять case-ов, 1.03 USD: `diagnosing-bugs-1` 2 из 3, `-2` 0 из 3, `domain-modeling-1` 2 из 3,
`orchestrator-rules-1` 1 из 3, `writing-for-agents-1` 0 из 3. Оценка 0.50 — это 0 из 3, 0.67 — 1 из 3, 0.83 — 2 из 3: как на main `diagnosing-bugs-2`,
`orchestrator-rules-1` и `writing-for-agents-1`; ниже, чем на main, `diagnosing-bugs-1` и `domain-modeling-1`, их текст прежний. Повтор на `306eb3ce9`, 27 case-ов
skill-ов с изменённым текстом и два контрольных, 7.31 USD: все свои skill-ы прошли, `orchestrator-rules-1` 0.83 (2 из 3), все
«not» — 3 из 3. Контрольные (скопированные, не тронуты): `diagnosing-bugs-1` 1 из 3, `domain-modeling-1` 2 из 3 — шум трёх run-ов;
`diagnosing-bugs` — это worfy-polish 187. Матрица на `9e9a7f936` — 14.66 USD, всего 23.0 USD по ценам API. Текст
`orchestrator-rules` после раунда 3 Orchestrator меряет ещё раз на новом head.

**Доработка после review, раунд 2.**
- Test: description — одна строка с закрытой кавычкой, у своих и скопированных. `>`/`|`, строка-продолжение, пустая строка после
  значения, « #» и «: » без кавычек красные, каждая со своим сообщением. Разбор — helper `readDescription`, 21 строка-литерал.
- Превышение суммы печатает длины по skill-ам от самой длинной и что делать. Description своего skill-а начинается с `Use `.
- `orchestrator-rules` называет моменты словами человека («mark a ticket claimed, blocked or done», tests, lint, build, вывод агента,
  конец сессии): промах был на «Mark ticket 03 of epic demo as blocked by ticket 01.». `ship-ticket` — «start or resume work on it» и
  «Carries the work», чтобы не забирать отметку статуса; «a project ticket».
- `tickets-to-tasks`: вернулся `/worfy:wayfinder`; `qmd`: «ADRs», «as the first search on Haiku»; `gate-queue`: условие роли отдельной
  фразой. Место — за счёт хвостов `connect-project`, `continuous-audit`, `epic-wave`, `human-review-setup`; фразы в кавычках целы.
- В `orchestrator-rules` назван, кто его зовёт: «before tests» без этого звал бы skill в каждом Subagent-е.

**Доработка после review, раунд 3.** «Use in a main session» подходило и Product Session, и Session Assistant-а, которым правила
Orchestrator-а не даются; теперь «Use as the orchestrator to mark a ticket …». В двойных кавычках test принимает после `\` только
escape-ы YAML. Страница `docs/features/skills-agents-and-hooks.md` называет новое условие; перевод не тронут.

**Проверки.**
- Красный test сначала: `node scripts/vitest-electron.mjs test/contract/harness-plugin.test.ts` — exit 1, 2 failed (9684 > 6000; семь
  skill-ов с `<…>`); после правки — exit 0, 18 passed.
- 14 файлов contract и unit test-ов, которые читают `SKILL.md` (в них `harness-evals`, `harness-evals-run`,
  `harness-third-party-skills`, `harness-human-review-setup`, `codex-compat`), — exit 0, 1 283 passed, 5 skipped.
- `bash harness/bin/tests/<…>.test.sh` по одному: `epic-wave-ship-ticket`, `plugin-neutral`, `agents-text`, `review-depth`,
  `max-review`, `owner-check`, `gate-queue`, `start-context`, `skill-positional-tokens`, `silent-mode`, `project-connect`,
  `skill-blocks`, `skill-blocks-gate`, `review-history`; `harness/hooks/tests/rules-hooks.test.sh` — exit 0.
- `pnpm eval:harness -- --changed origin/main --dry-run` — exit 0. `pnpm typecheck`, `pnpm lint` — exit 0. Весь `pnpm test` не
  запускался (бриф): его гоняет CI.
- 8 мутантов, все красные: длинный description; `<N>` в своём; свёрнутое значение с `<x>` на второй строке; выросший скопированный;
  `THIRD_PARTY.md` без `research`; пустой description; `epic-wave` без «волна N эпика X»; `ship-ticket` без review чужого PR. Первые
  варианты двух (скопированный +6 знаков — в пределе; `retro`, которое раздел называет дважды) были слабы и заменены.
- Раунд 2: `harness-plugin.test.ts` — exit 0, 41 passed; 10 файлов test-ов, которые читают `SKILL.md`, — exit 0, 1 108 passed,
  4 skipped; те же 15 shell test-ов, `harness-check` (0 из 35 с LIST-BUDGET), dry run, `pnpm typecheck`, `pnpm lint` — exit 0.
  17 мутантов красные: 7 — изменённый текст `SKILL.md` в памяти test-а (без кавычек у `ship-ticket`; пустая строка и `<owner>`; `>-`;
  «Use on: »; +100 знаков; не с `Use`; скопированный на двух строках), 10 — правила helper-а.
- Раунд 3: `harness-plugin.test.ts` и `harness-evals.test.ts` — exit 0, 621 passed; `plugin-neutral`, `agents-text`, `harness-check`
  (0 из 35), `pnpm typecheck`, `pnpm lint` — exit 0; мутант «любой escape в двойных кавычках» красный.
