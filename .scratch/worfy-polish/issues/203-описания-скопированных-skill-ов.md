# 203 — Описания скопированных skill-ов: короче и с триггером первым

Type: task
Status: done 2026-12-04T13:33Z
PR: #2584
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
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/harness-plugin.test.ts test/contract/harness-third-party-skills.test.ts` exit 0 after code-review and writing-for-agents returned to main · mac - · b801359bde5b8983841071c620298c0905c288bd
  - evidence: review pass · PR #2584 · - - · 21d0af7ebfd8fa2efc86d0cf3ef79443a0770279
- [ ] Платный `pnpm eval:harness -- --changed origin/main --billing credits` (сначала `--dry-run`): case-ы срабатывания
  правленных skill-ов не хуже, чем на main; `trigger-writing-for-agents-1` и `trigger-diagnosing-bugs-1` (три серии по 3 run-а, сумма) не ниже порога 0.8, иначе описание
  этого skill-а возвращается и вопрос владельцу в «Итог». Строки `eval:harness …` — в описании PR.
  - evidence: test-run pass · `pnpm eval:harness -- --changed origin/main --billing credits --max-cost-usd 20` exit 1, about 3.4 USD, 29 of 31 cases passed; trigger-writing-for-agents-1 0 of 3 and skill-code-review 0.75 failed, both descriptions returned to main in round 2; trigger-diagnosing-bugs-1 3 of 3, its two extra series are the orchestrator's · mac - · dfb3c97c074876712d999c2c7966671ceb93643b
  - evidence: test-run pass · `pnpm eval:harness -- --case trigger-diagnosing-bugs-1 --billing credits --max-cost-usd 2` twice: score 1.00 (3 of 3) and 0.83 (2 of 3); with the first series 8 of 9 runs, 0.94, at least 0.8, diagnosing-bugs keeps its new description · mac - · 9583f2590a6f5daa2a84de275120a93e0cbc405e
  - evidence: review pass · PR #2584 · - - · 21d0af7ebfd8fa2efc86d0cf3ef79443a0770279
- [ ] Матрица обновлена числами прогона.
  - evidence: commit pass · worfy-polish/203: trigger matrix numbers of the paid eval and two extra series · - - · abb1e5a7d99d23920ebd279020d034dd6ff14197
  - evidence: review pass · PR #2584 · - - · 21d0af7ebfd8fa2efc86d0cf3ef79443a0770279
- [ ] `pnpm lint`, `pnpm typecheck`, contract test-ы `test/contract/harness-*.test.ts` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: test-run pass · `pnpm lint`, `pnpm typecheck`, `node scripts/vitest-electron.mjs` on the 33 test/contract/harness-*.test.ts exit 0; ci-ok is not in this line · mac - · 5d6696b649e60361da96429226f77ae554a52f86
  - evidence: test-run pass · `pnpm lint`, `pnpm typecheck`, `node scripts/vitest-electron.mjs test/contract/harness-plugin.test.ts test/contract/harness-third-party-skills.test.ts` exit 0; ci-ok is not in this line · mac - · b801359bde5b8983841071c620298c0905c288bd
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/47332586494/job/145051611811 · ci - · 21d0af7ebfd8fa2efc86d0cf3ef79443a0770279

## Итог

Код и матрица сделаны 2026-12-04, агент; платный eval — Orchestrator.

Правлены пять скопированных skill-ов: два промахнулись на своей фразе (`domain-modeling`, `diagnosing-bugs` на фразе 1), три
длиннее 200 знаков (`codebase-design`, `research`, `to-tickets`). `code-review` и `writing-for-agents` тоже правились, но после
платного eval (раунд 1) возвращены к тексту main байт в байт — ниже. `wayfinder` — 197, не тронут. В каждом файле изменена только
строка 3 (`description:`), тело skill-а прежнее. Сумма description всех 35 skill-ов — 5 798 знаков, было 5 995 (предел test-а —
6 000). Счёт — команда из «Итог» worfy-polish 178.

| Skill | Было | Стало | Новый `description` |
| --- | --- | --- | --- |
| `code-review` | 419 | 419 | без изменений: в раунде 1 был текст на 198 знаков, возвращён |
| `codebase-design` | 265 | 198 | Use when the user wants to design or improve a module's interface, find deepening opportunities or shallow modules, decide where a seam goes, or make code more testable. Vocabulary for deep modules. |
| `diagnosing-bugs` | 171 | 183 | Use on "diagnose", "debug this", a wrong result or something broken/throwing/failing/slow ("got slower", "takes longer since", "find out why"). Diagnosis loop for any bug or slowdown. |
| `domain-modeling` | 151 | 151 | Use when writing or editing a glossary (GLOSSARY.md), settling a project's terms, or recording or editing an ADR. Builds and sharpens the domain model. |
| `research` | 238 | 188 | Use when the user wants a topic researched, docs or API facts gathered from primary sources, or reading delegated to a background agent. Writes the findings as a Markdown file in the repo. |
| `to-tickets` | 247 | 155 | Use to break a plan, a spec or the current conversation into tracer-bullet tickets. Publishes them to the configured tracker, each with its blocking edges. |
| `writing-for-agents` | 103 | 103 | без изменений: в раунде 1 был текст на 124 знака, возвращён |

Было (1.3.1, у `diagnosing-bugs` — текст worfy-polish 187):
- `codebase-design`: «Shared vocabulary for designing deep modules. Use when … or when another skill needs the deep-module vocabulary.»
- `diagnosing-bugs`: «Use on "diagnose", "debug this" or something broken/throwing/failing/slow (…). Diagnosis loop for slowdowns and hard bugs.»
- `domain-modeling`: «Build and sharpen a project's domain model. Use when discussing codebase terminology, writing or editing a GLOSSARY.md, or
  recording or editing an ADR.»
- `research`: «Investigate a question against high-trust primary sources and capture the findings as a Markdown file in the repo. Use when …»
- `to-tickets`: «Break a plan, spec, or the current conversation into a set of tracer-bullet tickets, each declaring its blocking edges, published to
  the configured tracker (edges as text in one file per ticket locally, or native blocking links on a real tracker).»

**Почему так, по skill-ам с промахом.**
- `domain-modeling`, фраза 1 «Write a GLOSSARY.md …» — 2 из 3: «writing … a glossary (GLOSSARY.md)» стоит первым. «settling a project's terms» —
  для фразы `trigger-codebase-design-not` («Settle on one term …»), это область `domain-modeling`.
- `diagnosing-bugs`, фраза 1 «returns "23" instead of 5 … Diagnose this.» — 5 из 9 после 187: убрано «hard» (ошибка в фразе простая),
  добавлено «a wrong result». Фразы 187 («got slower», «takes longer since», «find out why») на месте.

**Что выпало.** `codebase-design`: «AI-navigable» и «when another skill needs the deep-module vocabulary» (другие skill-ы зовут его
по имени через Skill tool, description им не нужен). `research`: «high-trust», «legwork». `to-tickets`: скобка о форме связей в локальном
и настоящем трекере (она в теле skill-а). `domain-modeling`: «discussing codebase terminology» заменено на «settling a project's terms».

**Ещё в diff.**
- `harness/skills/THIRD_PARTY.md`, «Reference edits»: первый абзац называет «the `description` of five skills»; новый пункт о пяти
  description — причина выбора: длина больше 200 или промах на своей фразе в run-е на main `efc8c8ec5`; там же сказано, что
  `code-review` и `writing-for-agents` остались с прежним текстом и почему. Четыре новые строки таблицы (строка `diagnosing-bugs` была).
  Раздел «Source» и ссылка на `LICENSE.mattpocock-skills` не тронуты.
- `test/contract/harness-third-party-skills.test.ts`, карта `EDITED`: новые hash-и пяти `SKILL.md`, два из них (`codebase-design`,
  `research`) — новые ключи. У `code-review` hash прежний (`a16bf4a6…`, правки тела из прежних Ticket-ов), `writing-for-agents` в карте нет.
- `test/contract/harness-plugin.test.ts`: комментарий и сообщение о превышении предела говорили «a copied one stays as it is»; теперь —
  скопированный правится только с записью в `THIRD_PARTY.md` и новым hash-ем. Ожидание test-а на это сообщение поправлено.
- `docs/features/skills-agents-and-hooks.md`: фраза — description пяти skill-ов начинаются с того, когда звать skill, а у
  `codebase-design`, `research`, `to-tickets` ещё и короче (review, раунд 1: прежняя фраза звала короче все семь); перевод `docs/features/ru/` не тронут (`rules.md`).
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
- Мутанты раунда 1 (2, оба красные): строка `research` убрана из таблицы `THIRD_PARTY.md` — «keeps every file byte for byte …»; один знак
  description `writing-for-agents` изменён — «lists in THIRD_PARTY.md only files …» (hash).
- Раунд 2 (возврат двух description, `git restore --source=origin/main`; sha256 `code-review/SKILL.md` снова `a16bf4a6…`, как на main):
  `node scripts/vitest-electron.mjs test/contract/harness-plugin.test.ts test/contract/harness-third-party-skills.test.ts` — exit 0,
  95 passed; `plugin-neutral`, `start-context`, `agents-text` — exit 0; `pnpm typecheck`, `pnpm lint` — exit 0.

**Dry run.** `pnpm eval:harness -- --changed origin/main --dry-run` — exit 0, 31 case: `agent-review-guards`, `diagnosing-bugs-median`,
`grill-with-docs-refunds`, `research-local-source`, `skill-code-review`, `skill-to-tickets-format`, `skill-wayfinder-refs`,
`writing-for-agents-skill-edit` и 23 `trigger-*`: `code-review-1/2/not`, `codebase-design-1/2/not`, `diagnosing-bugs-1/2/not`,
`domain-modeling-1/2/not`, `research-1/2/not`, `writing-for-agents-1/2/not`, `connect-project-not`, `continuous-audit-not`,
`max-review-not`, `qmd-not`, `tdd-not`.

Dry run шёл на head раунда 1, с семью правками; после возврата двух skill-ов case-ы `code-review` и `writing-for-agents` меряют текст main.

**Платный eval (Orchestrator, кредиты, 2026-12-04).** `pnpm eval:harness -- --changed origin/main --billing credits --max-cost-usd 20`
на head раунда 1 `dfb3c97c0` (семь правок), после `--dry-run`: exit 1, 6.88 USD (сумма `costUsd` 31 case-а в log-е; первая Evidence-строка пункта 2 говорит «about 3.4 USD»
со слов Orchestrator-а — верна сумма log-а), 29 из 31 case-а прошли. Ниже порога два:
- `trigger-writing-for-agents-1` — 0 из 3 run-ов вызвали `worfy:writing-for-agents` (на main `efc8c8ec5` — 0 из 3, в матрице 2026-11-30 —
  2 из 3). По правилу пункта 2 «Готово, когда» description возвращён к тексту main байт в байт.
- `skill-code-review` — score 0.75: grader `two-sub-agents` красный во всех 3 run-ах (Agent вызван 0 раз, нужно не меньше 2). Новый
  текст потерял «Runs both reviews in parallel sub-agents». Description возвращён к тексту main байт в байт.
- `trigger-diagnosing-bugs-1` — 3 из 3.
- Остальные: `trigger-*` правленных skill-ов и их соседей — 1.00, перехватов нет; `skill-to-tickets-format` 0.83, `skill-wayfinder-refs`
  0.86, прочие — 1.00. Все числа — в `.scratch/worfy-harness-eval/trigger-matrix.md`, раздел «Прогон 2026-12-04».

**Две дополнительные серии `trigger-diagnosing-bugs-1`** (Orchestrator, на head раунда 2 `9583f2590`):
`pnpm eval:harness -- --case trigger-diagnosing-bugs-1 --billing credits --max-cost-usd 2` дважды — score 1.00 (3 из 3, 0.20 USD) и
0.83 (2 из 3, 0.18 USD). С первой серией — 8 из 9 run-ов с вызовом, score 0.94, не ниже 0.8: новый description `diagnosing-bugs`
остаётся. С текстом worfy-polish 187 было 5 из 9.

**Матрица (пункт 3).** В `.scratch/worfy-harness-eval/trigger-matrix.md` — раздел «Прогон 2026-12-04» под матрицей: строки шести
skill-ов в прежней форме ячеек, соседи, не trigger-case-ы, две серии; `code-review` и `writing-for-agents` помечены как замер текста,
который потом возвращён к main. Строка `writing-for-agents` — в «Перехваты и молчания». Сама матрица 2026-11-30 не переписана.

**Вопрос владельцу.** `writing-for-agents` молчит на фразе 1 («Rewrite AGENTS.md of this repository so that an agent knows how to run
the tests.») и с текстом 1.3.1 (0 из 3 на main `efc8c8ec5`), и с новым («Use when creating, rewriting or editing a skill, AGENTS.md or
CLAUDE.md. …», 0 из 3). Третьей правки этот Ticket не делает. Оставить текст 1.3.1 и считать фразу 1 известным промахом — или завести
Ticket на другой подход (например, другое место триггера или пересмотр самой фразы case-а)?

**Выборы, где Ticket молчит.**
- «Длиннее 200» — по счёту test-а (знаки значения без внешних кавычек).
- У `diagnosing-bugs` description стал длиннее (+12): пункт 3 ограничивает сумму, она упала на 197.
- `code-review` возвращён целиком, а не укорочен с «parallel sub-agents»: Orchestrator велел вернуть текст main; второй короткий текст
  без платного повтора не проверен.
- У `to-tickets` `disable-model-invocation: true`: его description в список модели Claude Code не идёт («Итог» 178), но сумма test-а
  его считает и он длиннее 200 — поэтому сокращён. Case-а срабатывания у него нет.
