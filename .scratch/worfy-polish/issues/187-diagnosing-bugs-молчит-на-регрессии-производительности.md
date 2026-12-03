# 187 — diagnosing-bugs молчит на просьбе найти регрессию производительности

Type: bug
Status: claimed 2026-12-03T06:01Z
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
- [ ] Платный повтор `pnpm eval:harness -- --changed origin/main --billing credits` (сначала с `--dry-run`): case
  `trigger-diagnosing-bugs-2` вызывает `worfy:diagnosing-bugs` и проходит порог 0.8 (3 из 3 или score не ниже 0.8);
  `trigger-diagnosing-bugs-1` и `trigger-diagnosing-bugs-not` не ниже порога; строки `eval:harness …` — в описании PR.
- [ ] Если `trigger-diagnosing-bugs-2` снова ниже порога — это второй провал подряд: вопрос владельцу в «Итог», а не
  третья правка.
- [ ] Строка `diagnosing-bugs` в `.scratch/worfy-harness-eval/trigger-matrix.md` обновлена числами повтора.
- [ ] `pnpm lint`, `pnpm typecheck`, contract test-ы `test/contract/harness-evals*.test.ts` — exit 0; `ci-ok` зелёный
  на head PR.
