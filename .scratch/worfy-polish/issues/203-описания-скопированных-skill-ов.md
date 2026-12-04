# 203 — Описания скопированных skill-ов: короче и с триггером первым

Type: task
Status: claimed 2026-12-04T11:34Z
Blocked by: 187
Source: решение владельца 2026-12-03 (Q8: «можешь сокращать все что нужно») на вопрос worfy-polish 178.

Кто: агент; платный eval — Orchestrator. Глубина review — `low`.

## Что происходит

- worfy-polish 178 сократил описания 15 своих skill-ов; сумма по 35 — 5 980 знаков при пределе 6 000, worfy-polish 187
  оставил запас 5 знаков. 20 скопированных (mattpocock-skills 1.3.1) — 3 016 знаков, не тронуты, кроме `diagnosing-bugs`.
- На main `efc8c8ec5`: `trigger-writing-for-agents-1` 0 из 3, `trigger-domain-modeling-1` 2 из 3, `trigger-diagnosing-bugs-2`
  0 из 3 (до 187). `trigger-diagnosing-bugs-1` колеблется у порога: после 187 — 5 из 9 (1, 2 и 2 из 3), на main — 6 из 9.

## Что строить

1. Описание скопированного skill-а менять там, где это нужно: он молчит на своей фразе в матрице срабатывания
   (`writing-for-agents`, `domain-modeling`, `diagnosing-bugs` на фразе 1) или описание длиннее 200 знаков. Первым — триггер, потом одна фраза о том,
   что skill делает; фразы, от которых зависят case-ы и test-ы, остаются.
2. Каждая правка — пункт в `harness/skills/THIRD_PARTY.md`, «Reference edits», и новый hash в
   `test/contract/harness-third-party-skills.test.ts`. Тела skill-ов не меняются.
3. Сумма описаний — не больше нынешней. Case-ы и их фразы не менять.

## Где в коде

- строка `description` скопированных skill-ов: `harness/skills/code-review/SKILL.md`,
  `harness/skills/codebase-design/SKILL.md`, `harness/skills/diagnosing-bugs/SKILL.md`,
  `harness/skills/domain-modeling/SKILL.md`, `harness/skills/grill-with-docs/SKILL.md`,
  `harness/skills/improve-codebase-architecture/SKILL.md`, `harness/skills/prototype/SKILL.md`,
  `harness/skills/research/SKILL.md`, `harness/skills/retro/SKILL.md`, `harness/skills/tdd/SKILL.md`,
  `harness/skills/to-spec/SKILL.md`, `harness/skills/to-tickets/SKILL.md`, `harness/skills/wayfinder/SKILL.md`,
  `harness/skills/grill-me/SKILL.md`, `harness/skills/grilling/SKILL.md`, `harness/skills/handoff/SKILL.md`,
  `harness/skills/teach/SKILL.md`, `harness/skills/to-questionnaire/SKILL.md`, `harness/skills/wait-what/SKILL.md`,
  `harness/skills/writing-for-agents/SKILL.md`
- `harness/skills/THIRD_PARTY.md`, `test/contract/harness-third-party-skills.test.ts`, `test/contract/harness-plugin.test.ts`
- `.scratch/worfy-harness-eval/trigger-matrix.md`
- `.scratch/worfy-polish/issues/203-описания-скопированных-skill-ов.md`
- `.scratch/worfy-polish/stories/203-описания-скопированных-skill-ов.md`

## Готово, когда

