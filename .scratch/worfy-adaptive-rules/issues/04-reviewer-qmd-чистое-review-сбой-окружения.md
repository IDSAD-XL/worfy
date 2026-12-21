# 04: Reviewer — чистое review как исход, дефект против сбоя окружения

Type: task
Status: done 2026-12-19T05:44Z
PR: #3170
Branch: worfy-adaptive-rules/04
Blocked by: 18
Source: [spec.md](../spec.md), «Таблица решений», A4 (сторона Reviewer), C2, C6; «Решения владельца», 3

Кто: агент. Глубина review — `high` (правило, на котором держится покрытие review).

## Что происходит

Номера строк — по main `fb7ebdb80`. Весь текст Reviewer-а, линзы и проверка UI — в одном файле
`harness/agents/reviewer.md`: Ticket 18 отклонил разбиение на файлы линз (`stop: c1`), и правки этого Ticket-а идут
в `reviewer.md`.

- **`qmd` перед каждым замечанием** (`harness/agents/reviewer.md:46-52`): «Before you call something a finding, ask
  `qmd` whether it has already been decided». Замечания `low` в Ticket-ы не идут (skill `ship-ticket`, шаг 7,
  группа Noted), а поиск стоит каждый раз.
- **Чистое review.** Задача Reviewer-а — «refute the claim "everything is fine"» (`reviewer.md:40`). Строка «clean»
  в формате есть (`:205`), но условия, при которых чистое review — полноценный исход, не записаны.
- **Сбой окружения как дефект.** Не смог снять экран (сборка упала, Playwright не встал) — «a `[med]` finding with
  the reason» (`reviewer.md:137-140`, абзац «UI ticket — screenshots in both themes», `:126-140`). Отсутствие
  снимка — не дефект UI. Gate с кодом 3 уже отделён: «a broken environment, not broken code» (`reviewer.md:265-267`).
- **Code story** проверяется в линзе «implementer's report» (`reviewer.md:238-247`), хотя это документ.

## Что делаем

1. **A4 — не делаем: отклонено отчётом Ticket-а 18 (`evals-history/review-variants-2026-12/report.md`, строка
   решения для Ticket-а 04).** Вариант `a4` напечатал `stop: a4`; правило `qmd` в `reviewer.md:46-52` остаётся
   прежним. Прежний текст пункта, не исполняется: ~~Абзац `:46-52`: `qmd` — перед находкой `high` или `med`, не
   перед `low`. Находка против принятого ADR допустима, если она называет предпосылку ADR, которая перестала
   выполняться, и доказательство этого. Предупреждение «индекс — снимок с начала Session, его молчание ничего не
   доказывает» остаётся.~~
2. **C2 — чистое review.** В `reviewer.md`, рядом с `:40`: чистое review — полноценный исход, если ответ
   называет, какие важные утверждения изменения ты пытался опровергнуть и чем (команда с exit code или `path:line`).
   Для находки — сценарий, последствие и доказательство (как уже требует формат `:200-201`). Остаются: проверка
   исчезнувшего поведения (`:54-57`), обе стороны вызова (`:83-87`), локальная сборка и feature flags (`:72-81`),
   намерение исходного Ticket-а (`:89-98`), границы diff (`:59-70`), узкий повторный круг (`:142-147`).
3. **C6 — три вида строк.**
   - Дефект — находка `[high|med|low]`, как сейчас.
   - Нет доказательства — строка `no evidence: <what> — <why>`. Если артефакт обязателен (бриф, Ticket или Profile
     требуют снимки, лог, Evidence), verdict остаётся отказом: `REJECTED: no evidence: <what> — <why>`.
   - Сбой окружения — строка `environment: <what failed> — <the error line>`. Сам по себе — не дефект кода. Gate 3 и
     127 остаются `REJECTED: gate 3 — …`, как требует skill.
   В абзаце UI `reviewer.md:126-140`: Playwright не встал или сборка упала — строка `environment:`, не `[med]`
   (`:137-140`). Если снимки обязательны — `no evidence: screenshots — …`. Проверка обеих тем и один исполнитель
   снимков на круг остаются.
