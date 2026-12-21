# 16: Harness не требует блок статуса у Orchestrator-а worfy; остальные Session-и и standalone — как сейчас

Type: task
Status: done 2026-12-18T15:27Z
PR: #3157
Branch: worfy-adaptive-rules/16
Blocked by: 15
Source: [spec.md](../spec.md), «Решения владельца», 2 (B3 — уточнение владельца); «Решено при нарезке» (как Harness
знает, что он в приложении)

Кто: агент. Глубина review — `medium`.

## Что происходит

Номера строк — по main `7d0ffa795`.

- Полная форма правил требует блок в каждом рабочем ходе (`harness/hooks/rules/orchestrator.md:121-145`), короткая —
  тоже (`orchestrator-no-profile.md:24-34`).
- После Ticket-а 15 приложение ставит `WORFY_STATUS_BY_APP=1` только запуску Orchestrator-а и строит его блок само.
  Модель Orchestrator-а всё ещё пишет свой, и приложение его не читает. Обычная Session на Session Node и запуск по
  расписанию переменной не получают: им блок никто не строит, и правило для них остаётся.
- `inject-rules.mjs` уже выбирает текст по переменной окружения (`WORFY_SESSION_KIND`, `:24-30`, `:57-72`).
- Phase 3 держит `harness/hooks/tests/rules-hooks.test.sh:817-838`; вывод части целиком сверяется с файлом (`:168-175`);
  короткая форма — дословно (`:344-367`).
- Абзац частей правил на feature page — `docs/features/skills-agents-and-hooks.md:317-323` («and the four-line status
  block»).

## Что делаем

1. **Метки в двух формах правил.** Текст про блок статуса (в полной форме — от «Every turn that does work ends with a
   four-line status block» до «Four lines, no prose.»; в короткой — раздел «Phase 3 — status block») стоит между
   строками `<!-- status-block -->` и `<!-- /status-block -->`.
2. **`inject-rules.mjs orchestrator`:**
   - без `WORFY_STATUS_BY_APP=1` — текст как сейчас, строки меток вырезаны;
   - с ней — текст между метками заменён одной строкой: «worfy builds this Session's status block (Stage, Now, Next,
     Waiting) from the project state: do not write one.» Правила про `bin/ticket`, state file и ADR в Phase 3
     остаются.
3. Значение переменной, кроме `1`, — как без неё. Product Session и Assistant — без изменений (у них нет части
   `orchestrator`).
4. **Feature page** `docs/features/skills-agents-and-hooks.md`: Orchestrator в worfy блок не пишет; обычная Session,
   запуск по расписанию и Session вне worfy — как сейчас.
5. **Contract test** в `rules-hooks.test.sh` — оба случая для обеих форм.

## Готово, когда

- [ ] Shell test `rules-hooks.test.sh`: без переменной вывод полной и короткой формы равен файлу без строк меток;
      четыре метки `Stage` / `Now` / `Next` / `Waiting` на месте; проверки Phase 3 (`:817-838`) зелёные.
  - evidence: test-run pass · `bash harness/hooks/tests/rules-hooks.test.sh` exit 0 (606 passed) · mac - · 782a942948e1c8f672d6b079e4afd96cb17d255a
- [ ] Shell test: с `WORFY_STATUS_BY_APP=1` в выводе обеих форм нет «four-line status block» и меток блока, есть
      строка-замена; «Ticket status moves through» остаётся.
  - evidence: test-run pass · `bash harness/hooks/tests/rules-hooks.test.sh` exit 0, section 2d WORFY_STATUS_BY_APP=1 · mac - · 782a942948e1c8f672d6b079e4afd96cb17d255a
- [ ] Shell test: с `WORFY_STATUS_BY_APP=0` — как без переменной.
  - evidence: test-run pass · `bash harness/hooks/tests/rules-hooks.test.sh` exit 0, section 2d values 0, true and empty · mac - · 782a942948e1c8f672d6b079e4afd96cb17d255a
- [ ] Shell test: ни в одном выводе нет строк `<!-- status-block -->`.
  - evidence: test-run pass · `bash harness/hooks/tests/rules-hooks.test.sh` exit 0, section 2d no marker line in any output · mac - · 782a942948e1c8f672d6b079e4afd96cb17d255a
- [ ] Mutant: проверка переменной всегда истинна — test красный (standalone потерял блок).
  - evidence: test-run pass · `bash harness/hooks/tests/rules-hooks.test.sh` against the mutant with the variable check always true exit 1 (33 checks red) · mac - · 782a942948e1c8f672d6b079e4afd96cb17d255a
