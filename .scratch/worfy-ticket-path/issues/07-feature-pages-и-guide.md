# 07 — Feature pages EN и RU (Workflow, Flight Recorder, Epic frames) и статья Guide

Type: task
Status: claimed 2026-12-05T06:16Z
Branch: worfy-ticket-path/07
Blocked by: 02, 04, 05, 06
Source: [spec.md](../spec.md), «Ticket-ы», 7; «Слова» (Stage, возврат, путь Ticket-а); «Решение»; «Решено советником»;
«Волны», Wave 5

Кто: агент. Глубина ревью — `medium`.

## Что происходит

- `docs/features/workflow.md` описывает флаг `↺` без счёта; путь Ticket-а и popover «путь» нигде не описаны.
- `docs/features/flight-recorder.md` описывает Retries и вкладку Rounds без ряда Stages с дугами.
- `docs/features/epic-frames.md` не знает сводки Epic-а.

## Что строить

1. `docs/features/workflow.md` и ru: `↺N`, `Rework ×N`, popover «путь» — Stages, дуги, список попыток, причины,
   «новый commit · причина неизвестна», время «≈»; как читается путь и как часто (Ticket-ы в работе раз в 5 минут,
   остальные по запросу, ничего на диске).
2. `docs/features/flight-recorder.md` и ru: ряд Stages с дугами в Detail panel и во вкладке Rounds.
3. `docs/features/epic-frames.md` и ru: сводка Epic-а в шапке Epic frame.
4. Статья Guide: путь Ticket-а в теме Workflow, EN и RU.
5. Страницы описывают то, что влито Ticket-ами 01–06, с путями кода в How it works.

## Где в коде

- `docs/features/workflow.md`, `docs/features/ru/workflow.md`
- `docs/features/flight-recorder.md`, `docs/features/ru/flight-recorder.md`
- `docs/features/epic-frames.md`, `docs/features/ru/epic-frames.md`
- `src/renderer/guide/topics/workflow/en.json`, `src/renderer/guide/topics/workflow/ru.json` — тема Guide Workflow

## Готово, когда

- [ ] Страницы EN и RU говорят одно и то же: `↺N`, `Rework ×N`, popover «путь», ряд в Run history, сводка Epic-а,
      частота чтения и квота GitHub.
- [ ] Тема Guide Workflow на EN и RU называет путь Ticket-а и `↺N`.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
