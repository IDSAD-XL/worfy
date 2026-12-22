# Code story — audit-2026-12-21 17: Текст skills: таблица Wave аудита — строка на Wave; frontier Epic-а — через `epic-status --json`

Kind: pr · Epic: audit-2026-12-21 · Ticket: 17 · PR: - · Language: ru

## 1. Что было не так

Skill аудита писал таблицу «Waves» строкой на Ticket, а `epic-wave` на «run wave N of epic X» берёт строку N: вместо Wave N
выходил один Ticket. Кроме того, `critic.md` и `TICKETS.md` обещали, что `epic-status <epic>` перечисляет Ticket-ы, хотя он
печатает одну строку Stage.

- Требование: [Что происходит](../issues/17-текст-skills-таблица-wave-аудита-и-frontier-через-epic-status-json.md#что-происходит)

## 2. Таблица Wave аудита — в форме to-tickets

Code: `harness/skills/continuous-audit/SKILL.md:229-233` · key lines: 229, 230

```md
as `worfy:to-tickets` writes it: the header `| Wave | Tickets | Why |`, then one row `| <wave> | <tickets> | <why> |`
per wave, counted from 1, ticket numbers joined by a comma and a space (`05, 06`). `worfy:epic-wave` runs row N on
"run wave N of epic X". A ticket's files stay in its `F tickets.trail_section`; a ticket with a migration is named in
"Why". A single ticket is carried by the skill from `F workflow.ticket_skill` (a bare schema 1
value such as `ship-ticket` means the plugin skill `worfy:ship-ticket`).
```

- Что делает: задаёт шапку и строку на Wave, как у `to-tickets`; файлы остаются в самом Ticket-е, Ticket с миграцией назван в «Why».
- Почему здесь: раздел «5. Waves» назван в «Где в коде» Ticket-а.
- Без него: «run wave N» по таблице аудита запускал бы один Ticket.
- Требование: [Что делаем, п. 1](../issues/17-текст-skills-таблица-wave-аудита-и-frontier-через-epic-status-json.md#что-делаем)
- Риски и пробелы test-ов: test сверяет текст, а не таблицу, которую напишет модель; платный eval не запускался.

## 3. Critic берёт состояние Ticket-ов из JSON

Code: `harness/agents/critic.md:52-54` · key lines: 52, 53

```md
  `${CLAUDE_PLUGIN_ROOT}/bin/epic-status --json` shows which tickets are open, done and unblocked: one
  object per ticket of every epic, with `epic`, `state` and `blockedNums`. `epic-status <epic>` prints
  only the epic's Stage line.
```

- Что делает: называет команду, которая даёт по объекту на Ticket, и её поля; `epic-status <epic>` описан как строка Stage.
- Почему здесь: файл назван в «Где в коде» Ticket-а.
- Без него: critic видел бы только первый не законченный Ticket и не узнал бы, какие ещё открыты.
- Требование: [Что делаем, п. 2](../issues/17-текст-skills-таблица-wave-аудита-и-frontier-через-epic-status-json.md#что-делаем)
- Риски и пробелы test-ов: `--json` печатает Ticket-ы всех Epic-ов, отбор по `epic` остаётся за агентом.

## 4. Определение frontier

Code: `harness/bin/TICKETS.md:509-512` · key lines: 510, 511, 512

```md
- **Frontier**: the **Unblocked** tickets of the epic in `open` state, first by number wins:
  take them from `"${CLAUDE_PLUGIN_ROOT}/bin/epic-status" --json` — the tickets of every epic, so filter by
  `epic`, then by `state`, `blockedParsed` and `blockedNums`. `epic-status <epic>` prints one Stage line, which
  names only the first ticket that is not done.
```

- Что делает: говорит, откуда взять frontier и по каким полям его отобрать; `blockedParsed` отличает «blocker-ов нет» от «строка не разобрана».
- Почему здесь: файл назван в «Где в коде» Ticket-а.
- Без него: читатель искал бы список в строке Stage, где его нет.
- Требование: [Что делаем, п. 2](../issues/17-текст-skills-таблица-wave-аудита-и-frontier-через-epic-status-json.md#что-делаем)
- Риски и пробелы test-ов: test требует `state` и `blockedNums`; пропажу `blockedParsed` он не заметит.

## 5. Test сверяет строку таблицы с to-tickets

Code: `harness/bin/tests/agents-text.test.sh:1586-1590` · key lines: 1586, 1588

```bash
WAVE_ROW="$(grep -oE '\| <wave> \|[^`]*\|' "$ROOT/skills/to-tickets/SKILL.md" | head -n 1)"
AUDIT5="$(awk '/^## 5\. Waves/{s=1} s' "$ROOT/skills/continuous-audit/SKILL.md")"
[ -n "$WAVE_ROW" ] && in_text "$AUDIT5" "one row \`$WAVE_ROW\` per wave" \
    && ok "continuous-audit: the Waves table has the row of to-tickets, one per wave: $WAVE_ROW" \
    || bad "continuous-audit: section 5 lacks the Waves row of to-tickets, one per wave: [$WAVE_ROW]"
```

- Что делает: берёт форму строки из `to-tickets/SKILL.md` и ищет её же в разделе 5 skill-а аудита.
- Почему здесь: test назван в разделе «Тесты» Ticket-а.
- Без него: смена формы в одном из двух skills прошла бы незаметно.
- Требование: [Готово, когда](../issues/17-текст-skills-таблица-wave-аудита-и-frontier-через-epic-status-json.md#готово-когда)
- Риски и пробелы test-ов: шапка `| Wave | Tickets | Why |` записана в test-е буквально.

## 6. Что сознательно не меняли

`epic-status` не тронут: `--json <epic>` по-прежнему печатает Ticket-ы всех Epic-ов, и текст говорит об отборе по полю `epic`.
Таблица в `spec.md` этого Epic-а тоже осталась прежней.

## 7. Как проверено

`bash harness/bin/tests/agents-text.test.sh` — на прежнем тексте exit 1 (6 красных), на новом exit 0. Шесть mutant-ов текста красные.

## Проверить себя

1. Почему таблица аудита не может быть строкой на Ticket?
   - Ответ: `epic-wave` берёт строку N как Wave N, и строка на Ticket дала бы один Ticket.
   - Строки: `harness/skills/continuous-audit/SKILL.md:230`
2. Почему в тексте `epic-status --json` без имени Epic-а?
   - Ответ: JSON содержит Ticket-ы всех Epic-ов, и отбирать нужно по полю `epic`.
   - Строки: `harness/bin/TICKETS.md:510`, `harness/bin/TICKETS.md:511`
