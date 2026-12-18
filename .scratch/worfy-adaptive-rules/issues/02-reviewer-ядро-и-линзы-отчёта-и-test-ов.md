# 02: Reviewer — ядро и специализации, часть 1: линзы «implementer's report» и «tests and interface»

Type: task
Status: claimed 2026-12-18T00:49Z
Branch: worfy-adaptive-rules/02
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
  - evidence: test-run pass · `wc -c harness/agents/reviewer.md` exit 0: 22929 bytes, 28807 on main before the move (5878 less) · mac - · 4c5cf311ab67ec4e16a20202ba805ae2b9489433
- [ ] Shell test `agents-text.test.sh`: каждый абзац описаний «implementer's report» и «tests and interface» с main
      `7d0ffa795` найден в своём новом файле; в `reviewer.md` их нет. Удалённый абзац в новом файле — test красный
      (mutant: удалить абзац «The Evidence lines» из копии).
  - evidence: test-run pass · `bash harness/bin/tests/agents-text.test.sh` exit 0 (725 passed); mutant without the Evidence lines paragraph exit 1 · mac - · 4c5cf311ab67ec4e16a20202ba805ae2b9489433
- [ ] Shell test: `reviewer.md` называет оба пути, файлы существуют; переименование файла — test красный.
  - evidence: test-run pass · `bash harness/bin/tests/agents-text.test.sh` exit 0; mutant with the tests-and-interface lens file renamed exit 1 · mac - · 4c5cf311ab67ec4e16a20202ba805ae2b9489433
- [ ] Прочие проверки `agents-text.test.sh` зелёные, в том числе «Read `not_verified` first» (`:754`), теперь в
      файле линзы.
  - evidence: test-run pass · `bash harness/bin/tests/agents-text.test.sh` exit 0 (725 passed, 0 failed) · mac - · 4c5cf311ab67ec4e16a20202ba805ae2b9489433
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

Две линзы перенесены в `harness/skills/ship-ticket/reviewer-lens-implementer-report.md` и
`harness/skills/ship-ticket/reviewer-lens-tests-and-interface.md` слово в слово. `reviewer.md` — 22 929 знаков вместо
28 807 на main перед переносом (на 5 878 короче). После rebase на main линза «tests and interface» перенесена в
редакции Ticket-а 09 (исключение `Test strategy: refactoring`), а `reviewer.md` несёт правку Ticket-а 11 о shell. Code story — [stories/02-reviewer-ядро-и-линзы-отчёта-и-test-ов.md](../stories/02-reviewer-ядро-и-линзы-отчёта-и-test-ов.md).

Отличия от буквы Ticket-а:

- **Строка выбора начинается с `Read`**, а не с «Lens "…": read …»: «Read `${CLAUDE_PLUGIN_ROOT}/skills/ship-ticket/<файл>`
  when the brief gives you the lens "<имя>", before the first check.» Так строки Implementer-а, и так их узнаёт
  `skill_text` (`harness/bin/tests/skill-text.sh`): прежние проверки текста Reviewer-а (слова заглавными, ссылки на
  несуществующие пути) видят линзу там, где её прочтёт агент.
- **Одна фраза перед строками выбора**: файлы линз читаются только с этой линзой, а `CLAUDE_PLUGIN_ROOT` в них — папка
  plugin-а (как в `harness/agents/implementer.md`): Claude Code подставляет путь только в определение агента.
- **Строка «Plugin root:» третьей строкой** файла «implementer's report» — её требует
  `harness/bin/tests/start-context.test.sh` у каждого файла skill-а с `${CLAUDE_PLUGIN_ROOT}`.
- **Файл вне «Где в коде»: `harness/evals/lib/coverage.json`.** Без него красный
  `test/contract/harness-evals-run.test.ts`: карта eval-ов называет каждый файл правил. «implementer's report» добавлен в
  case `reviewer-verdict`, «tests and interface» — в `uncovered` (ни один case не даёт раннего review).

Заметка для review: в перенесённом тексте «above» («the mutation rules above», «(above)» у временного HOME, «the format
above») теперь указывает на `reviewer.md`, а не на текст выше в том же файле; слова не правились по условию Ticket-а.

PR открыт против `main`. После rebase на main в нём нет commit-ов эпика: PR эпика #3139 уже влит.
Gate fast не запускался (бриф запрещает на этом Mac); eval `reviewer-verdict` не запускался — он платный.
