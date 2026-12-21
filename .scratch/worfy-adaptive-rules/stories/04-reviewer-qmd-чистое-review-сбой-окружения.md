# Code story — worfy-adaptive-rules 04: Reviewer — чистое review как исход, дефект против сбоя окружения

Kind: pr · Epic: worfy-adaptive-rules · Ticket: 04 · PR: - · Language: ru

## 1. Что было не так

Reviewer должен опровергать «всё хорошо», но нигде не было сказано, когда чистое review — полноценный исход. Сбой
окружения (сборка упала, Playwright не встал) записывался находкой `[med]`, как дефект UI. Проверка Code story жила в
линзе «implementer's report», хотя story — документ.

- Требование: [Что происходит](../issues/04-reviewer-qmd-чистое-review-сбой-окружения.md#что-происходит)

## 2. Чистое review — исход, если названо, что опровергали

Code: `harness/agents/reviewer.md:46-51` · key lines: 46, 47, 48, 50

```md
**A clean review is a full outcome**, not a failure to find something. It counts when the answer
names the important claims of the change you tried to refute and what you tried each with: a
command with its exit code or a `path:line` (the `tried:` lines of the answer format). A finding
names the scenario, its consequence and the evidence, as the answer format below asks. A clean
review keeps every check below: what the change removed, both sides of a call, the local build and
feature flags, the intent of the ticket, the scope of the diff, the narrow repeat round.
```

- Что делает: чистое review засчитывается, когда ответ называет важные утверждения изменения и чем каждое пытались
  опровергнуть — командой с exit code или `path:line`; шесть прежних проверок остаются.
- Почему здесь: тикет просит абзац рядом с задачей Reviewer-а (`:40`, «Что делаем», пункт 2); абзац стоит сразу после
  неё и до абзаца `qmd`.
- Без него: чистый ответ без следов проверки неотличим от ответа, где ничего не проверяли.
- Требование: [Что делаем, пункт 2](../issues/04-reviewer-qmd-чистое-review-сбой-окружения.md#что-делаем)
- Риски и пробелы test-ов: test держит слова правила, а не поведение модели; eval-ы Reviewer-а платные и не
  запускались.

## 3. Формат ответа: строки `no evidence:` и `environment:`

Code: `harness/agents/reviewer.md:213-219` · key lines: 213, 215, 216, 217

```md
- `no evidence: <what> — <why>`: evidence you needed is missing or could not be got. When the brief,
  the ticket or the profile requires it (screenshots, a log, Evidence lines), it is a refusal:
  `REJECTED: no evidence: <what> — <why>`, under the lens implementer's report as the verdict line;
- `environment: <what failed> — <the error line>`: a broken environment, on its own not a defect of
  the code; a gate exit 3 or 127 stays `REJECTED: gate 3 — …` (lens implementer's report);
- for a clean answer, a line per important claim you tried to refute: `tried: <claim> — <command
  and exit code | path:line>`;
```

- Что делает: отделяет дефект (`[high|med|low]`) от отсутствия доказательства и от сбоя окружения. Обязательный
  артефакт, которого нет, — отказ `REJECTED: no evidence: …`; gate 3 и 127 остаются `REJECTED: gate 3 — …`.
- Почему здесь: тикет называет формат ответа (`:198-210`, «Что делаем», пункт 3).
- Без него: сломанное окружение уходило в rework как дефект кода.
- Требование: [Что делаем, пункт 3](../issues/04-reviewer-qmd-чистое-review-сбой-окружения.md#что-делаем)
- Риски и пробелы test-ов: для линз без строки вердикта отказ `REJECTED: no evidence:` — обычная строка ответа; как её
  сортирует Orchestrator, этот тикет не меняет.

## 4. Абзац UI: недоступный Playwright — не находка

Code: `harness/agents/reviewer.md:144-151` · key lines: 144, 145, 146, 148

```md
screenshot and to the code `path:line`. If you could not take them: Playwright does not install, or
the build fails on the base branch too — an `environment:` line with the error line, not a defect of
the code; a build that fails only with the diff is a defect of the diff, a finding; you do not know
the address — a `no evidence: screenshots — <why>` line. When the brief, the ticket or the
profile requires the screenshots, either way the answer carries `REJECTED: no evidence: screenshots
— <why>`. Neither is a "could not verify" line: screenshots can be automated, and the rule about
manual checks below does not apply to them. If the brief assigned screenshots to another reviewer —
do not take them.
```

- Что делает: Playwright не встал или сборка падает и на base-ветке — строка `environment:`; сборка, которую сломал
  diff, — находка; неизвестен адрес — `no evidence:`; при обязательных снимках ответ несёт
  `REJECTED: no evidence: screenshots — …`.
- Почему здесь: тикет называет абзац `:126-140`.
- Без него: отсутствие снимка оставалось бы находкой `[med]`, хотя UI не дефектен.
- Требование: [Что делаем, пункт 3](../issues/04-reviewer-qmd-чистое-review-сбой-окружения.md#что-делаем)
- Риски и пробелы test-ов: чтобы отличить сбой окружения от дефекта, Reviewer собирает base-ветку; test держит
  только слова правила. Ревью круга 1 попросило это различие.

## 5. Code story — в линзе documentation, указатель — в линзе отчёта

Code: `harness/agents/reviewer.md:256-258` · key lines: 256, 257, 258

```md
- **The Code story** is checked by the paragraph Code story of the lens documentation. Check it by
  that paragraph yourself, unless your brief names a reviewer of the round with the lens
  documentation.
```

- Что делает: линза «implementer's report» больше не держит проверку story, а отсылает к абзацу Code story линзы
  documentation (`harness/agents/reviewer.md:334-343`, перенесён слово в слово). Verifier проверяет story сам, если его бриф не называет
  reviewer-а круга с этой линзой.
- Почему здесь: тикет просит этот перенос и эту строку («Что делаем», пункт 4).
- Без него: на глубине `medium` и `high` reviewer-ы Wave берут `review.ticket_lenses`, где линзы documentation нет, а
  бриф Verifier-а не называет линзы круга — story не проверял бы никто (review, круг 1).
- Требование: [Что делаем, пункт 4](../issues/04-reviewer-qmd-чистое-review-сбой-окружения.md#что-делаем)
- Риски и пробелы test-ов: если бриф назовёт reviewer-а с линзой documentation, а тот не проверит story, Verifier
  её тоже не проверит.

## 6. Skill epic-wave знает `REJECTED: no evidence:`

Code: `harness/skills/epic-wave/step-3-findings-and-rework.md:40-43` · key lines: 41, 42

```md
rework round. `REJECTED: gate 3 …` is not a disagreement and has no findings to sort: it keeps its
own rule above. `REJECTED: no evidence: …` is not a disagreement either: it goes to Act on, and its
rework round produces the missing evidence (takes the screenshots, saves the log) rather than argues
with the verifier. The verifier's brief does not change: the verifier does not sort, it answers in its
```

- Что делает: отказ за отсутствие доказательства — не спор с Verifier-ом: он идёт в Act on, и круг rework добывает
  доказательство (снимает экран, сохраняет log). Абзац UI того же раздела
  (`harness/skills/epic-wave/step-3-verification-gate.md:161-163`) называет UI ticket без снимков
  `REJECTED: no evidence: screenshots — <why>` вместо находки средней тяжести.
- Почему здесь: ревью круга 1 нашло, что skill знал только правило `REJECTED: gate 3` и противоречил новому абзацу UI
  Reviewer-а.
- Без него: Orchestrator сортировал бы такой отказ как спорную находку, а абзац UI skill-а оставался бы находкой `med`.
- Требование: [Что делаем, пункт 3](../issues/04-reviewer-qmd-чистое-review-сбой-окружения.md#что-делаем)
- Риски и пробелы test-ов: `epic-wave-ship-ticket.test.sh` держит слова правила; как его исполняет Orchestrator,
  test не проверяет.

## 7. Что сознательно не меняли

- Абзац `qmd` (`harness/agents/reviewer.md:53-59`): пункт A4 отклонён отчётом Ticket-а 18 (`stop: a4`); новая проверка в
  `agents-text.test.sh` держит его фразу.
- Пункт «The `self_check` field» линзы «implementer's report» (Ticket 07).
- На странице `docs/features/code-stories.md` поправлены только фразы о том, кто проверяет story.

## 8. Как проверено

- `bash harness/bin/tests/agents-text.test.sh` — exit 0, 729 проверок; `epic-wave-ship-ticket.test.sh` — exit 0, 819.
- 25 mutant-ов круга 1 и 8 mutant-ов круга rework в копиях всей папки `harness/`, по одному на каждую закреплённую
  фразу: каждый — exit 1; среди них возврат «`[med]` finding» в абзац UI и удаление строки про Verifier.
- `review-depth`, `start-context`, `hook-cost`, `skill-blocks`, `plugin-neutral` — exit 0.
- `pnpm typecheck`, `pnpm lint`, `node scripts/check-personal.mjs` — exit 0.

## Проверить себя

1. Reviewer не смог снять экран: Playwright не установился. Снимки ни бриф, ни тикет не требуют. Что он пишет?
   Ответ: строку `environment:` со строкой ошибки; это не находка и не отказ.
   Строки: `harness/agents/reviewer.md:144-146`
2. Wave на глубине `high`, бриф Verifier-а не называет линз круга. Кто проверяет Code story?
   Ответ: Verifier сам, по абзацу Code story линзы documentation.
   Строки: `harness/agents/reviewer.md:256-258`
3. Когда чистое review засчитывается как исход?
   Ответ: когда ответ называет утверждения, которые пытались опровергнуть, и чем — команда с exit code или `path:line`.
   Строки: `harness/agents/reviewer.md:46-48`
