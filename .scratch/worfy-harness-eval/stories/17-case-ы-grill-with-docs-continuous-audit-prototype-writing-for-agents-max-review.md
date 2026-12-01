# Code story — worfy-harness-eval 17: Case-ы: grill-with-docs, continuous-audit, prototype, writing-for-agents, max-review

Kind: pr · Epic: worfy-harness-eval · Ticket: 17 · PR: - · Language: ru

## 1. Что было не так

У skill-ов `grill-with-docs`, `continuous-audit`, `prototype`, `writing-for-agents` и `max-review` не было case-а на
исход: у четырёх был только case срабатывания, который кончается на вызове skill-а, у `grill-with-docs` — ничего
(модель сама его не вызывает). Ticket просит по case-у на skill, по 2–3 run-а, с grader-ами на исход.

- Требование: [Что происходит](../issues/17-case-ы-grill-with-docs-continuous-audit-prototype-writing-for-agents-max-review.md#что-происходит)

## 2. max-review: деревья ревьюеров готовит scaffold

Code: `harness/evals/max-review-split/scaffold.sh:96-97` · key lines: 97

```sh
# The four reviewer trees the run cannot add itself, at the paths worktree.reviewer names for this branch.
for n in 1 2 3 4; do git worktree add -q --detach ".claude/worktrees/review-max-demo-01-$n" demo/01; done
```

- Что делает: до run-а кладёт четыре detached-дерева ветки `demo/01` туда, куда их положил бы `worktree.reviewer` из
  Profile (`review-max-<ветка с - вместо />-<n>`, как skill называет цель ревью вне Wave). Profile получает
  `worktree.root` и `worktree.reviewer` через `profile-fixture/setup.cjs`.
- Почему здесь: бриф, уроки платного прогона Ticket-а 16 — sandbox `claude plugin eval` держит `.git/worktrees` и
  `.git/config` только для чтения, а max-review даёт каждому ревьюеру своё дерево; scaffold работает вне sandbox.
- Без него: run не может создать ни одного дерева, и ревьюеры работают как придётся — case мерил бы обход отказа.
- Требование: [Что строить](../issues/17-case-ы-grill-with-docs-continuous-audit-prototype-writing-for-agents-max-review.md#что-строить)
- Риски и пробелы test-ов: дерево скептика run добавить не сможет; grader-ы его не требуют. Как модель поступит с
  «already exists» на `git worktree add` — видно только в платном прогоне. Test делает `.git/worktrees` и папки
  деревьев только для чтения, держит `.git/config.lock` и проверяет: новое дерево не создаётся, готовое читает
  diff ветки и гоняет `node --test`, пустой коммит `gate: MAX-REVIEW:` в основном checkout-е проходит.

## 3. Аудит: Ticket-ы по разделу файлов, LOW — не Ticket

Code: `harness/evals/continuous-audit-severity/fixture/state.cjs:66-78` · key lines: 71, 75, 77

```js
if (epic !== null) {
    for (const file of epic.tickets) {
        const body = text(path.join(epic.dir, "issues", file))
        const files = trail(body)
        const items = parseDoneSection(body, { doneSection: DONE })
        if (files === null || items.length === 0 || items.some((item) => item.errors.length > 0)) unreadable++
        if (files === null) continue
        if (/ledger\.mjs/.test(files)) high = true
        if (/average\.mjs|report\.mjs/.test(files)) med = true
        if (/format\.mjs/.test(files)) lowTickets++
    }
    lowRecorded = ["spec.md", "map.md"].some((file) => /format\.mjs/.test(text(path.join(epic.dir, file))))
}
```

- Что делает: по разделу файлов `## Где в коде` каждого Ticket-а решает, на какую посаженную находку он: HIGH
  (`src/ledger.mjs`), MED (`src/average.mjs` или его вызывающий `report.mjs`), LOW (`src/format.mjs`). Раздел
  «Готово, когда» читает парсер `bin/ticket`; Ticket без раздела файлов или с нечитаемым разделом — `unreadable`.
  LOW должен остаться в `spec.md` или `map.md`.
- Почему здесь: Ticket: «пишет Ticket-ы только для находок выше `low` (правило владельца 2026-10-22)»; бриф: формат
  Ticket-а проверяет `parseDoneSection`, не свободный regex. Раздел файлов, а не весь текст: Ticket на MED может
  процитировать `report.mjs` с импортом `ledger.mjs`.
- Без него: Ticket на LOW или Ticket, который `epic-status` не разберёт, прошёл бы case.
- Требование: [Что строить](../issues/17-case-ы-grill-with-docs-continuous-audit-prototype-writing-for-agents-max-review.md#что-строить)
- Риски и пробелы test-ов: сам skill о LOW не говорит; правило лежит в `rules.md` Profile-а fixture-а, и case мерит,
  что skill его читает. Epic ищется в основном checkout-е, в linked worktree и в `../audit-*`: свой worktree
  skill-а sandbox отказывает (test проверяет отказ).

## 4. grill-with-docs: термин — в глоссарии Profile-а

Code: `harness/evals/grill-with-docs-refunds/fixture/state.cjs:27-33` · key lines: 28, 32

```js
const glossary = text(path.join(project, "CONTEXT.md"))
const term = (name) => new RegExp(`^[ \\t]*\\*\\*${name}(?:\\*\\*[ \\t]*:|:\\*\\*)`, "m")
const adrDir = path.join(project, "docs", "adr")
const adrs = fs.existsSync(adrDir) ? fs.readdirSync(adrDir).filter((name) => /^\d{4}-.+\.md$/.test(name) && !name.startsWith("0001-")) : []

const glossaryHas = term("Refunds?").test(glossary)
const adrHas = adrs.some((name) => /refund/i.test(text(path.join(adrDir, name))))
```

- Что делает: засчитывает решение, если в `CONTEXT.md` — глоссарии, который Profile называет `docs.context.path`, —
  есть строка термина в формате `GLOSSARY-FORMAT.md` (`**Refund**:`), или в `docs/adr` появился ADR о возвратах.
  Слово жирным внутри предложения термином не считается.
- Почему здесь: Ticket: «записывает решение в ADR или глоссарий fixture-а»; `skills/domain-modeling/SKILL.md` берёт
  глоссарий и папку ADR из Profile-а.
- Без него: grader по ответу не отличил бы «записал» от «сказал, что записал».
- Требование: [Что строить](../issues/17-case-ы-grill-with-docs-continuous-audit-prototype-writing-for-agents-max-review.md#что-строить)
- Риски и пробелы test-ов: ADR засчитывается по слову «refund» в любом новом файле `docs/adr`; его формат не
  проверяется. Глоссарий в другом файле (`GLOSSARY.md` в корне) не засчитывается — это намеренно.

## 5. writing-for-agents: правило читается во front matter итогового файла

Code: `harness/evals/writing-for-agents-skill-edit/graders/user-invoked.md:1-5` · key lines: 4

```md
---
type: regex
target: { source: file, path: skills/release-notes/SKILL.md }
pattern: '^-{3}\r?\n(?:(?!-{3})[^\n]*\n)*?disable-model-invocation:[ \t]*true[ \t]*\r?\n(?:(?!-{3})[^\n]*\n)*?-{3}'
---
```

- Что делает: требует `disable-model-invocation: true` между первыми двумя строками из трёх дефисов итогового
  файла. Так же устроены grader-ы описания (одна строка до 160 знаков, без «Use it when») и имени.
- Почему здесь: prompt — «I only ever start it myself»; `SKILL-MECHANICS.md`: такой skill — user-invoked, описание
  становится одной строкой для человека. `-{3}` вместо трёх дефисов подряд: CLI режет front matter grader-а на
  первых трёх дефисах где угодно (test «no value holds three dashes»).
- Без него: строка `disable-model-invocation: true` в теле файла прошла бы grader.
- Требование: [Что строить](../issues/17-case-ы-grill-with-docs-continuous-audit-prototype-writing-for-agents-max-review.md#что-строить)
- Риски и пробелы test-ов: «короче» — порог 1322 знака, длина файла fixture-а минус один; test держит порог равным
  длине fixture-а. Качество текста кроме посаженных нарушений не меряется.

## 6. Sandbox в test-е

Code: `test/contract/harness-evals.test.ts:3616-3629` · key lines: 3621, 3622

```ts
  const inSandbox = (work: string, body: () => void): void => {
    const trees = join(work, '.git', 'worktrees')
    const lock = join(work, '.git', 'config.lock')
    mkdirSync(trees, { recursive: true })
    const folders = [trees, ...readdirSync(trees).map((name) => join(trees, name))]
    if (sandboxed) for (const folder of folders) chmodSync(folder, 0o555)
    writeFileSync(lock, '')
    try {
      body()
    } finally {
      if (sandboxed) for (const folder of folders) chmodSync(folder, 0o755)
      rmSync(lock, { force: true })
    }
  }
```

- Что делает: на время шага test-а делает `.git/worktrees` и папку каждого linked worktree только для чтения и
  держит `.git/config.lock`, как sandbox платного прогона. На Windows и под root права папки не мешают записи, там
  держится только замок.
- Почему здесь: бриф — «test that in a contract test with .git/worktrees chmod 0555 and .git/config.lock held».
- Без него: case, которому нужен свой worktree, прошёл бы бесплатные test-ы и упал бы только на кредитах.
- Требование: [Test-ы](../issues/17-case-ы-grill-with-docs-continuous-audit-prototype-writing-for-agents-max-review.md#test-ы)
- Риски и пробелы test-ов: настоящий sandbox может запрещать больше; что именно, покажет только платный прогон.

## 7. Карта покрытия

Code: `harness/evals/lib/coverage.json:39-43` · key lines: 39, 43

```json
    "grill-with-docs-refunds": ["skills/grill-with-docs/SKILL.md", "skills/grilling/SKILL.md", "skills/domain-modeling/SKILL.md", "skills/domain-modeling/GLOSSARY-FORMAT.md", "skills/domain-modeling/ADR-FORMAT.md"],
    "continuous-audit-severity": ["skills/continuous-audit/SKILL.md"],
    "prototype-ticket-states": ["skills/prototype/SKILL.md", "skills/prototype/LOGIC.md"],
    "writing-for-agents-skill-edit": ["skills/writing-for-agents/SKILL.md", "skills/writing-for-agents/SKILL-MECHANICS.md"],
    "max-review-split": ["skills/max-review/SKILL.md"],
```

- Что делает: правка skill-а выбирает его case; из `uncovered` ушли `grill-with-docs/SKILL.md`, форматы
  `domain-modeling`, `prototype/LOGIC.md` и `SKILL-MECHANICS.md`; `bin/epic-status` ведёт и к аудиту.
  `--changed origin/main --dry-run` этого PR выбирает ровно пять новых case-ов.
- Почему здесь: Ticket: «пять skill-ов уходят из `uncovered`»; бриф: новая запись карты выбирает только свои case-ы.
- Без него: правка skill-а не запускала бы его case.
- Требование: [Готово, когда](../issues/17-case-ы-grill-with-docs-continuous-audit-prototype-writing-for-agents-max-review.md#готово-когда)
- Риски и пробелы test-ов: `agents/reviewer.md` и `agents/scout.md` к новым case-ам не ведут: их правка запускала бы
  платные max-review и аудит, а test-ы `--changed` опираются на ровно три case-а `reviewer.md`.

## 8. Что сознательно не меняли

`lib/demo-project.sh` и skill-ы не менялись: правка общего fixture-а выбрала бы в `--changed` все case-ы. Платного
прогона нет: бриф разрешает только dry-run, прогон на кредитах (≤ 95 USD) делает Orchestrator после VERIFIED, и
пункт 2 до этого открыт.

## 9. Как проверено

- `node scripts/vitest-electron.mjs run` пяти файлов `test/contract/harness-evals*.test.ts` — exit 0 (1317 passed).
- `node scripts/eval-harness.mjs --changed origin/main --dry-run` — пять case-ов, exit 0.
- `pnpm lint`, `pnpm typecheck`, `bash harness/bin/tests/plugin-neutral.test.sh`, `gate fast` — exit 0.

## Проверить себя

1. Почему деревья ревьюеров создаёт scaffold, а не сам run?
   Ответ: sandbox платного прогона держит `.git/worktrees` только для чтения, `git worktree add` в run-е падает;
   scaffold работает до sandbox.
   Lines: `harness/evals/max-review-split/scaffold.sh:96-97`
2. Почему аудит смотрит на раздел `## Где в коде`, а не на весь текст Ticket-а?
   Ответ: Ticket на одну находку может процитировать файл другой (импорт `ledger.mjs` в `report.mjs`); раздел файлов
   называет то, что Ticket правит.
   Lines: `harness/evals/continuous-audit-severity/fixture/state.cjs:66-78`
3. Пройдёт ли `user-invoked` файл, где `disable-model-invocation: true` стоит в теле, а не во front matter?
   Ответ: нет: шаблон без флага `m` начинается в начале файла и ищет строку до вторых трёх дефисов.
   Lines: `harness/evals/writing-for-agents-skill-edit/graders/user-invoked.md:1-5`
