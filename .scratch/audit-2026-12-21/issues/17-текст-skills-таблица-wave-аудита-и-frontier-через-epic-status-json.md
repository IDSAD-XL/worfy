# 17 — Текст skills: таблица Wave аудита — строка на Wave; frontier Epic-а — через `epic-status --json`

Type: task
Status: done 2026-12-22T12:33Z
PR: #3219
Branch: audit-2026-12-21-17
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
  - evidence: test-run pass · `bash harness/bin/tests/agents-text.test.sh` exit 0 · mac - · fbddcb7ffe82ac959e60887fc281345de89bb11e
  - evidence: review pass · PR #3219 · - - · fccbd0e357d986fecfec8579ddc700a5916cd9bc
- [ ] Test текста: `critic.md` и `TICKETS.md` не говорят, что `epic-status <epic>` перечисляет Ticket-ы.
  - evidence: test-run pass · `bash harness/bin/tests/agents-text.test.sh` exit 0 · mac - · fbddcb7ffe82ac959e60887fc281345de89bb11e
  - evidence: review pass · PR #3219 · - - · fccbd0e357d986fecfec8579ddc700a5916cd9bc
- [ ] gate fast зелёный.

## Тесты

- `harness/bin/tests/agents-text.test.sh` — пункты 1, 2 (extend).

## Где в коде

- `harness/skills/continuous-audit/SKILL.md` — раздел «5. Waves»
- `harness/agents/critic.md` — как читать состояние Epic-а
- `harness/bin/TICKETS.md` — определение frontier
- `harness/bin/tests/agents-text.test.sh` — test-ы текста

## Итог

- `continuous-audit/SKILL.md`, раздел 5: таблица «Waves» — шапка `| Wave | Tickets | Why |`, строка на Wave в той же форме,
  что пишет `to-tickets`. Колонок «Files» и «Migration» больше нет: файлы Ticket-а — в его разделе файлов, Ticket с
  миграцией назван в «Why».
- `critic.md` и `TICKETS.md` («Frontier»): Ticket-ы берутся из `epic-status --json`, `epic-status <epic>` описан как строка Stage.
- Отличие от текста Ticket-а: `epic-status --json <epic>` имя Epic-а не учитывает и печатает Ticket-ы всех Epic-ов, поэтому
  в тексте стоит `epic-status --json` с отбором по полю `epic`.
- Test-ы — `harness/bin/tests/agents-text.test.sh`: 6 новых проверок, на прежнем тексте красные. Ответ gate fast — в описании PR.
