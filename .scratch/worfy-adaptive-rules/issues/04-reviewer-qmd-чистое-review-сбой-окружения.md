# 04: Reviewer — `qmd` только перед `high` и `med`, чистое review как исход, дефект против сбоя окружения

Type: task
Status: open
Blocked by: 03, 18
Source: [spec.md](../spec.md), «Таблица решений», A4 (сторона Reviewer), C2, C6; «Решения владельца», 3

Кто: агент. Глубина review — `high` (правило, на котором держится покрытие review).

## Что происходит

Номера строк — по main `7d0ffa795`; после Ticket-ов 02 и 03 текст линз и UI лежит в
`harness/skills/ship-ticket/reviewer-*.md`, ищите по заголовкам.

- **`qmd` перед каждым замечанием** (`harness/agents/reviewer.md:46-52`): «Before you call something a finding, ask
  `qmd` whether it has already been decided». Замечания `low` в Ticket-ы не идут (skill `ship-ticket`, шаг 7,
  группа Noted), а поиск стоит каждый раз.
- **Чистое review.** Задача Reviewer-а — «refute the claim "everything is fine"» (`reviewer.md:40`). Строка «clean»
  в формате есть (`:205`), но условия, при которых чистое review — полноценный исход, не записаны.
- **Сбой окружения как дефект.** Не смог снять экран (сборка упала, Playwright не встал) — «a `[med]` finding with
  the reason» (`reviewer.md:137-139`, после Ticket-а 03 — в `reviewer-ui-checks.md`). Отсутствие снимка — не
  дефект UI. Gate с кодом 3 уже отделён: «a broken environment, not broken code» (`reviewer.md:265-267`).
- **Code story** проверяется в линзе «implementer's report» (`reviewer.md:238-247`), хотя это документ.

## Что делаем

1. **A4.** Абзац `:46-52`: `qmd` — перед находкой `high` или `med`, не перед `low`. Находка против принятого ADR
   допустима, если она называет предпосылку ADR, которая перестала выполняться, и доказательство этого.
   Предупреждение «индекс — снимок с начала Session, его молчание ничего не доказывает» остаётся.
   **Если отчёт Ticket-а 18 отклонил вариант A4**, этот пункт не делается, и «Итог» называет строку отчёта.
2. **C2 — чистое review.** В ядро `reviewer.md`, рядом с `:40`: чистое review — полноценный исход, если ответ
   называет, какие важные утверждения изменения ты пытался опровергнуть и чем (команда с exit code или `path:line`).
   Для находки — сценарий, последствие и доказательство (как уже требует формат `:199-200`). Остаются: проверка
   исчезнувшего поведения (`:54-58`), обе стороны вызова (`:83-88`), локальная сборка и feature flags (`:72-82`),
   намерение исходного Ticket-а (`:89-104`), границы diff (`:59-71`), узкий повторный круг (`:142-147`).
3. **C6 — три вида строк.**
   - Дефект — находка `[high|med|low]`, как сейчас.
   - Нет доказательства — строка `no evidence: <what> — <why>`. Если артефакт обязателен (бриф, Ticket или Profile
     требуют снимки, лог, Evidence), verdict остаётся отказом: `REJECTED: no evidence: <what> — <why>`.
   - Сбой окружения — строка `environment: <what failed> — <the error line>`. Сам по себе — не дефект кода. Gate 3 и
     127 остаются `REJECTED: gate 3 — …`, как требует skill.
   В `reviewer-ui-checks.md`: Playwright не встал или сборка упала — строка `environment:`, не `[med]`. Если снимки
   обязательны — `no evidence: screenshots — …`. Проверка обеих тем и один исполнитель снимков на круг остаются.
4. **Code story — в проверку документации.** Абзац про Code story — в `reviewer-lens-documentation.md`. В
   `reviewer-lens-implementer-report.md` — одна строка: «the Code story is checked by
   `reviewer-lens-documentation.md`, section Code story; when no reviewer of the round has the lens documentation (the
   gate of a Wave at `low` depth), check it by that section yourself». Так Verifier Wave проверяет её как раньше.
5. **Contract test** в `agents-text.test.sh` — каждое новое правило держит своя фраза (критерии ниже).

## Готово, когда

- [ ] Shell test `agents-text.test.sh`: правило `qmd` называет `high` и `med` и не требует поиска перед `low`;
      фраза про предпосылку ADR есть. (Если пункт 1 не делался — test держит прежний текст.)
- [ ] Shell test: ядро называет чистое review исходом и требует список опровергнутых утверждений с exit code или
      `path:line`; все шесть сохранённых проверок пункта 2 на месте (по фразе на каждую).
- [ ] Shell test: формат ответа знает строки `no evidence:` и `environment:`; `reviewer-ui-checks.md` больше не
      называет недоступный Playwright находкой `[med]`; обязательные снимки дают `REJECTED: no evidence:`.
- [ ] Shell test: абзац Code story — в `reviewer-lens-documentation.md`; `reviewer-lens-implementer-report.md`
      ссылается на него и велит Verifier-у Wave проверять её самому.
- [ ] Mutant: вернуть «[med] finding» для недоступного Playwright — test красный; убрать строку про Verifier — test
      красный.
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `harness/bin/tests/agents-text.test.sh` — критерии 1–5.
- Брифу — `harness/bin/tests/agents-text.test.sh`, `harness/bin/tests/epic-wave-ship-ticket.test.sh`,
  `harness/bin/tests/skill-blocks.test.sh`, `test/contract/harness-evals.test.ts`.
- Eval-ы `harness/evals/reviewer-verdict`, `harness/evals/reviewer-intended-breakage` — платные; запуск решает
  Orchestrator по `rules-merge.md`.

## Где в коде

- `harness/agents/reviewer.md` — `qmd` (`:46-52`), задача и формат ответа (`:40`, `:198-210`)
- `harness/skills/ship-ticket/reviewer-ui-checks.md` — недоступный Playwright
- `harness/skills/ship-ticket/reviewer-lens-implementer-report.md` — строка про Code story
- `harness/skills/ship-ticket/reviewer-lens-documentation.md` — абзац Code story
- `harness/bin/tests/agents-text.test.sh`
