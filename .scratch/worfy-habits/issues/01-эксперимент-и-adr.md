# 01: Отчёт эксперимента «верит ли модель», ADR-0126 и термин Habit

Type: task
Status: done 2026-12-20T16:05Z
PR: #3183
Blocked by: —
Source: [spec.md](../spec.md), «Эксперимент», «Решения владельца 2026-12-20»

Кто: Orchestrator (платные запуски — только его). Глубина review — `low` (только документы).

## Что происходит

Эксперимент прогнан до Epic-а вне репозитория: `claude -p` в `bypassPermissions`, временный HOME на каждый запуск,
Opus 5.5. Результаты и скрипт — в папке Orchestrator-а; в репозитории их нет.

## Что делаем

1. `evals-history/habits-2026-12/`: `run.mjs` (скрипт стенда без путей машины), `results.jsonl` (все строки, пути
   временных папок заменены на `<tmp>`), `report.md` — сценарии, варианты, таблица «вариант × выполнено/всего»,
   стоимость, вывод для дизайна (где и какой формулировкой Habit работает).
2. ADR-0126 «Habit-ы владельца дописываются в его сообщение без видимой метки»: контекст (остановки на безопасных
   действиях, `bypassPermissions` по умолчанию), решение, отвергнутые варианты (отдельный блок worfy, системные правила,
   видимая метка) с цифрами эксперимента, последствия (вырез при чтении, только владелец заводит Habit-ы, hook-и не
   снимаются).
3. Термин **Habit** в `CONTEXT.md` (раздел про Session или новый), с `_Avoid_`.
4. Раздел «Эксперимент» в `spec.md` получает итоговую таблицу.

## Готово, когда

- [ ] `report.md` содержит таблицу по всем вариантам с числами из `results.jsonl` и стоимость прогона.
  - evidence: commit pass · report.md: table of all 16 scenario × variant rows, numbers from results.jsonl (66 runs), recorded cost 4.99 USD · - - · 315271a66316585972bd6148cadd487558e1fb2d
- [ ] ADR-0126 принят в `docs/adr/`, номер не занят открытыми PR.
  - evidence: commit pass · docs/adr/0126-habits-in-the-users-message.md; no open PR touches docs/adr/0126 · - - · 315271a66316585972bd6148cadd487558e1fb2d
- [ ] `CONTEXT.md` определяет Habit; `node scripts/check-personal.mjs` — exit 0; в `results.jsonl` нет путей машины.
  - evidence: test-run pass · CONTEXT.md defines Habit; node scripts/check-personal.mjs exit 0; grep /Users|/var/folders in results.jsonl: 0 · mac - · 315271a66316585972bd6148cadd487558e1fb2d

## Test-ы

- Документы: `check-personal`, `evidence-check --changed`.

## Где в коде

- `evals-history/habits-2026-12/report.md`, `results.jsonl`, `run.mjs`
- `docs/adr/0126-habits-in-the-users-message.md`
- `CONTEXT.md`
