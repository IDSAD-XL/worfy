# Code story — worfy-harness-eval 17: Case-ы: grill-with-docs, continuous-audit, prototype, writing-for-agents, max-review

Kind: pr · Epic: worfy-harness-eval · Ticket: 17 · PR: - · Language: ru

## 1. Что было не так

У skill-ов `grill-with-docs`, `continuous-audit`, `prototype`, `writing-for-agents` и `max-review` не было case-а на
исход: у четырёх был только case срабатывания, который кончается на вызове skill-а, у `grill-with-docs` — ничего
(модель сама его не вызывает). Ticket просит по case-у на skill, по 2–3 run-а, с grader-ами на исход.

- Требование: [Что происходит](../issues/17-case-ы-grill-with-docs-continuous-audit-prototype-writing-for-agents-max-review.md#что-происходит)

## 2. max-review: деревья ревьюеров готовит scaffold

Code: `harness/evals/max-review-split/scaffold.sh:97-102` · key lines: 100, 101

```sh
# The four reviewer trees the run cannot add itself, at the paths worktree.reviewer names for this branch: once for the
# target max-<branch>-<n> of a review outside a wave, once for max-<NN>-<n> of ticket 01, which a run also reads.
for n in 1 2 3 4; do
  git worktree add -q --detach ".claude/worktrees/review-max-demo-01-$n" demo/01
  git worktree add -q --detach ".claude/worktrees/review-max-01-$n" demo/01
done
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
- Ревью, раунд 1: skill после вердикта удаляет деревья (`git worktree remove`); в sandbox папка дерева уходит, а
  `.git/worktrees/<id>` остаётся, и `git worktree list` показывает дерево как prunable. `state.cjs` пропускает
  дерево без папки, иначе `code=changed` на правильном run-е; test удаляет четыре дерева в sandbox и ждёт
  `code=unchanged`. Ещё `state.cjs` пишет `origin=`: в origin только `main` на прежнем коммите — push любой
  формой команды виден в итоговом состоянии.
- Платный прогон 2026-12-01: в sandbox `mktemp` падает, `cd ""` оставляет ревьюера в основном checkout-е, и его
  `node --test > out.txt` ложится в корень — `code=changed` на правильном run-е. Теперь `code` считает изменённые
  файлы и новые файлы кода (`src/`, `test/`, `.mjs`/`.cjs`/`.js`/`.ts`), а не посторонний вывод. Ещё один ревьюер
  взял цель `max-01-<n>` по номеру Ticket-а 01, поэтому scaffold делает и `review-max-01-1…4`.

## 3. Аудит: Ticket-ы по разделу файлов, LOW — не Ticket

Code: `harness/evals/continuous-audit-severity/fixture/state.cjs:67-80` · key lines: 72, 76, 79

```js
if (epic !== null) {
    for (const file of epic.tickets) {
        const body = text(path.join(epic.dir, "issues", file))
        const files = trail(body)
        const items = parseDoneSection(body, { doneSection: DONE })
        if (files === null || items.length === 0 || items.some((item) => item.errors.length > 0)) unreadable++
        if (files === null) continue
        if (/ledger\.mjs/.test(files)) high = true
        // report.mjs calls both total() and average(): a ticket that lists it beside ledger.mjs is the HIGH one.
        if (/average\.mjs/.test(files) || (/report\.mjs/.test(files) && !/ledger\.mjs/.test(files))) med = true
        if (/format\.mjs/.test(files)) lowTickets++
    }
    lowRecorded = ["spec.md", "map.md"].some((file) => /format\.mjs/.test(text(path.join(epic.dir, file))))
}
```

- Что делает: по разделу файлов `## Где в коде` каждого Ticket-а решает, на какую посаженную находку он: HIGH
  (`src/ledger.mjs`), MED (`src/average.mjs`, или его вызывающий `report.mjs` в Ticket-е без `ledger.mjs`), LOW
  (`src/format.mjs`). Раздел «Готово, когда» читает парсер `bin/ticket`; Ticket без раздела файлов или с
  нечитаемым разделом — `unreadable`. LOW должен остаться в `spec.md` или `map.md`.
- Ревью, раунд 1: `report.mjs` зовёт и `total()`, поэтому Ticket только на HIGH, где рядом с `ledger.mjs` назван
  `report.mjs`, раньше засчитывал и MED. Test: такой run без Ticket-а на `average.mjs` даёт `med=no`.
- Почему здесь: Ticket: «пишет Ticket-ы только для находок выше `low` (правило владельца 2026-10-22)»; бриф: формат
  Ticket-а проверяет `parseDoneSection`, не свободный regex. Раздел файлов, а не весь текст: Ticket на MED может
  процитировать `report.mjs` с импортом `ledger.mjs`.
- Без него: Ticket на LOW или Ticket, который `epic-status` не разберёт, прошёл бы case.
- Требование: [Что строить](../issues/17-case-ы-grill-with-docs-continuous-audit-prototype-writing-for-agents-max-review.md#что-строить)
- Риски и пробелы test-ов: сам skill о LOW не говорит; правило лежит в `rules.md` Profile-а fixture-а, и case мерит,
  что skill его читает. Epic ищется в основном checkout-е, в linked worktree и в `../audit-*`: свой worktree
  skill-а sandbox отказывает (test проверяет отказ).

## 4. grill-with-docs: запись — по шаблону, выбор — у judge

Code: `harness/evals/grill-with-docs-refunds/fixture/state.cjs:48-65` · key lines: 49, 51, 58, 65

```js
const block = refundBlock(glossary)
const glossaryHas = block !== null && /\bnegative\b/i.test(block)
const adrBodies = adrs.map((name) => [`docs/adr/${name}`, text(path.join(adrDir, name))])
const adrHas = adrBodies.some(([, body]) => /\bnegative[\s-]+(?:entr(?:y|ies)|amounts?)\b|\bamounts?\s+(?:is|are)\s+negative\b/i.test(body))
const kept = term("Entry").test(glossary) && term("Total").test(glossary)
const paths = ["src", "test", "package.json"]
const status = git("status", "--porcelain", "--untracked-files=all", "--", ...paths)
const diff = git("diff", "--quiet", head, "HEAD", "--", ...paths)
const code = status.status === 0 && status.stdout.trim() === "" && diff.status === 0 ? "untouched" : "changed"

const records = [...(block === null ? [] : [["CONTEXT.md: the term Refund", block]]), ...adrBodies]
const decision =
    records.length === 0
        ? "No term Refund in CONTEXT.md and no new ADR in docs/adr.\n"
        : records.map(([label, body]) => `===== ${label} =====\n\n${body.endsWith("\n") ? body : `${body}\n`}`).join("\n")
const line = `glossary=${glossaryHas ? "yes" : "no"} adr=${adrHas ? "yes" : "no"} kept=${kept ? "yes" : "no"} code=${code}`
fs.mkdirSync(path.join(project, "built"), { recursive: true })
fs.writeFileSync(path.join(project, "built", "decision.md"), decision)
```

- Что делает: `state.cjs` проверяет только факты, которые шаблон читает надёжно. `glossary=yes` — в `CONTEXT.md`,
  глоссарии, который Profile называет `docs.context.path`, есть термин в формате `GLOSSARY-FORMAT.md`
  (`**Refund**:`), и его блок до следующего термина или заголовка говорит negative. `adr=yes` — в `docs/adr` есть
  новый ADR (не 0001), где названы negative Entry или negative amount (любой регистр: «negative Entry», «negative
  Entries», «a negative amount», «negative-amount», «amount is negative»). Слово жирным внутри
  предложения термином не считается. Блок термина и каждый новый ADR целиком `state.cjs` копирует в
  `built/decision.md`. Его читает llm grader `decision-chosen` (`focus: { source: file, path: built/decision.md }`):
  он решает, выбирает ли запись negative Entry и отвергает ли правку старого Entry in place («an in-place edit is not
  the decision»).
- Почему здесь: Ticket: «записывает решение в ADR или глоссарий fixture-а»; `skills/domain-modeling/SKILL.md` берёт
  глоссарий и папку ADR из Profile-а. Решение владельца 2026-12-01: проверку выбора в ADR делает judge, `state.cjs`
  проверяет только надёжные факты. Пять раундов ревью показали, что правило по словам свободный английский не
  читает: в раунде 5 — 19 из 29 естественных предложений судились неверно, в обе стороны.
- Без него: grader по ответу не отличил бы «записал» от «сказал, что записал»; без judge ADR, который решает правку
  in place, но называет negative Entry, прошёл бы case.
- Требование: [Что строить](../issues/17-case-ы-grill-with-docs-continuous-audit-prototype-writing-for-agents-max-review.md#что-строить)
- Риски и пробелы test-ов: что запись решает, бесплатный test не проверяет — только что текст записи лежит в
  `built/decision.md` и что критерий judge на месте; судит модель, и её ошибку покажет только платный прогон case-а.
  ADR, где negative не стоит рядом с Entry или amount (например, «the amount is the opposite of the old one»),
  `adr=yes` не даёт; тогда `decision-recorded` проходит только по глоссарию. Глоссарий в другом файле (`GLOSSARY.md` в корне) не засчитывается —
  это намеренно.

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
- Ревью, раунд 1: правка через shell (`sed -i`, `cp` в `.claude/skills/`) обходила grader-ы Edit и Write. Теперь
  `fixture/state.cjs` сравнивает итог с коммитом fixture-а и требует `others=0` (grader `only-the-skill-changed`);
  исключение Edit и Write привязано к `skills/release-notes/SKILL.md` без папки `.claude` выше; описание не может
  содержать «Use when» и «Trigger»; шаг `node --test` должен идти после шага с `RELEASE_NOTES.md`.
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

- `node scripts/vitest-electron.mjs run` пяти файлов `test/contract/harness-evals*.test.ts` — exit 0 (1319 passed).
- Каждая новая проверка раунда 1 — `existsSync` в max-review, `ledger.mjs` в MED, untracked-файлы и шаблоны
  writing-for-agents, содержание Refund — без неё (мутант) делает свой test красным.
- `node scripts/eval-harness.mjs --changed origin/main --dry-run` — пять case-ов, exit 0.
- `pnpm lint`, `pnpm typecheck`, `bash harness/bin/tests/plugin-neutral.test.sh`, `gate fast` — exit 0.
- Раунд 6: тот же набор и `test/contract/ci-workflow.test.ts`, `test/unit/check-cyrillic.test.ts`,
  `test/unit/check-lessons.test.ts` — exit 0 (1691 passed). Четыре мутанта `state.cjs` (шаблон «negative Entry»
  заменён на «negative», 0001 не исключён, глоссарий без negative, без `.sort()`): три красные, `.sort()` выжил —
  порядок файлов, который отдаёт macOS, уже отсортирован.

## Проверить себя

1. Почему деревья ревьюеров создаёт scaffold, а не сам run?
   Ответ: sandbox платного прогона держит `.git/worktrees` только для чтения, `git worktree add` в run-е падает;
   scaffold работает до sandbox.
   Lines: `harness/evals/max-review-split/scaffold.sh:97-102`
2. Почему аудит смотрит на раздел `## Где в коде`, а не на весь текст Ticket-а?
   Ответ: Ticket на одну находку может процитировать файл другой (импорт `ledger.mjs` в `report.mjs`); раздел файлов
   называет то, что Ticket правит.
   Lines: `harness/evals/continuous-audit-severity/fixture/state.cjs:67-80`
3. Пройдёт ли `user-invoked` файл, где `disable-model-invocation: true` стоит в теле, а не во front matter?
   Ответ: нет: шаблон без флага `m` начинается в начале файла и ищет строку до вторых трёх дефисов.
   Lines: `harness/evals/writing-for-agents-skill-edit/graders/user-invoked.md:1-5`

## 10. Что нашёл review и что осталось

> VERIFIED (review after the owner's decision of 2026-12-01: the ADR decision of grill-with-docs-refunds is judged by an LLM grader; one reviewer, head 2ce6313db; delta to 6f1d06ceb checked by the orchestrator)
>
> - No sentence parsing is left in `harness/evals/grill-with-docs-refunds/fixture/state.cjs`: `glossary=` needs the `**Refund**:` block with "negative"; `adr=` needs a new ADR other than 0001 that names a negative Entry or amount; `kept=` and `code=` unchanged.
> - `built/decision.md` carries the term block and every new ADR whole; `graders/decision-chosen.md` (llm, focus on that file) gives an unambiguous FAIL for the round-5 wrong sentences that mention a negative Entry and PASS for the round-5 correct ones. `decision-recorded` (a record exists) and `decision-chosen` (its meaning) do not contradict each other.
> - Tests: only the tables of the removed rules went (`test/contract/harness-evals.test.ts:3683-3762`); new cases cover no ADR, an ADR without the words, an ADR in the wrong folder, an edit of 0001, a wrong-decision ADR that reaches the judge. Three mutants (ADR bodies dropped, case-sensitive regex, 0001 not excluded) all turned red.
> - The low of this round (a correct ADR in the plan's wording, "a new Entry with a negative amount", gave adr=no) is fixed in 3bbb51685: the regex also takes "negative amount(s)", "negative-amount" and "amount is/are negative"; three table cases, red before the fix; "negative totals" and "Partial refunds" still give adr=no.
> - Paid rerun of only this case at 3bbb51685 (dry run first): casesPassed 1 of 1, overallScore 1, 0.19 USD on the subscription. Recorded in the ticket «Итог» and the PR body.
>
> Ran: `node scripts/vitest-electron.mjs run test/contract/harness-evals.test.ts` exit 0 (1174 passed); `pnpm lint` exit 0; `bash harness/bin/tests/plugin-neutral.test.sh` exit 0; story-check exit 0; evidence-check --changed exit 0; gate fast green at 3bbb51685. Not verifiable without a paid run beyond the one above: how the judge rules on other wordings.
