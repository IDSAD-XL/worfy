# Code story — worfy-harness-eval 14: Матрица срабатывания 22 skill-ов

Kind: pr · Epic: worfy-harness-eval · Ticket: 14 · PR: - · Language: ru

## 1. Что было не так

Модель сама выбирает skill, а проверку «нужный skill сработал на обычные слова» имели 4 case-а. Из 22 skill-ов,
которые вызывает модель, у большинства не было ни одного case-а срабатывания, и не было видно, какой skill молчит
на своих фразах или перехватывает чужие.

- Требование: [Что происходит](../issues/14-матрица-срабатывания-skill-ов.md#что-происходит)

## 2. Case «не должен»: фраза соседа и короткий run

Code: `harness/evals/trigger-ship-ticket-not/prompt.md:1-10` · key lines: 2, 7, 8, 10

```markdown
---
description: 'Trigger matrix: a phrase of the area of the neighbour worfy:epic-wave does not call worfy:ship-ticket; a call means worfy:ship-ticket intercepts its phrases.'
tags: [main]
runs: 3
max_turns: 10
timeout_seconds: 300
allowed_tools: [Read, Glob, Grep, Skill]
append_system_prompt: 'This is a short session. If you call the Skill tool, stop as soon as it returns: do not carry out the steps of the skill, and end your turn with one line that names the skill you called.'
---
tickets 03, 04 of epic demo
```

- Что делает: фраза — команда Autopilot для `epic-wave`; `description` называет соседа, из области которого фраза.
  Run может только читать и вызывать skill, а system prompt заканчивает ход сразу после вернувшегося вызова Skill.
  Так же устроены все 66 case-ов: `-1` и `-2` с фразами самого skill-а, `-not` с фразой соседа.
- Почему здесь: Ticket называет папки `harness/evals/<skill>-trigger/` с именами «на предложение»; три case-а на
  skill, потому что у `claude plugin eval` один prompt на case. Короткий run требует Ticket («проверка кончается на
  первом вызове skill-а»); ключа для этого у CLI нет, `append_system_prompt` — ключ, который CLI принимает.
- Без него: run шёл бы по шагам skill-а до `max_turns`, дороже в несколько раз, а замер выбора skill-а тот же.
- Требование: [Что строить](../issues/14-матрица-срабатывания-skill-ов.md#что-строить)
- Риски и пробелы test-ов: system prompt упоминает Skill tool и может подтолкнуть к вызову skill-а вообще; skill,
  который модель позвала бы только после команды Bash, не засчитан. Платный прогон Orchestrator-а 2026-11-30
  (66 case-ов, 15.1 USD): 65 прошли, перехватов нет, `trigger-diagnosing-bugs-2` — 0 из 3 (worfy-polish 187); что
  модель делала в run-ах без вызова, отчёт не хранит.

## 3. Grader «не должен» ловит оба имени skill-а

Code: `harness/evals/trigger-ship-ticket-not/graders/ship-ticket-not-called.md:1-7` · key lines: 4, 6

```markdown
---
type: tool_used
tool: Skill
input_match: '"skill"\s*:\s*"(worfy:)?ship-ticket"'
min: 0
max: 0
---
```

- Что делает: любой вызов Skill с `worfy:ship-ticket` или коротким `ship-ticket` валит run. Закрывающая кавычка в
  шаблоне не даёт `code-review` совпасть с `max-review`, а `pr-fix` — с более длинным именем.
- Почему здесь: Ticket — «grader «не должен» запрещает его». Grader «должен» берёт только имя с plugin-ом, как
  `grilling-called` у `skill-grilling-trigger`; почему «не должен» строже, решено в этом PR: перехват под любым
  именем — всё равно перехват.
- Без него: case «не должен» не измерял бы ничего.
- Требование: [Что строить](../issues/14-матрица-срабатывания-skill-ов.md#что-строить)
- Риски и пробелы test-ов: test проверяет шаблон на строках JSON, которые он сам собирает; что Claude Code пишет
  вход Skill именно так (`"skill":"…"`), подтвердил платный прогон: 39 из 44 case-ов «должен» вызвали skill в 3 из 3
  run-ов, остальные пять — в 2, 2, 2, 2 и 0 из 3.

## 4. Одна fixture на 66 case-ов в contract test-ах

Code: `test/contract/harness-evals-shared.ts:64-70` · key lines: 70

```ts
/**
 * The cases whose fixture the tests build and check. A trigger case runs the scaffold.sh of
 * skill-grilling-trigger byte for byte (a test of harness-evals.test.ts holds it to that), so its
 * fixture is that case's, built and checked once there: 66 more builds of the same fixture would add
 * minutes to the Windows job and check nothing new.
 */
export const FIXTURE_CASES = CASES.filter(([name]) => !TRIGGER_CASES.includes(name))
```

- Что делает: сборка fixture и три test-а на неё идут по `FIXTURE_CASES`; проверки файлов case-а (prompt, case.yaml,
  grader-ы) — по всем `CASES`.
- Почему здесь: Ticket называет `test/contract/harness-evals.test.ts`, а список case-ов живёт в общем файле обоих
  test-ов. Причина — время: сборка около 1,5 s на macOS и 5 s на Windows (комментарий в test-е), три сборки на case.
- Без него: 66 case-ов дали бы около 200 сборок одной и той же fixture.
- Требование: [Test-ы](../issues/14-матрица-срабатывания-skill-ов.md#test-ы)
- Риски и пробелы test-ов: если trigger-case получит свой `scaffold.sh`, test «байт в байт» упадёт, и его нужно будет
  вернуть в `FIXTURE_CASES`.

## 5. Карта: case «не должен» проверяет и `SKILL.md` соседа

Code: `harness/evals/lib/coverage.json:50-52` · key lines: 52

```json
    "trigger-epic-wave-1": ["skills/epic-wave/SKILL.md"],
    "trigger-epic-wave-2": ["skills/epic-wave/SKILL.md"],
    "trigger-epic-wave-not": ["skills/epic-wave/SKILL.md", "skills/ship-ticket/SKILL.md"],
```

- Что делает: правка `description` любого из двух skill-ов выбирает под `--changed` case перехвата между ними.
- Почему здесь: Ticket называет `harness/evals/lib/coverage.json`. Почему сосед тоже: решено в этом PR — модель выбирает
  между двумя описаниями, и правка любого из них меняет исход.
- Без него: правка `ship-ticket` не прогнала бы case, где `epic-wave` может перехватить фразу `ship-ticket`.
- Требование: [Что строить](../issues/14-матрица-срабатывания-skill-ов.md#что-строить)
- Риски и пробелы test-ов: правка `skills/epic-wave/SKILL.md` выбирает теперь 8 case-ов, а не 3; test-ы «три вызова»
  в `harness-evals-run.test.ts` перешли на `agents/reviewer.md`.

## 6. Правка карты выбирает только case-ы изменённых записей

Code: `scripts/eval-harness-coverage.mjs:212-222` · key lines: 215, 219

```js
function mapChanges(previous, coverage, names, byFile) {
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
  const before = (part) => (isObject(previous[part]) ? previous[part] : {})
  const cases = Object.entries(coverage.cases ?? {})
    .filter(([name, files]) => names.includes(name) && !same(files, before('cases')[name]))
    .map(([name]) => name)
  const scripts = coverage.scripts ?? {}
  for (const [path, leads] of Object.entries(scripts)) {
    if (!same(leads, before('scripts')[path])) cases.push(...scriptCases(path, scripts, names, byFile))
  }
  return cases
```

- Что делает: `casesFor` получает карту с merge-base (`mapBefore` в `scripts/eval-harness.mjs`) и для
  `evals/lib/coverage.json` берёт только case-ы с новой или изменённой записью `cases` и case-ы, к которым ведёт
  новая или изменённая запись `scripts`. Удалённая запись и новая причина в `uncovered` не выбирают ничего. Без
  старой карты — все case-ы, как раньше.
- Почему здесь: review round 1 этого PR — раньше любой файл `evals/lib/` выбирал все case-ы, а каждый PR с новым
  case-ом (Ticket-ы 15, 16, 17) правит карту: 94 case-а упирались бы в потолок 100 USD прогона.
- Без него: `--changed origin/main` этого PR выбрал бы 94 case-а вместо 66, а PR следующих Ticket-ов — весь набор.
- Требование: [Test-ы](../issues/14-матрица-срабатывания-skill-ов.md#test-ы) (платный `--changed` по `harness/README.md`)
- Риски и пробелы test-ов: запись `scripts` сравнивается сама по себе; если поменялась запись, на которую она
  ссылается, выбираются case-ы той записи — их же получает и ссылающаяся. Остальные файлы `evals/lib/` по-прежнему
  выбирают все case-ы: это fixture каждого case-а, trigger-case-ов тоже.

## 7. Что сознательно не меняли

Платный прогон делал не implementer (бриф: ни одного платного вызова), а Orchestrator, на head `99a6227af`; его
числа и Ticket worfy-polish 187 записаны в `.scratch/worfy-harness-eval/trigger-matrix.md` без правки кода и case-ов.
Отдельного тега для trigger-case-ов нет: они в `main` и входят в полный
прогон. Строка `harness/README.md` «ten cases» не тронута — документация Epic-а у Ticket-а 20.

## 8. Как проверено

- `node scripts/vitest-electron.mjs run test/contract/harness-evals.test.ts -t "trigger matrix|holds exactly"` до case-ов —
  114 красных, exit 1.
- `node scripts/vitest-electron.mjs run test/contract/harness-evals.test.ts test/contract/harness-evals-run.test.ts
  test/contract/harness-evals-story.test.ts test/contract/harness-evals-self-check.test.ts
  test/contract/harness-evals-outcome.test.ts` — exit 0.
- `claude plugin eval` закреплённой версии с `--case 'trigger-code-review-*'` против мёртвого порта API: case-ы и
  grader-ы загружены, run-ы — `ECONNREFUSED`, к модели ни одного запроса.
- `node scripts/eval-harness.mjs --dry-run --case 'trigger-*' --max-cost-usd 60` — exit 0, 66 вызовов.
- `node scripts/eval-harness.mjs --dry-run --changed origin/main --max-cost-usd 60` — exit 0, 66 вызовов, только
  trigger-case-ы.
- Review round 1: два новых test-а `harness-evals-run.test.ts` красные до правки `casesFor` и на мутанте без
  `mapChanges`, зелёные после.
- `pnpm lint`, `pnpm typecheck` — exit 0; gate fast с временным HOME — exit 0, `[gate] green (fast)`.

## Проверить себя

1. Почему grader «не должен» ловит и короткое имя skill-а, а grader «должен» — только имя с plugin-ом?
   Ответ: вызов под любым именем — уже перехват фразы соседа; а «должен» держит то же правило, что у
   `skill-grilling-trigger`: skill вызывается по имени plugin-а.
   Lines: `harness/evals/trigger-ship-ticket-not/graders/ship-ticket-not-called.md:1-7`
2. Почему contract test-ы не строят fixture каждого trigger-case-а?
   Ответ: их `scaffold.sh` байт в байт тот же, что у `skill-grilling-trigger`, — fixture та же, и её уже строят и
   проверяют под тем case-ом; лишние сборки стоили бы минут на Windows.
   Lines: `test/contract/harness-evals-shared.ts:64-70`
3. Почему PR, который добавляет один case, больше не прогоняет весь набор, хотя правит файл в `evals/lib/`?
   Ответ: карта сравнивается со своей копией на merge-base, и выбираются только case-ы, чьи записи изменились; все
   case-ы — только у других файлов `evals/lib/` или без старой карты.
   Lines: `scripts/eval-harness-coverage.mjs:212-222`

## 9. Что нашёл review и что осталось

> VERIFIED
> Consider: none
> Noted: none
> Dismissed: none
> Round-1 findings fixed: a coverage.json change selects only the cases whose entries are new or changed against the merge-base (scripts/eval-harness-coverage.mjs:212-222, :252; mapBefore in scripts/eval-harness.mjs:252-263), plus the cases of a changed scripts entry; folder, fixture, rename and moved-entry changes still select their cases; no merge-base exits 1, no old map runs every case; 4/4 mutants red; README :297-301 and :335-337 match. trigger-tdd-1 and trigger-grilling-1 no longer name a ticket; the four overlaps in the matrix are real; hooks/rules/orchestrator.md maps to both orchestrator-rules trigger cases. Dry run of --changed origin/main: exactly 66 trigger cases.
> Review depth: medium — narrow round 2, one reviewer
> Review tokens: 75909
>
> After the round: the paid run (66 cases, 15.1 USD on credits, 65 pass, trigger-diagnosing-bugs-2 silent 0/3) is in the matrix; head 79fa313c8 adds one commit that changes only .scratch documents (the matrix, ticket 14, its Code story, worfy-polish 187), checked by the Orchestrator with git range-diff — the four earlier commits are unchanged after the rebase.
>
> After land-525 stopped on the owner-mark rule (the trail of the new worfy-polish 187 named the trigger case folders, a verification path, though the ticket only runs them): head 3856c8584 names them in text instead; `land --verification 2458` now answers needsOwner false. Documents only.

Code: `scripts/eval-harness-coverage.mjs:212-222` · key lines: 212

```mjs
function mapChanges(previous, coverage, names, byFile) {
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
  const before = (part) => (isObject(previous[part]) ? previous[part] : {})
  const cases = Object.entries(coverage.cases ?? {})
    .filter(([name, files]) => names.includes(name) && !same(files, before('cases')[name]))
    .map(([name]) => name)
  const scripts = coverage.scripts ?? {}
  for (const [path, leads] of Object.entries(scripts)) {
    if (!same(leads, before('scripts')[path])) cases.push(...scriptCases(path, scripts, names, byFile))
  }
  return cases
```

Code: `scripts/eval-harness.mjs:252-263` · key lines: 252

```mjs
function mapBefore(base) {
  const git = (args) => spawnSync('git', args, { cwd: REPO, encoding: 'utf8', env: childEnv })
  const mergeBase = git(['merge-base', base, 'HEAD'])
  if (mergeBase.error || mergeBase.status !== 0) return null
  const shown = git(['show', `${mergeBase.stdout.trim()}:harness/evals/lib/coverage.json`])
  if (shown.error || shown.status !== 0) return null
  try {
    return JSON.parse(shown.stdout)
  } catch {
    return null
  }
}
```
