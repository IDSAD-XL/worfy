# 17 — Текст skills: таблица Wave аудита — строка на Wave; frontier Epic-а — через `epic-status --json`

Type: task
Status: open
Blocked by: —
Source: [spec.md](../spec.md), раздел «Текст skills и агентов», находки skills-2, skills-3

Кто: агент. Глубина review — `low`. Важность: LOW (обе понижены перекрёстной проверкой с MED).

## Что происходит

- `harness/skills/continuous-audit/SKILL.md:227-228` — таблица «Waves» в `spec.md` аудита: «one row per ticket», колонки
  `| Ticket | Files (trail section) | Migration (yes/no) | Wave |`. А `harness/skills/to-tickets/SKILL.md:62` и
  `harness/skills/to-spec/SKILL.md:75-77` пишут строку на Wave (`| Wave | Tickets | Why |`), и
  `harness/skills/epic-wave/step-1-preflight.md:143` на «run wave N of epic X» берёт «the tickets of row N». С таблицей
  аудита строка N — один Ticket, а не Wave N. (Этот Epic сам пишет таблицу по нынешнему тексту и добавляет строку
  на Wave под ней.)
- `harness/agents/critic.md:52` — «`epic-status <epic>` shows which tickets are open, done and unblocked»;
  `harness/bin/TICKETS.md:509-510` — `epic-status <epic>` перечисляет frontier (не заблокированные открытые Ticket-ы).
  На деле `epic-status <epic>` печатает одну строку Stage (`epic-status:2-3`; `lineFor`, `:648-700`, называет первый не
  законченный Ticket).

## Что делаем

1. `continuous-audit/SKILL.md`: таблица «Waves» — строка на Wave, колонки как у `to-tickets`; файлы каждого Ticket-а
   остаются в его разделе «Где в коде».
2. `critic.md` и `TICKETS.md`: frontier берётся из `epic-status --json <epic>` (поля `state` и `blockedNums`), а
   `epic-status <epic>` описан как строка Stage.

## Готово, когда

- [ ] Test текста: `continuous-audit/SKILL.md` описывает таблицу Wave теми же колонками, что `to-tickets/SKILL.md`.
- [ ] Test текста: `critic.md` и `TICKETS.md` не говорят, что `epic-status <epic>` перечисляет Ticket-ы.
- [ ] gate fast зелёный.

## Тесты

- `harness/bin/tests/agents-text.test.sh` — пункты 1, 2 (extend).

## Где в коде

- `harness/skills/continuous-audit/SKILL.md` — раздел «5. Waves»
- `harness/agents/critic.md` — как читать состояние Epic-а
- `harness/bin/TICKETS.md` — определение frontier
- `harness/bin/tests/agents-text.test.sh` — test-ы текста
