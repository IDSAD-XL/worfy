# 05 — Конец Wave: отчёт печатает готовую команду следующей Wave

Type: task
Status: claimed 2026-12-05T02:43Z
Blocked by: —
Source: [spec.md](../spec.md), «Ticket-ы», строка 05; «Решения по реализации» («Конец Wave»); история 13; «Волны», Wave 1

Кто: агент. Глубина ревью — `medium`.

## Что происходит

Сделано частично (сверка с `main` 2026-12-04):

- `harness/bin/wave-brief:372-373` печатает раздел `## Next wave` со строкой вида `ready (…): 03, 04` (PR #941).
- В Session с человеком этот brief попадает в отчёт Wave (`harness/skills/epic-wave/step-5-report.md:113-121`).
- Готовой команды `/worfy:epic-wave tickets NN, NN of epic X` нет ни там, ни там. Без приложения Autopilot-а нет, и
  человек набирает команду сам.

## Что строить

1. Раздел `## Next wave` печатает готовую строку `/worfy:epic-wave tickets NN, NN of epic X` с номерами готовых
   Ticket-ов — в той форме, которую принимает `/worfy:epic-wave`.
2. Когда готовых Ticket-ов нет — строка говорит, чего ждать, а не печатает пустую команду.
3. Отчёт Wave (`step-5-report.md`) показывает эту строку.

## Где в коде

- `harness/bin/wave-brief` — раздел `## Next wave`
- `harness/skills/epic-wave/step-5-report.md` — отчёт Wave
- `harness/bin/tests/wave-brief.test.sh` — новые случаи

## Готово, когда

- [ ] Shell test: при готовых Ticket-ах `## Next wave` содержит строку `/worfy:epic-wave tickets 03, 04 of epic <epic>`
      ровно в форме, которую принимает `/worfy:epic-wave`.
- [ ] Shell test: без готовых Ticket-ов команды нет, есть строка, чего ждать.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
