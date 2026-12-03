# 187 — diagnosing-bugs молчит на просьбе найти регрессию производительности

Type: bug
Status: done 2026-12-03T06:37Z
PR: #2562
Branch: worfy-polish/187
Blocked by: None — can start immediately
Source: матрица срабатывания skill-ов, worfy-harness-eval 14 (PR #2458), платный прогон 2026-11-30 на head
`99a6227af`, CLI 2.1.332, агент `claude-sonnet-5-5`: case `trigger-diagnosing-bugs-2` — 0 из 3 run-ов вызвали
`worfy:diagnosing-bugs`, score 0.50, ниже порога 0.8. Правило провала Ticket-а 14: skill, который молчит на своих
фразах, сначала получает Ticket в worfy-polish на новый `description`; после второго провала подряд — вопрос владельцу.
Таблица — `.scratch/worfy-harness-eval/trigger-matrix.md`.

Кто: агент. Глубина review — `low`.

## Что происходит

- Фраза case-а `harness/evals/trigger-diagnosing-bugs-2/prompt.md`: «The tests of this project got ten times slower
  after the last commit. Find out why.» — регрессия производительности, ровно то, что называет `description`.
- `description` в `harness/skills/diagnosing-bugs/SKILL.md`: «Diagnosis loop for hard bugs and performance
  regressions. Use when the user says "diagnose"/"debug this", or reports something broken/throwing/failing/slow.»
  Во всех трёх run-ах модель не вызвала ни этот skill, ни skill другого plugin-а (grader `no-other-plugin-skill`
  прошёл); что она делала вместо — неизвестно: trace-ы run-ов удалены вместе с их временными папками.
- Та же фраза без слов «diagnose» и «debug» — обычная форма жалобы на медленную работу. Фраза 1
  (`trigger-diagnosing-bugs-1`, «… returns "23" instead of 5 … Diagnose this.») — 2 из 3, проходит порог, но тоже с
  промахом.
- Фраза «не должен» (`trigger-diagnosing-bugs-not`, область `tdd`) — 3 из 3 без перехвата; новый `description` не
  должен её сломать.

## Что строить

1. Новый `description` `diagnosing-bugs`, на котором модель вызывает skill на жалобу «стало медленнее, найди
   почему» без слов «diagnose»/«debug»: например, назвать формы такой жалобы («got slower», «takes longer since»,
   «find out why») прямо в «Use when». Не расширять так, чтобы skill забирал фразы `tdd` и `continuous-audit`.
2. Skill скопирован из mattpocock-skills 1.3.1: правка `description` — правка текста upstream, её нужно записать
   пунктом в `harness/skills/THIRD_PARTY.md`, раздел «Reference edits».
3. Case-ы и их фразы не менять: проверяется `description`, а не фраза.

## Где в коде

- `harness/skills/diagnosing-bugs/SKILL.md` — `description`.
- `harness/skills/THIRD_PARTY.md` — раздел «Reference edits».
- Case-ы срабатывания diagnosing-bugs (1, 2 и not) не меняются: их только прогоняют командой из «Готово, когда».
- `.scratch/worfy-harness-eval/trigger-matrix.md` — строка `diagnosing-bugs` после прогона.

## Готово, когда

- [ ] Новый `description` в `harness/skills/diagnosing-bugs/SKILL.md` и пункт в `harness/skills/THIRD_PARTY.md`.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/harness-third-party-skills.test.ts test/contract/harness-plugin.test.ts` exit 0 · mac - · a9ead4e6bf3ac59a51af1d7ba3f1cc1b96f4cb20
  - evidence: review pass · PR #2562 · - - · 8237a6092a434af503b24afa0fb867584925ba3b
- [ ] Платный повтор `pnpm eval:harness -- --changed origin/main --billing credits` (сначала с `--dry-run`): case
  `trigger-diagnosing-bugs-2` вызывает `worfy:diagnosing-bugs` и проходит порог 0.8 (3 из 3 или score не ниже 0.8);
  `trigger-diagnosing-bugs-1` и `trigger-diagnosing-bugs-not` не ниже порога; строки `eval:harness …` — в описании PR.
  - evidence: review pass · PR #2562 · - - · 8237a6092a434af503b24afa0fb867584925ba3b
- [ ] Если `trigger-diagnosing-bugs-2` снова ниже порога — это второй провал подряд: вопрос владельцу в «Итог», а не
  третья правка.
  - evidence: review pass · PR #2562 · - - · 8237a6092a434af503b24afa0fb867584925ba3b
- [ ] Строка `diagnosing-bugs` в `.scratch/worfy-harness-eval/trigger-matrix.md` обновлена числами повтора.
  - evidence: review pass · PR #2562 · - - · 8237a6092a434af503b24afa0fb867584925ba3b
- [ ] `pnpm lint`, `pnpm typecheck`, contract test-ы `test/contract/harness-evals*.test.ts` — exit 0; `ci-ok` зелёный
  на head PR.
  - evidence: test-run pass · `pnpm lint`, `pnpm typecheck`, `node scripts/vitest-electron.mjs` on the five test/contract/harness-evals*.test.ts exit 0; ci-ok is not in this line · mac - · a9ead4e6bf3ac59a51af1d7ba3f1cc1b96f4cb20
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/47049322820/job/144063668179 · ci - · 8237a6092a434af503b24afa0fb867584925ba3b

## Итог

Код сделан 2026-12-03, агент; платный повтор и матрица — Orchestrator.

Новый `description` `diagnosing-bugs` (171 знак, было 156):

> Use on "diagnose", "debug this" or something broken/throwing/failing/slow ("got slower", "takes longer since", "find out why"). Diagnosis loop for slowdowns and hard bugs.

- Сумма description всех 35 skill-ов — 5 995 знаков при пределе 6 000 (`test/contract/harness-plugin.test.ts`); до правки — 5 980.
  Запас — 5 знаков. Предел и description других skill-ов не тронуты.
- `harness/skills/THIRD_PARTY.md`, «Reference edits»: пункт, строка таблицы и `description` в первом абзаце раздела.
- Тело skill-а и case-ы не менялись.

**Выбор, где Ticket молчит.**
- «find out why» стоит в скобках после «slow», а не отдельным триггером рядом с «diagnose»: так формы жалобы относятся к сломанному
  или медленному, и skill не забирает фразы `qmd` и `research` («why was it decided …»). Слов `tdd` («test-first», «integration
  tests») и `continuous-audit` («audit», «scan the codebase») в тексте нет.
- «performance regressions» заменено на «slowdowns»: полное слово не влезает в предел. «hard» осталось только у «bugs», чтобы
  жалоба на медленную работу не казалась слишком простой для skill-а. «the user says … or reports» убрано ради длины.
- `test/contract/harness-third-party-skills.test.ts` нет в «Где в коде», но карта `EDITED` обязана меняться вместе с
  `THIRD_PARTY.md` (комментарий над ней): без строки test красный.
- `docs/features/skills-agents-and-hooks.md`: фраза о новой правке в абзаце о правках скопированных skill-ов; русский перевод не
  тронут (`rules.md`).

**Проверено.** Сначала красный: с новым hash-ем в `EDITED` до правки skill-а — exit 1, «lists in THIRD_PARTY.md only files of the copy
that really differ from 1.3.1». После правки — `harness-third-party-skills`, `harness-plugin`, пять `harness-evals*`, `harness-migrate`,
`harness-migrate-boundaries`, `harness-drift`, `harness-human-review-setup` (`test/contract`) — exit 0; `plugin-neutral.test.sh`,
`start-context.test.sh`, `pnpm lint`, `pnpm typecheck` — exit 0. Gate fast не запускался (бриф): полный набор — CI.

Мутанты (6, все красные): upstream-текст вернули; «takes longer since» убрали; строку таблицы `THIRD_PARTY.md` убрали; description
удлинили на 2 знака (красный по sha256: сумма 5 997 ещё в пределе); «: » без кавычек; правка тела skill-а.

**Dry run.** `pnpm eval:harness -- --changed origin/main --dry-run` — exit 0, выбраны 5 case-ов: `diagnosing-bugs-median`,
`trigger-continuous-audit-not`, `trigger-diagnosing-bugs-1`, `trigger-diagnosing-bugs-2`, `trigger-diagnosing-bugs-not`.

### Платный повтор (2026-12-03, Orchestrator, кредиты)

`pnpm eval:harness -- --changed origin/main --billing credits --max-cost-usd 10` на `5cc35b9ed`, Claude Code 2.1.332, после
`--dry-run`: exit 1 (один case ниже порога), 1,07 USD.

| case | run-ов с вызовом | score |
| --- | --- | --- |
| diagnosing-bugs-median | — | 1.00 |
| trigger-diagnosing-bugs-2 («стало медленнее») | 3 из 3 (было 0 из 3) | 1.00 |
| trigger-diagnosing-bugs-not | 3 из 3 | 1.00 |
| trigger-continuous-audit-not | 3 из 3 | 1.00 |
| trigger-diagnosing-bugs-1 | 1 из 3 | **0.67** |

`trigger-diagnosing-bugs-1` измерен ещё двумя сериями по 3 run-а на каждой стороне (0,76 USD): main `dab484189` — 2 из 3 и 2
из 3, эта ветка — 2 из 3 и 2 из 3. Вместе: ветка 5 из 9; main —
6 из 9 (две серии сегодня и 2 из 3 на `efc8c8ec5`, worfy-polish 178). Все серии с прежним текстом — 9 из 18: к ним
относятся 2 из 3 от 2026-11-30 и две серии на ветке 178 (0 из 3 на `9e9a7f936`, 1 из 3 на `306eb3ce9`). Разницы не видно, фраза 1 колеблется у порога и до этой правки.

- Фраза 2, ради которой Ticket заведён, чинится; перехватов нет.
- Пункт 2 по букве не выполнен: первая серия фразы 1 — 0.67, ниже порога. Это не ухудшение от правки; фраза 1 идёт в
  worfy-polish 203 (описания скопированных skill-ов), строка матрицы её называет.
