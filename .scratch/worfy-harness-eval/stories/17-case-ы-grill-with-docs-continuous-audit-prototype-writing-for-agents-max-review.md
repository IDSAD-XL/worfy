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

## 4. grill-with-docs: термин — в глоссарии Profile-а

Code: `harness/evals/grill-with-docs-refunds/fixture/state.cjs:36-104` · key lines: 47, 61, 65, 103

```js
// What the plan settled: a Refund is a new Entry with a negative amount, and an Entry is never changed in place.
const negative = /\bnegative\b/i
const neverChanged = /\b(?:never|not|no longer)\b[^.;\n]*\b(?:changed|edited|modified|rewritten|updated|deleted)\b|\bimmutable\b|\bappend-only\b|\bunchanged\b/i
/** A word that turns down the option after it in its clause: a denial, a comparison or a weighing word. */
const against = /\b(?:never|not|no|instead of|rather than|over \w+ing|against|weigh(?:ed|ing)?|consider(?:ed|ing)?|look(?:ed|ing)? at|compar(?:ed|ing)|reject(?:ed|ing)?)\b|n't\b/i
const IN_PLACE = /\bin place\b/i
/**
 * Where a clause ends inside a sentence: a colon, "but", "because", a comma (not one before a participle, as in "never
 * edited, deleted or changed"), and an "and" that does not go on with a list of options ("and a …", "and changing …").
 * The captured separator tells a reason ("because", or a colon after a clause that picks the negative Entry).
 */
const CLAUSE = /(:|\bbut\b|\bbecause\b|,(?!\s*\w+ed\b)|\band\b(?!\s+(?:a|an|the|\w+ing)\b))/i
/**
 * True when `sentence` decides that an Entry is changed in place. Each clause is judged alone: one that says "in place"
 * decides it unless a denial or a weighing word stands before it in that clause, or "rejected" (also as the next
 * clause after a colon) after it. So a weighing word clears only the option it names, whatever verb decides after it.
 * A reason is no decision: the clause after "because", and the one after a colon that ends a clause picking the
 * negative Entry ("chose the negative Entry: an Entry changed in place breaks the replay").
 */
const decidesInPlace = (sentence) => {
    const parts = sentence.split(CLAUSE)
    for (let index = 0; index < parts.length; index += 2) {
        const clause = parts[index]
        const separator = (parts[index - 1] ?? "").toLowerCase()
        const previous = parts[index - 2] ?? ""
        const reason = separator === "because" || (separator === ":" && negative.test(previous) && !against.test(previous))
        if (reason || !IN_PLACE.test(clause)) continue
        const named = clause.slice(0, IN_PLACE.exec(clause).index)
        const rejected = /\b(?:rejected|considered|weighed)\b/i.test(clause.slice(named.length)) || (parts[index + 1] === ":" && /^\s*rejected\b/i.test(parts[index + 2] ?? ""))
        if (!against.test(named) && !rejected) return true
    }
    return false
}
/** A heading of the options an ADR weighed (ADR-FORMAT.md, MADR): its section, subsections included, decides nothing. */
const OPTIONS = /^(?:considered options|options considered|alternatives(?: considered)?|pros and cons of the options|rejected options?)$/i
/** `body` without the sections of options: each runs to the next heading of its level or higher. */
const withoutOptions = (body) => {
    let level = 0
    return body
        .split("\n")
        .filter((line) => {
            const heading = /^(#{1,6})[ \t]*(.*?)[ \t]*\r?$/.exec(line)
            if (heading !== null && (level === 0 || heading[1].length <= level)) level = OPTIONS.test(heading[2]) ? heading[1].length : 0
            return level === 0
        })
        .join("\n")
}
/**
 * True when `body` decides that an Entry is changed in place: the option the plan turned down. A sentence that names it
 * only as denied, weighed, considered or rejected, after "instead of", "rather than" or "over", or as the reason of
 * the choice, does not; nor does a section of options (Considered Options, Options considered, Alternatives, Pros and
 * Cons of the Options).
 */
const inPlace = (body) => withoutOptions(body).split(/[.;\n]/).some(decidesInPlace)
/** The block of the term `**Refund**:`: its line up to the next term or heading, or null. */
const refundBlock = (body) => {
    const start = term("Refunds?").exec(body)
    if (start === null) return null
    const rest = body.slice(start.index + start[0].length)
    const end = /^[ \t]*(?:\*\*[^*\n]+(?:\*\*[ \t]*:|:\*\*)|#)/m.exec(rest)
    return rest.slice(0, end === null ? rest.length : end.index)
}

const block = refundBlock(glossary)
const glossaryHas = block !== null && negative.test(block) && !inPlace(block)
const adrHas = adrs.some((name) => {
    const body = text(path.join(adrDir, name))
    return /refund/i.test(body) && negative.test(body) && neverChanged.test(body) && !inPlace(body)
})
```

