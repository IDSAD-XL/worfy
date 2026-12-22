# 18 — Текст skills: устаревший lock e2e оставлен библиотеке; ответ `profile` на отсутствующее поле назван верно

Type: task
Status: claimed 2026-12-22T01:31Z
Branch: audit-2026-12-21-18
Blocked by: —
Source: [spec.md](../spec.md), раздел «Текст skills и агентов», находки skills-4, skills-5

Кто: агент. Глубина review — `low`. Важность: LOW (обе перечитаны, перекрёстной проверки не было).

## Что происходит

- `harness/skills/ship-ticket/implementer-e2e.md:22` — цикл ожидания lock-а e2e: `[ $(( $(date +%s) - m )) -gt 1800 ] &&
  rmdir "$L"`. Lock, который пишет gate, содержит `holder.json` (`harness/lib/e2e-lock.cjs:11`, `:136`), так что
  `rmdir` всегда падает, и implementer уходит с exit 75 (безопасный исход). Поправить через `rm holder.json` нельзя:
  это отобрало бы lock у живого `gate full`, который идёт дольше 30 минут; `e2e-lock.cjs:156` перед удалением проверяет,
  жив ли держатель, а этот цикл — нет.
- `harness/skills/epic-wave/step-4-land.md:110` — «the field missing, or `null`: `profile --field` prints `null` with
  exit 0». На деле отсутствующее поле — exit 4 и пустой вывод (`harness/bin/profile:539`); `null` с exit 0 — только у
  поля со значением null (`:541`).

## Что делаем

1. `implementer-e2e.md`: ветку `rmdir` убрать; устаревший lock снимает `e2e-lock.cjs` (текст говорит об этом).
2. `step-4-land.md:110`: «missing → exit 4, empty output; `null` → `null`, exit 0; both mean no ci_check».

## Готово, когда

- [ ] Test текста: `implementer-e2e.md` не содержит `rmdir` lock-а.
  - evidence: test-run pass · `bash harness/bin/tests/epic-wave-ship-ticket.test.sh` exit 0 · mac - · 5b18e8f4554af8a3490f18ba18380ccc653d334b
- [ ] Test текста: `step-4-land.md` называет exit 4 для отсутствующего поля.
  - evidence: test-run pass · `bash harness/bin/tests/epic-wave-ship-ticket.test.sh` exit 0 · mac - · 5b18e8f4554af8a3490f18ba18380ccc653d334b
- [ ] gate fast зелёный.

## Тесты

- `harness/bin/tests/epic-wave-ship-ticket.test.sh` — пункты 1, 2 (extend).

## Где в коде

- `harness/skills/ship-ticket/implementer-e2e.md` — ожидание lock-а e2e
- `harness/skills/epic-wave/step-4-land.md` — чтение `ci_check`
- `harness/bin/tests/epic-wave-ship-ticket.test.sh` — test-ы текста

## Итог

- `harness/skills/ship-ticket/implementer-e2e.md` — цикл ожидания больше не смотрит на возраст lock-а и ничего не
  удаляет: шесть `sleep 20`, потом строка `e2e: deferred to gate full` и код 75. Текст говорит, что занятый lock
  implementer не снимает, а брошенный снимает `lib/e2e-lock.cjs`, через который lock берёт `wave-gate`.
- `harness/skills/epic-wave/step-4-land.md` — отсутствующее поле: exit 4 и пустой stdout; `null`: печать `null`, exit 0.
- Test-ы текста — `harness/bin/tests/epic-wave-ship-ticket.test.sh`. Сам цикл гоняет
  `harness/bin/tests/agents-text.test.sh`: его случай «брошенный lock снят и взят» закреплял старое поведение и теперь
  проверяет обратное (lock на месте, код 75).
- `docs/features/autopilot-faults.md` — кто забирает lock прерванного implementer-а.
- Что изменилось в поведении: старый lock без `holder.json` (его оставляет прерванный implementer) цикл раньше снимал;
  теперь следующий implementer отложит свои e2e до CI или gate full, а lock снимет `wave-gate`.