4. **Code story — в проверку документации.** Пункт про Code story (`reviewer.md:238-247`) переезжает из раздела
   `### Lens: implementer's report` (`:219-279`) в раздел `### Lens: documentation` (`:301-315`) того же файла. В
   линзе «implementer's report» на его месте — одна строка: «the Code story is checked by the lens documentation,
   its paragraph Code story; when no reviewer of the round has the lens documentation (the gate of a Wave at `low`
   depth), check it by that paragraph yourself». Так Verifier Wave проверяет её как раньше.
5. **Contract test** в `agents-text.test.sh` — каждое новое правило держит своя фраза (критерии ниже).

## Готово, когда

- [ ] Не сделано: пункт 1 (A4, `qmd` только перед `high` и `med`) отклонён отчётом Ticket-а 18
      (`evals-history/review-variants-2026-12/report.md`, строка решения для Ticket-а 04, `stop: a4`). Правило `qmd`
      в `harness/agents/reviewer.md:46-52` и его проверки в `agents-text.test.sh` остаются прежними.
- [ ] Shell test: `reviewer.md` называет чистое review исходом и требует список опровергнутых утверждений с exit code
      или `path:line`; все шесть сохранённых проверок пункта 2 на месте (по фразе на каждую).
  - evidence: test-run pass · `bash harness/bin/tests/agents-text.test.sh` exit 0 · mac - · 998e47f452136791f8f4f3781129e4731edc66a0
- [ ] Shell test: формат ответа `reviewer.md` (`:198-210`) знает строки `no evidence:` и `environment:`; абзац UI
      (`:126-140`) больше не называет недоступный Playwright находкой `[med]`; обязательные снимки дают
      `REJECTED: no evidence:`.
  - evidence: test-run pass · `bash harness/bin/tests/agents-text.test.sh` exit 0; `bash harness/bin/tests/epic-wave-ship-ticket.test.sh` exit 0 · mac - · 998e47f452136791f8f4f3781129e4731edc66a0
- [ ] Shell test: пункт Code story — в разделе `### Lens: documentation` файла `reviewer.md`; раздел
      `### Lens: implementer's report` ссылается на него и велит Verifier-у Wave проверять её самому.
  - evidence: test-run pass · `bash harness/bin/tests/agents-text.test.sh` exit 0 · mac - · 998e47f452136791f8f4f3781129e4731edc66a0
- [ ] Mutant: вернуть «[med] finding» для недоступного Playwright — test красный; убрать строку про Verifier — test
      красный.
  - evidence: test-run pass · `bash harness/bin/tests/agents-text.test.sh` exit 0 on the change, exit 1 on each of 33 mutants in copies of harness/ · mac - · 998e47f452136791f8f4f3781129e4731edc66a0
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · ci-ok and lint-typecheck success on head 13bfdf3 of #3170 · linux - · 13bfdf33eb2a1d773fa3d7dd7ee72d9fee29c4ad

## Тесты

- `harness/bin/tests/agents-text.test.sh` — критерии 2–5.
- Брифу — `harness/bin/tests/agents-text.test.sh`, `harness/bin/tests/epic-wave-ship-ticket.test.sh`,
  `harness/bin/tests/skill-blocks.test.sh`, `test/contract/harness-evals.test.ts`.
- Eval-ы `harness/evals/reviewer-verdict`, `harness/evals/reviewer-intended-breakage` — платные; запуск решает
  Orchestrator по `rules-merge.md`.

## Где в коде

- `harness/agents/reviewer.md` — задача (`:40`), `qmd` (`:46-52`, не меняется), абзац UI и недоступный Playwright
  (`:126-140`), формат ответа (`:198-210`), линза «implementer's report» и пункт Code story (`:219-279`,
  `:238-247`), линза «documentation» (`:301-315`)
- `harness/bin/tests/agents-text.test.sh`