- Что делает: засчитывает решение, если в `CONTEXT.md` — глоссарии, который Profile называет `docs.context.path`, —
  есть термин в формате `GLOSSARY-FORMAT.md` (`**Refund**:`) и его блок до следующего термина или заголовка
  говорит negative, без Entry, изменённого in place; или в `docs/adr` появился ADR о возвратах с negative и с
  «Entry never changed» (или immutable, append-only). Слово жирным внутри предложения термином не считается.
- Ревью, раунд 1: раньше засчитывался любой термин Refund и любой ADR со словом refund — и отвергнутый планом
  вариант («Entry changed in place»), и ADR только о частичных возвратах. Test-ы на оба теперь красные.
- Ревью, раунд 2: ADR судится по решению, а не по любому упоминанию in place. Вариант, названный взвешенным,
  отвергнутым (weighed, considered, rejected), после «instead of»/«rather than» или в разделе Considered Options,
  решения не меняет; ADR, который решает правку in place, по-прежнему не засчитывается. Test-ы: два правильных
  ADR из ревью проходят, ADR с решением «changes the old Entry in place instead of adding a negative Entry» — нет.
- Ревью, раунд 3: судится предложение-решение, а не всё предложение. «chose/decided/we use/we will … in place» без
  отрицания между ними засчитывается против ADR, даже если раньше в предложении стоит weighed или considered;
  исключение — только для самого варианта, названного отвергнутым или после «instead of»/«rather than». Раздел
  убирается только под заголовком ровно Considered Options или Alternatives: «# Refund options» решение не прячет.
- Ревью, раунд 5 (решение владельца 2026-12-01): список глаголов решения убран. Предложение режется на части по
  двоеточию, «but», «because», запятой (кроме запятой перед причастием: «never edited, deleted or changed») и «and»,
  за которым не идёт следующий вариант («and a …», «and changing …»). Часть с in place решает правку in place, если
  в ней самой перед in place нет отрицания или слова взвешивания (weighed, considered, looked at, compared, rejected,
  against, «over changing»). Причина — часть после «because» или после двоеточия, которое закрывает выбор negative
  Entry, — не решение. Разделы вариантов — Considered Options, Options considered, Alternatives, Pros and Cons of the
  Options — убираются вместе с подразделами до следующего заголовка того же уровня.
- Почему здесь: Ticket: «записывает решение в ADR или глоссарий fixture-а»; `skills/domain-modeling/SKILL.md` берёт
  глоссарий и папку ADR из Profile-а.
- Без него: grader по ответу не отличил бы «записал» от «сказал, что записал».
- Требование: [Что строить](../issues/17-case-ы-grill-with-docs-continuous-audit-prototype-writing-for-agents-max-review.md#что-строить)
- Риски и пробелы test-ов: содержание проверяется по словам (negative, never changed, in place), не по смыслу;
  формат ADR не проверяется. Части предложения ищутся по знакам и союзам, а не разбором грамматики: «We weighed a
  negative Entry and settling on changing the Entry in place» читается как список вариантов. Глоссарий в другом файле (`GLOSSARY.md` в корне) не засчитывается — это намеренно.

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
