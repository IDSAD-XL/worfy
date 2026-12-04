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
- [ ] Платный `pnpm eval:harness -- --changed origin/main --billing credits` (сначала `--dry-run`): case-ы срабатывания
  правленных skill-ов не хуже, чем на main; `trigger-writing-for-agents-1` и `trigger-diagnosing-bugs-1` (три серии по 3 run-а, сумма) не ниже порога 0.8, иначе описание
  этого skill-а возвращается и вопрос владельцу в «Итог». Строки `eval:harness …` — в описании PR.
- [ ] Матрица обновлена числами прогона.
- [ ] `pnpm lint`, `pnpm typecheck`, contract test-ы `test/contract/harness-*.test.ts` — exit 0; `ci-ok` зелёный на head PR.