- [ ] Contract test `test/contract/codex-parity.test.ts` зелёный.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/codex-parity.test.ts` exit 0 · mac - · 782a942948e1c8f672d6b079e4afd96cb17d255a
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · ci-ok and lint-typecheck success on head c47c9e1 of #3157 · linux - · c47c9e16542fc09050d42c1cb256d54d2bf75240
- [ ] (вручную) На Mac владельца после обновления: Orchestrator в worfy заканчивает ход без блока, Node показывает
      блок, построенный приложением; обычная Session на Session Node в worfy и Claude Code в терминале в том же
      репозитории пишут блок, как раньше.

## Тесты

- `harness/hooks/tests/rules-hooks.test.sh` — критерии 1–5 (extend: `:168-175`, `:344-367`, `:817-838`).
- Брифу — `harness/hooks/tests/rules-hooks.test.sh`, `harness/hooks/tests/session-hooks.test.sh`,
  `test/contract/codex-parity.test.ts`, `test/contract/harness-hook-stdin.test.ts`, `test/contract/harness-evals.test.ts`.
- Eval `harness/evals/status-block` (вне приложения) — платный; запуск решает Orchestrator по `rules-merge.md`.

## Где в коде

- `harness/hooks/inject-rules.mjs` — выбор текста по `WORFY_STATUS_BY_APP`
- `harness/hooks/rules/orchestrator.md` — Phase 3 (`:121-145`)
- `harness/hooks/rules/orchestrator-no-profile.md` — Phase 3 (`:24-34`)
- `harness/hooks/tests/rules-hooks.test.sh`
- `docs/features/skills-agents-and-hooks.md` — абзац частей правил (`:317-323`)

## Итог

- Правило блока статуса стоит между строками `<!-- status-block -->` и `<!-- /status-block -->`:
  `orchestrator.md:123-146`, `orchestrator-no-profile.md:26-36`. Заголовок Phase 3 в обеих формах — вне меток: с
  переменной строка-замена стоит под ним.
- `inject-rules.mjs` (`withStatusRule`, `:170`; вызов `:144`): при `WORFY_STATUS_BY_APP=1` текст между метками
  заменён строкой «worfy builds this Session's status block (Stage, Now, Next, Waiting) from the project state: do not
  write one, even where a skill asks for it.»; иначе (нет переменной, `0`, `true`, пустая) вырезаются только строки меток, остальной текст — слово в
  слово. Строк меток нет ни в одном выводе, в том числе у частей `common`, `product`, `assistant`. Product Session и
  Assistant — без изменений (test раздела 2d).
- Круг 2 (review REJECTED, пункт med): блок просят и skills, которым следует Orchestrator, — отчёт Wave
  (`epic-wave/step-5-report.md`, `epic-wave/SKILL.md`), `continuous-audit`, `overnight-fix-loop`. Skills не правились:
  вне worfy они те же. Вместо этого строка-замена говорит «even where a skill asks for it»; test раздела 2d держит эту
  фразу, mutant «прежняя строка» — 5 проверок красные.
- Отступление от «Что делаем», п. 1 (урок review Ticket-а 11): предложения «"Done" after a green run, not after the
  last edit lands. Failing tests are reported as failing.» вынесены из блока в абзац после метки
  (`orchestrator.md:148`): Orchestrator в worfy пишет отчёт и без блока, правило ему нужно. В блоке осталось «Only
  verified state goes in.». Standalone получает те же предложения, абзац стоит после списка, а не внутри пункта.
- Короткая форма упиралась в предел test-а 1 500 знаков (1 475 + 45 знаков меток). Предел не поднят: в строке
  `— Waiting:` убрано повторное «in the language of reports» — предложением выше уже сказано, что текст после каждой
  метки идёт на языке отчётов. Сейчас 1 493 знака.
- Критерий 2 «"Ticket status moves through" остаётся» — только для полной формы: в короткой этой фразы не было и до
  Ticket-а; для неё test проверяет, что заголовок Phase 3 на месте и вывод равен файлу с заменой.
- Файл вне «Где в коде»: `test/contract/codex-parity.test.ts` — сверяет вывод части `orchestrator` с файлом и держит в
  таблице гарантий строку проверки `rules-hooks.test.sh`; без правки красный. Строки меток вырезаются в `rulesFile` и
  в проверке ряда 7,
  `WORFY_STATUS_BY_APP` добавлена в `MACHINE_VARIABLES` (как `WORFY_SESSION_KIND`), чтобы прогон внутри Orchestrator-а
  worfy проверял то же, что везде.
- Hook `stage-lines.mjs` не тронут — Ticket 17. Eval `status-block` гоняет standalone без переменной: текст для него
  тот же, кроме перенесённого абзаца; платный прогон не запускался.
- Tokens: не знаю.