- [ ] Описания правлены по пункту 1, список «было → стало» в «Итог»; `THIRD_PARTY.md` и hash-и сходятся.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/harness-third-party-skills.test.ts test/contract/harness-plugin.test.ts` exit 1 before the skill edits, exit 0 after · mac - · 5d6696b649e60361da96429226f77ae554a52f86
- [ ] Платный `pnpm eval:harness -- --changed origin/main --billing credits` (сначала `--dry-run`): case-ы срабатывания
  правленных skill-ов не хуже, чем на main; `trigger-writing-for-agents-1` и `trigger-diagnosing-bugs-1` (три серии по 3 run-а, сумма) не ниже порога 0.8, иначе описание
  этого skill-а возвращается и вопрос владельцу в «Итог». Строки `eval:harness …` — в описании PR.
- [ ] Матрица обновлена числами прогона.
- [ ] `pnpm lint`, `pnpm typecheck`, contract test-ы `test/contract/harness-*.test.ts` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: test-run pass · `pnpm lint`, `pnpm typecheck`, `node scripts/vitest-electron.mjs` on the 33 test/contract/harness-*.test.ts exit 0; ci-ok is not in this line · mac - · 5d6696b649e60361da96429226f77ae554a52f86

## Итог

Код сделан 2026-12-04, агент; платный eval и строки матрицы — Orchestrator.

Правлены семь скопированных skill-ов: три молчат на своей фразе в матрице (`writing-for-agents`, `domain-modeling`,
`diagnosing-bugs` на фразе 1), четыре длиннее 200 знаков (`code-review`, `codebase-design`, `research`, `to-tickets`).
`wayfinder` — 197, не тронут. В каждом файле изменена только строка 3 (`description:`), тело skill-а прежнее.
Сумма description всех 35 skill-ов — 5 598 знаков, было 5 995 (предел test-а — 6 000). Счёт — команда из «Итог» worfy-polish 178.

| Skill | Было | Стало | Новый `description` |
| --- | --- | --- | --- |
| `code-review` | 419 | 198 | Use when the user wants a branch, a PR or work-in-progress changes reviewed, or asks to "review since X". Checks them against the repo's coding standards and the originating spec, in two sub-agents. |
| `codebase-design` | 265 | 198 | Use when the user wants to design or improve a module's interface, find deepening opportunities or shallow modules, decide where a seam goes, or make code more testable. Vocabulary for deep modules. |
| `diagnosing-bugs` | 171 | 183 | Use on "diagnose", "debug this", a wrong result or something broken/throwing/failing/slow ("got slower", "takes longer since", "find out why"). Diagnosis loop for any bug or slowdown. |
| `domain-modeling` | 151 | 151 | Use when writing or editing a glossary (GLOSSARY.md), settling a project's terms, or recording or editing an ADR. Builds and sharpens the domain model. |
| `research` | 238 | 188 | Use when the user wants a topic researched, docs or API facts gathered from primary sources, or reading delegated to a background agent. Writes the findings as a Markdown file in the repo. |
| `to-tickets` | 247 | 155 | Use to break a plan, a spec or the current conversation into tracer-bullet tickets. Publishes them to the configured tracker, each with its blocking edges. |
| `writing-for-agents` | 103 | 124 | Use when creating, rewriting or editing a skill, AGENTS.md or CLAUDE.md. How to write documents that agents read and follow. |

Было (1.3.1, у `diagnosing-bugs` — текст worfy-polish 187):
- `code-review`: «Review the changes since a fixed point (commit, branch, tag, or merge-base) along two axes: Standards (…) and Spec (…).
  Runs both reviews in parallel sub-agents and reports them side by side. Use when the user wants to review a branch, a PR, work-in-progress
  changes, or asks to "review since X".»
- `codebase-design`: «Shared vocabulary for designing deep modules. Use when … or when another skill needs the deep-module vocabulary.»
- `diagnosing-bugs`: «Use on "diagnose", "debug this" or something broken/throwing/failing/slow (…). Diagnosis loop for slowdowns and hard bugs.»
- `domain-modeling`: «Build and sharpen a project's domain model. Use when discussing codebase terminology, writing or editing a GLOSSARY.md, or
  recording or editing an ADR.»
- `research`: «Investigate a question against high-trust primary sources and capture the findings as a Markdown file in the repo. Use when …»
- `to-tickets`: «Break a plan, spec, or the current conversation into a set of tracer-bullet tickets, each declaring its blocking edges, published to
  the configured tracker (edges as text in one file per ticket locally, or native blocking links on a real tracker).»
- `writing-for-agents`: «Writing documents for agents. Use when creating or editing skills, or modifying AGENTS.md or CLAUDE.md.»

**Почему так, по skill-ам молчания.**
- `writing-for-agents`, фраза 1 «Rewrite AGENTS.md …» — 0 из 3 на main: в прежнем тексте был глагол «modifying» в конце. Теперь первым
  «creating, rewriting or editing» и сам файл.
- `domain-modeling`, фраза 1 «Write a GLOSSARY.md …» — 2 из 3: «writing … a glossary (GLOSSARY.md)» стоит первым. «settling a project's terms» —
  для фразы `trigger-codebase-design-not` («Settle on one term …»), это область `domain-modeling`.
- `diagnosing-bugs`, фраза 1 «returns "23" instead of 5 … Diagnose this.» — 5 из 9 после 187: убрано «hard» (ошибка в фразе простая),
  добавлено «a wrong result». Фразы 187 («got slower», «takes longer since», «find out why») на месте.

**Что выпало.** `code-review`: перечень «commit, branch, tag, or merge-base», вопросы в скобках к Standards и Spec, «side by side»,
«parallel» (место). `codebase-design`: «AI-navigable» и «when another skill needs the deep-module vocabulary» (другие skill-ы зовут его
по имени через Skill tool, description им не нужен). `research`: «high-trust», «legwork». `to-tickets`: скобка о форме связей в локальном
и настоящем трекере (она в теле skill-а). `domain-modeling`: «discussing codebase terminology» заменено на «settling a project's terms».

**Ещё в diff.**
- `harness/skills/THIRD_PARTY.md`, «Reference edits»: первый абзац называет «the `description` of seven skills»; новый пункт о семи
  description; шесть новых строк таблицы (строка `diagnosing-bugs` была). Раздел «Source» и ссылка на `LICENSE.mattpocock-skills` не тронуты.
- `test/contract/harness-third-party-skills.test.ts`, карта `EDITED`: новые hash-и семи `SKILL.md`, три из них (`codebase-design`,
  `research`, `writing-for-agents`) — новые ключи.
- `test/contract/harness-plugin.test.ts`: комментарий и сообщение о превышении предела говорили «a copied one stays as it is»; теперь —
  скопированный правится только с записью в `THIRD_PARTY.md` и новым hash-ем. Ожидание test-а на это сообщение поправлено.
- `docs/features/skills-agents-and-hooks.md`: фраза о коротких description семи skill-ов; перевод `docs/features/ru/` не тронут (`rules.md`).
- Case-ы и их фразы, `agents/openai.yaml` skill-ов не менялись.

**Проверено.**
- Сначала красный: строки таблицы `THIRD_PARTY.md` до правки `SKILL.md` — `node scripts/vitest-electron.mjs
  test/contract/harness-third-party-skills.test.ts` exit 1 («lists in THIRD_PARTY.md only files of the copy that really differ from 1.3.1»).
- 33 файла `test/contract/harness-*.test.ts`, `codex-compat`, `eval-pilot`, `feature-pages-in-build` (`test/contract`), `check-feature-docs`,
  `feature-docs-lag`, `feature-pages-line-ends`, `check-cyrillic` (`test/unit`) одним запуском: 39 из 40 файлов зелёные, красный —
  `harness-plugin.test.ts`, ожидание старого текста сообщения о пределе. После правки ожидания `harness-plugin` и
  `harness-third-party-skills` — exit 0, 95 passed.
- `bash harness/bin/tests/plugin-neutral.test.sh` (38 passed), `start-context.test.sh` (167), `agents-text.test.sh` (660) — exit 0.
- `pnpm typecheck`, `pnpm lint` — exit 0. Gate fast не запускался (бриф): полный набор — CI.
- Мутанты (2, оба красные): строка `research` убрана из таблицы `THIRD_PARTY.md` — «keeps every file byte for byte …»; один знак
  description `writing-for-agents` изменён — «lists in THIRD_PARTY.md only files …» (hash).

**Dry run.** `pnpm eval:harness -- --changed origin/main --dry-run` — exit 0, 31 case: `agent-review-guards`, `diagnosing-bugs-median`,
`grill-with-docs-refunds`, `research-local-source`, `skill-code-review`, `skill-to-tickets-format`, `skill-wayfinder-refs`,
`writing-for-agents-skill-edit` и 23 `trigger-*`: `code-review-1/2/not`, `codebase-design-1/2/not`, `diagnosing-bugs-1/2/not`,
`domain-modeling-1/2/not`, `research-1/2/not`, `writing-for-agents-1/2/not`, `connect-project-not`, `continuous-audit-not`,
`max-review-not`, `qmd-not`, `tdd-not`.

**Orchestrator-у (платно, кредиты).**
1. `pnpm eval:harness -- --changed origin/main --billing credits --max-cost-usd 20 --dry-run`, затем то же без `--dry-run`.
2. Ещё две серии по 3 run-а каждого из двух case-ов (пункт 2 «Готово, когда»):
   `pnpm eval:harness -- --case trigger-writing-for-agents-1 --billing credits --max-cost-usd 2` и
   `pnpm eval:harness -- --case trigger-diagnosing-bugs-1 --billing credits --max-cost-usd 2`, каждую дважды. Порог — сумма трёх
   серий не ниже 0.8: score — среднее двух grader-ов, и при зелёном `no-other-plugin-skill` это не меньше 6 из 9 run-ов с вызовом. Ниже — description этого skill-а возвращается к тексту main, вопрос владельцу сюда.
3. Числа — в строки `code-review`, `codebase-design`, `diagnosing-bugs`, `domain-modeling`, `research`, `writing-for-agents`
   `.scratch/worfy-harness-eval/trigger-matrix.md` и строки `eval:harness …` — в описание PR.

**Выборы, где Ticket молчит.**
- «Длиннее 200» — по счёту test-а (знаки значения без внешних кавычек); `code-review` сначала вышел 207, убрано «parallel».
- У `diagnosing-bugs` и `writing-for-agents` description стал длиннее (+12 и +21): пункт 3 ограничивает сумму, она упала на 397.
- `code-review` был в двойных кавычках; новый текст без «: » и « #», кавычки сняты, как у своих skill-ов.
- У `to-tickets` `disable-model-invocation: true`: его description в список модели Claude Code не идёт («Итог» 178), но сумма test-а
  его считает и он длиннее 200 — поэтому сокращён. Case-а срабатывания у него нет.
