# 16: Harness не требует блок статуса у Orchestrator-а worfy; остальные Session-и и standalone — как сейчас

Type: task
Status: claimed 2026-12-18T14:36Z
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
- [ ] Shell test: с `WORFY_STATUS_BY_APP=1` в выводе обеих форм нет «four-line status block» и меток блока, есть
      строка-замена; «Ticket status moves through» остаётся.
- [ ] Shell test: с `WORFY_STATUS_BY_APP=0` — как без переменной.
- [ ] Shell test: ни в одном выводе нет строк `<!-- status-block -->`.
- [ ] Mutant: проверка переменной всегда истинна — test красный (standalone потерял блок).
- [ ] Contract test `test/contract/codex-parity.test.ts` зелёный.
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.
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
