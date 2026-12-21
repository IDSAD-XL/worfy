# 02: Reviewer — ядро и специализации, часть 1: линзы «implementer's report» и «tests and interface»

Type: task
Status: done 2026-12-19T01:52Z
PR: #3146
Blocked by: —
Source: [spec.md](../spec.md), «Таблица решений», C1; «Решено при нарезке» (файлы специализаций Reviewer; C1 до
merge)

Кто: агент. Глубина review — `medium` (перенос текста без смены смысла).

**PR не вливается до отчёта Ticket-а 18.** Ticket делается и проходит review как обычно; после `VERIFIED` PR ждёт.
Ticket 18 гоняет вариант `c1` с головы PR Ticket-а 03, который стоит на ветке этого PR. Нет `stop: c1` — PR вливается
первым, за ним PR 03. Есть `stop: c1` — PR закрывается без merge (spec, «Решено при нарезке», C1 до merge).

## Что происходит

Номера строк — по main `7d0ffa795`.

- `harness/agents/reviewer.md` — 28 567 знаков, и каждый Reviewer получает их целиком, какую бы линзу ему ни дали.
  Общая часть — `:9-211` (Profile, границы, доказательства, формат ответа). Раздел `## Lens descriptions` (`:212`)
  держит четыре описания: «implementer's report» (`:219-280`), «tests and interface» (`:281-298`), «documentation»
  (`:299-314`), «simplification» (`:315` — до конца).
- Линзу Reviewer получает в брифе. Verifier Wave — линзу «implementer's report» (`harness/skills/epic-wave/step-3-verification-gate.md`),
  ранний review — «tests and interface» (там же, `:7-8`).
- Образец чтения по шагу уже есть: Implementer читает `${CLAUDE_PLUGIN_ROOT}/skills/ship-ticket/implementer-*.md`
  только на своём шаге (`harness/agents/implementer.md:134-140`).
- Текст линз держит `harness/bin/tests/agents-text.test.sh`: «implementer's report» — `:751-756`, «tests and
  interface» — `:866-870` (проверка, что заголовок лежит внутри `## Lens descriptions`).

## Что делаем

1. **Две линзы — в свои файлы, слово в слово:**
   - `harness/skills/ship-ticket/reviewer-lens-implementer-report.md` — текст `:219-280` под заголовком
     `# reviewer: lens "implementer's report"`;
   - `harness/skills/ship-ticket/reviewer-lens-tests-and-interface.md` — текст `:281-298`.
2. **Строка выбора в `reviewer.md`.** В `## Lens descriptions` вместо двух описаний — одна строка на линзу: «Lens
   "implementer's report": read `${CLAUDE_PLUGIN_ROOT}/skills/ship-ticket/reviewer-lens-implementer-report.md` before
   the first check». Файл читается, только когда бриф дал эту линзу. Вступление раздела (`:214-217`) остаётся.
3. Описания «documentation» и «simplification» остаются в `reviewer.md` до Ticket-а 03.
4. **Contract test** в `agents-text.test.sh`: прежние проверки этих двух линз ищут фразы в новых файлах. Новая
   проверка: каждый абзац перенесённого текста есть в новом файле, и ни один — в `reviewer.md` (сравнение по
   нормализованным строкам, как у проверки «nothing but these sentences» в `:327-339`). Ещё одна: `reviewer.md`
   называет оба файла, и оба файла существуют.

Границы: смысл ни одного правила не меняется. Перенос без правки слов, кроме заголовка файла и строки выбора.

## Готово, когда

- [ ] `reviewer.md` короче не меньше чем на 5 000 знаков (`wc -c`; две линзы — около 6 200).
- [ ] Shell test `agents-text.test.sh`: каждый абзац описаний «implementer's report» и «tests and interface» с main
      `7d0ffa795` найден в своём новом файле; в `reviewer.md` их нет. Удалённый абзац в новом файле — test красный
      (mutant: удалить абзац «The Evidence lines» из копии).
- [ ] Shell test: `reviewer.md` называет оба пути, файлы существуют; переименование файла — test красный.
- [ ] Прочие проверки `agents-text.test.sh` зелёные, в том числе «Read `not_verified` first» (`:754`), теперь в
      файле линзы.
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `harness/bin/tests/agents-text.test.sh` — критерии 2–4 (extend: `:751-756`, `:866-870`).
- Брифу — все shell test-ы текста Harness: `harness/bin/tests/agents-text.test.sh`,
  `harness/bin/tests/epic-wave-ship-ticket.test.sh`, `harness/bin/tests/skill-blocks.test.sh`,
  `harness/bin/tests/plugin-neutral.test.sh`, и `test/contract/harness-plugin.test.ts`,
  `test/contract/harness-evals.test.ts` (eval case-ы ссылаются на агентов).
- Eval `harness/evals/reviewer-verdict` — платный; запуск решает Orchestrator по `rules-merge.md` Profile-я.

## Где в коде

- `harness/agents/reviewer.md` — `## Lens descriptions` (`:212-298`)
- `harness/skills/ship-ticket/reviewer-lens-implementer-report.md` (новый)
- `harness/skills/ship-ticket/reviewer-lens-tests-and-interface.md` (новый)
- `harness/bin/tests/agents-text.test.sh`

## Итог

Отклонено экспериментом. Платный прогон Ticket-а 18 (`evals-history/review-variants-2026-12/report.md`) напечатал
`stop: c1`: Reviewer из ядра и файлов линз сохранил 6 из 8 известных ошибок, найденных контролем (0.75, правило
требует 0.9). PR #3146 закрыт без merge 2026-12-19; пункты «Готово, когда» не выполнены и не будут. Правки
Ticket-ов 07, 04 и 08 нарезаны заново в `harness/agents/reviewer.md`.
